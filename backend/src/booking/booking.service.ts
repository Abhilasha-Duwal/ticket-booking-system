import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  Booking,
  BookingItem,
  BookingStatus,
  Payment,
  PaymentStatus,
  TicketType,
} from '../entities';
import {
  isDeadlockError,
  isDuplicateEntryError,
  isIdempotencyDuplicateEntryError,
  isLockWaitTimeoutError,
} from './booking.errors';
import {
  MAX_DECIMAL_CENTS,
  centsToDecimal,
  decimalToCents,
} from './booking.money';
import {
  BookingCreationResult,
  CreateBookingCommand,
  CreateBookingItem,
} from './booking.types';
import {
  BookingItemResponseDto,
  BookingResponseDto,
} from './dto/booking-response.dto';
import { BookingDetailResponseDto } from './dto/booking-detail-response.dto';
import {
  MAX_QUANTITY_PER_TICKET_TYPE,
  MAX_TOTAL_QUANTITY,
} from './dto/create-booking.dto';

/** Reservations hold inventory for 10 minutes. */
export const RESERVATION_TTL_MS = 10 * 60 * 1000;

/** A deadlocked transaction is replayed at most twice. */
export const MAX_DEADLOCK_RETRIES = 2;

type PricedItem = {
  ticketType: TicketType;
  quantity: number;
  unitPriceCents: bigint;
  lineTotalCents: bigint;
};

@Injectable()
export class BookingService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
    @InjectRepository(BookingItem)
    private readonly bookingItemRepository: Repository<BookingItem>,
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
  ) {}

  async createBooking(
    command: CreateBookingCommand,
  ): Promise<BookingCreationResult> {
    const items = this.normalizeItems(command.items);

    const replay = await this.findIdempotentResult(command, items);

    if (replay) {
      return replay;
    }

    let retries = 0;

    for (;;) {
      try {
        return await this.createBookingInTransaction(command, items);
      } catch (error) {
        const replayAfterFailure = await this.findReplayAfterFailure(
          error,
          command,
          items,
        );

        if (replayAfterFailure) {
          return replayAfterFailure;
        }

        if (isDeadlockError(error) && retries < MAX_DEADLOCK_RETRIES) {
          retries += 1;
          continue;
        }

        throw this.toBookingException(error);
      }
    }
  }

  /**
   * Reads a single booking for its owner. Ownership is part of the lookup
   * predicate, so an unknown ID and another user's booking produce the same
   * 404. This path is strictly read-only: no transaction, no lock, no write.
   */
  async getBookingForUser(
    userId: string,
    bookingId: string,
  ): Promise<BookingDetailResponseDto> {
    // `select` uses entity property names. Omitting `idempotencyKey` here
    // keeps the key out of the response even if the mapping changes later.
    const booking = await this.bookingRepository.findOne({
      where: { id: bookingId, userId },
      select: {
        id: true,
        userId: true,
        status: true,
        totalAmount: true,
        currency: true,
        expiresAt: true,
        paidAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!booking) {
      throw new NotFoundException(`Booking "${bookingId}" was not found.`);
    }

    const [bookingItems, payment] = await Promise.all([
      this.bookingItemRepository.find({
        where: { bookingId: booking.id },
        order: { ticketTypeId: 'ASC' },
      }),
      // Only allowlisted payment columns are read; provider references and
      // failure details must never leave the service.
      this.paymentRepository.findOne({
        where: { bookingId: booking.id },
        select: {
          status: true,
          amount: true,
          currency: true,
          attemptedAt: true,
          completedAt: true,
        },
      }),
    ]);

    return {
      id: booking.id,
      userId: booking.userId,
      status: booking.status,
      totalAmount: booking.totalAmount,
      currency: booking.currency,
      expiresAt: booking.expiresAt,
      paidAt: booking.paidAt,
      createdAt: booking.createdAt,
      updatedAt: booking.updatedAt,
      items: bookingItems.map((bookingItem) => ({
        ticketTypeId: bookingItem.ticketTypeId,
        ticketTypeName: bookingItem.ticketTypeNameSnapshot,
        unitPrice: bookingItem.unitPriceSnapshot,
        quantity: bookingItem.quantity,
        lineTotal: bookingItem.lineTotal,
      })),
      payment: payment
        ? {
            status: payment.status,
            amount: payment.amount,
            currency: payment.currency,
            attemptedAt: payment.attemptedAt,
            completedAt: payment.completedAt,
          }
        : null,
    };
  }

  /**
   * Validates the request items at the service boundary (the DTO pipe is not
   * the only caller in tests or future internal use), then sorts them, so
   * ticket type rows are always locked in ascending ID order (a consistent
   * lock order prevents deadlocks) and idempotent payload comparisons are
   * order independent.
   */
  private normalizeItems(items: CreateBookingItem[]): CreateBookingItem[] {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('At least one booking item is required.');
    }

    const seenTicketTypeIds = new Set<string>();
    let totalQuantity = 0;

    const normalizedItems = items.map((item) => {
      if (
        typeof item?.ticketTypeId !== 'string' ||
        item.ticketTypeId.trim().length === 0
      ) {
        throw new BadRequestException(
          'Every booking item requires a ticket type ID.',
        );
      }

      const ticketTypeId = item.ticketTypeId.trim().toLowerCase();

      if (seenTicketTypeIds.has(ticketTypeId)) {
        throw new BadRequestException(
          `Ticket type "${ticketTypeId}" is listed more than once.`,
        );
      }

      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > MAX_QUANTITY_PER_TICKET_TYPE
      ) {
        throw new BadRequestException(
          `Quantity for ticket type "${ticketTypeId}" must be an integer between 1 and ${MAX_QUANTITY_PER_TICKET_TYPE}.`,
        );
      }

      seenTicketTypeIds.add(ticketTypeId);
      totalQuantity += item.quantity;

      if (totalQuantity > MAX_TOTAL_QUANTITY) {
        throw new BadRequestException(
          `A booking may contain at most ${MAX_TOTAL_QUANTITY} tickets.`,
        );
      }

      return { ticketTypeId, quantity: item.quantity };
    });

    return normalizedItems.sort((left, right) => {
      if (left.ticketTypeId < right.ticketTypeId) {
        return -1;
      }

      return left.ticketTypeId > right.ticketTypeId ? 1 : 0;
    });
  }

  /**
   * Looks up a booking for the idempotency key without locking anything: a
   * key that does not exist yet must never acquire a pending lock, because the
   * following insert would then deadlock against itself. A replay is only
   * returned when the stored booking has exactly the same ticket types and
   * quantities as the incoming request.
   */
  private async findIdempotentResult(
    command: CreateBookingCommand,
    items: CreateBookingItem[],
  ): Promise<BookingCreationResult | null> {
    const booking = await this.bookingRepository.findOne({
      where: {
        userId: command.userId,
        idempotencyKey: command.idempotencyKey,
      },
    });

    if (!booking) {
      return null;
    }

    const bookingItems = await this.bookingItemRepository.find({
      where: { bookingId: booking.id },
      order: { ticketTypeId: 'ASC' },
    });

    const expectedQuantities = new Map(
      items.map((item) => [item.ticketTypeId, item.quantity]),
    );

    const payloadMatches =
      bookingItems.length === expectedQuantities.size &&
      bookingItems.every(
        (bookingItem) =>
          expectedQuantities.get(bookingItem.ticketTypeId.toLowerCase()) ===
          bookingItem.quantity,
      );

    if (!payloadMatches) {
      throw new ConflictException(
        `Idempotency-Key "${command.idempotencyKey}" was already used with a different request payload.`,
      );
    }

    return {
      booking: this.toBookingResponse(booking, bookingItems),
      created: false,
    };
  }

  /**
   * After a failed attempt, re-reads the idempotency key. This closes the race
   * where the lookup before the attempt ran before a concurrent request with
   * the same key committed. Only the exact idempotency unique constraint may
   * lead to a replay: a duplicate on any other key is an unrelated failure.
   */
  private async findReplayAfterFailure(
    error: unknown,
    command: CreateBookingCommand,
    items: CreateBookingItem[],
  ): Promise<BookingCreationResult | null> {
    if (
      isDuplicateEntryError(error) &&
      !isIdempotencyDuplicateEntryError(error)
    ) {
      return null;
    }

    return this.findIdempotentResult(command, items);
  }

  private async createBookingInTransaction(
    command: CreateBookingCommand,
    items: CreateBookingItem[],
  ): Promise<BookingCreationResult> {
    return this.dataSource.transaction(async (manager) => {
      const ticketTypes = await this.lockTicketTypes(manager, items);

      const now = new Date();
      const bookingId = randomUUID();

      const pricedItems: PricedItem[] = items.map((item) => {
        const ticketType = ticketTypes.get(item.ticketTypeId);

        if (!ticketType) {
          throw new NotFoundException(
            `Ticket type "${item.ticketTypeId}" was not found.`,
          );
        }

        const availableQuantity =
          ticketType.totalQuantity -
          ticketType.reservedQuantity -
          ticketType.soldQuantity;

        if (availableQuantity < item.quantity) {
          throw new ConflictException(
            `Insufficient availability for ticket type "${ticketType.code}": requested ${item.quantity}, available ${availableQuantity}.`,
          );
        }

        const unitPriceCents = decimalToCents(ticketType.price);

        return {
          ticketType,
          quantity: item.quantity,
          unitPriceCents,
          lineTotalCents: unitPriceCents * BigInt(item.quantity),
        };
      });

      const totalAmountCents = pricedItems.reduce(
        (total, item) => total + item.lineTotalCents,
        0n,
      );

      if (totalAmountCents > MAX_DECIMAL_CENTS) {
        throw new BadRequestException(
          'Booking total exceeds the maximum supported amount of 99999999.99 USD.',
        );
      }

      const totalAmount = centsToDecimal(totalAmountCents);
      const expiresAt = new Date(now.getTime() + RESERVATION_TTL_MS);

      await manager.getRepository(Booking).insert({
        id: bookingId,
        userId: command.userId,
        idempotencyKey: command.idempotencyKey,
        status: BookingStatus.PENDING_PAYMENT,
        totalAmount,
        currency: 'USD',
        expiresAt,
        paidAt: null,
        createdAt: now,
        updatedAt: now,
      });

      await manager.getRepository(BookingItem).insert(
        pricedItems.map((item) => ({
          id: randomUUID(),
          bookingId,
          ticketTypeId: item.ticketType.id,
          ticketTypeNameSnapshot: item.ticketType.name,
          unitPriceSnapshot: centsToDecimal(item.unitPriceCents),
          quantity: item.quantity,
          lineTotal: centsToDecimal(item.lineTotalCents),
          createdAt: now,
        })),
      );

      for (const item of pricedItems) {
        await this.reserveInventory(manager, item.ticketType, item.quantity);
      }

      await manager.getRepository(Payment).insert({
        id: randomUUID(),
        bookingId,
        amount: totalAmount,
        currency: 'USD',
        status: PaymentStatus.PENDING,
        providerReference: null,
        failureReason: null,
        attemptedAt: now,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      const responseItems: BookingItemResponseDto[] = pricedItems.map(
        (item) => ({
          ticketTypeId: item.ticketType.id,
          ticketTypeName: item.ticketType.name,
          unitPrice: centsToDecimal(item.unitPriceCents),
          quantity: item.quantity,
          lineTotal: centsToDecimal(item.lineTotalCents),
        }),
      );

      return {
        created: true,
        booking: {
          id: bookingId,
          userId: command.userId,
          status: BookingStatus.PENDING_PAYMENT,
          totalAmount,
          currency: 'USD',
          expiresAt,
          createdAt: now,
          items: responseItems,
        },
      };
    });
  }

  /**
   * Locks every requested ticket type row with `SELECT ... FOR UPDATE`. Rows
   * are locked one by one in ascending ID order because a single `IN (...)`
   * query does not guarantee lock acquisition order, and an inconsistent order
   * between transactions can deadlock.
   */
  private async lockTicketTypes(
    manager: EntityManager,
    items: CreateBookingItem[],
  ): Promise<Map<string, TicketType>> {
    const ticketTypesById = new Map<string, TicketType>();

    for (const item of items) {
      const ticketType = await manager.findOne(TicketType, {
        where: { id: item.ticketTypeId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!ticketType) {
        throw new NotFoundException(
          `Ticket type "${item.ticketTypeId}" was not found.`,
        );
      }

      ticketTypesById.set(ticketType.id.toLowerCase(), ticketType);
    }

    return ticketTypesById;
  }

  /**
   * Reserves inventory with a guarded update rather than an unconditional
   * increment. The row is already write-locked, so this predicate is
   * defense-in-depth: it turns any accounting drift into a conflict instead of
   * an overbooking, and it keeps MySQL check constraints from aborting the
   * transaction with an opaque error.
   */
  private async reserveInventory(
    manager: EntityManager,
    ticketType: TicketType,
    quantity: number,
  ): Promise<void> {
    const updateResult = await manager
      .createQueryBuilder()
      .update(TicketType)
      .set({ reservedQuantity: () => 'reserved_quantity + :quantity' })
      .where('id = :ticketTypeId', { ticketTypeId: ticketType.id })
      .andWhere(
        'reserved_quantity + sold_quantity + :quantity <= total_quantity',
      )
      .setParameter('quantity', quantity)
      .execute();

    if (updateResult.affected !== 1) {
      throw new ConflictException(
        `Insufficient availability for ticket type "${ticketType.code}": requested ${quantity}.`,
      );
    }
  }

  private toBookingException(error: unknown): unknown {
    if (isLockWaitTimeoutError(error)) {
      return new ServiceUnavailableException(
        'Ticket inventory is currently locked by another request. Please retry.',
      );
    }

    return error;
  }

  private toBookingResponse(
    booking: Booking,
    bookingItems: BookingItem[],
  ): BookingResponseDto {
    return {
      id: booking.id,
      userId: booking.userId,
      status: booking.status,
      totalAmount: booking.totalAmount,
      currency: booking.currency,
      expiresAt: booking.expiresAt,
      createdAt: booking.createdAt,
      items: bookingItems.map((bookingItem) => ({
        ticketTypeId: bookingItem.ticketTypeId,
        ticketTypeName: bookingItem.ticketTypeNameSnapshot,
        unitPrice: bookingItem.unitPriceSnapshot,
        quantity: bookingItem.quantity,
        lineTotal: bookingItem.lineTotal,
      })),
    };
  }
}
