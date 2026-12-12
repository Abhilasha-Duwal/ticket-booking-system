import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import {
  DataSource,
  EntityManager,
  FindOptionsWhere,
  In,
  Repository,
} from 'typeorm';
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
  FindBookingsCommand,
  PayBookingCommand,
  PayBookingTransactionResult,
} from './booking.types';
import {
  BookingItemResponseDto,
  BookingResponseDto,
} from './dto/booking-response.dto';
import { BookingDetailResponseDto } from './dto/booking-detail-response.dto';
import { BookingListResponseDto } from './dto/booking-list-response.dto';
import {
  MAX_QUANTITY_PER_TICKET_TYPE,
  MAX_TOTAL_QUANTITY,
} from './dto/create-booking.dto';
import { SimulatedPaymentOutcome } from './dto/pay-booking.dto';

/** Reservations hold inventory for 10 minutes. */
export const RESERVATION_TTL_MS = 10 * 60 * 1000;

/** A deadlocked transaction is replayed at most twice. */
export const MAX_DEADLOCK_RETRIES = 2;

/**
 * Every guarded write must change exactly one row. Anything else means the
 * transaction's assumptions no longer hold, so it aborts instead of leaving
 * partially applied inventory or payment state behind.
 */
function assertSingleRowAffected(
  affected: number | null | undefined,
  message: string,
): void {
  if (affected !== 1) {
    throw new InternalServerErrorException(message);
  }
}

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
   * Reads one page of a user's bookings. Pagination and ordering are applied
   * by the database; items and payments are then fetched in two batched
   * queries so a page never produces an N+1 read pattern. This path is
   * strictly read-only: no transaction, lock, write or expiry processing.
   */
  async findBookingsForUser(
    command: FindBookingsCommand,
  ): Promise<BookingListResponseDto> {
    const where: FindOptionsWhere<Booking> = { userId: command.userId };

    if (command.status !== undefined) {
      where.status = command.status;
    }

    // `select` uses entity property names. Omitting `idempotencyKey` here
    // keeps the key out of the response even if the mapping changes later.
    const [bookings, total] = await this.bookingRepository.findAndCount({
      where,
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
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (command.page - 1) * command.limit,
      take: command.limit,
    });

    const bookingIds = bookings.map((booking) => booking.id);

    let bookingItems: BookingItem[] = [];
    let payments: Payment[] = [];

    if (bookingIds.length > 0) {
      [bookingItems, payments] = await Promise.all([
        this.bookingItemRepository.find({
          where: { bookingId: In(bookingIds) },
          order: { ticketTypeId: 'ASC' },
        }),
        // Only allowlisted payment columns are read; provider references and
        // failure details must never leave the service.
        this.paymentRepository.find({
          where: { bookingId: In(bookingIds) },
          select: {
            bookingId: true,
            status: true,
            amount: true,
            currency: true,
            attemptedAt: true,
            completedAt: true,
          },
        }),
      ]);
    }

    const itemsByBookingId = new Map<string, BookingItem[]>();

    for (const bookingItem of bookingItems) {
      const items = itemsByBookingId.get(bookingItem.bookingId) ?? [];

      items.push(bookingItem);
      itemsByBookingId.set(bookingItem.bookingId, items);
    }

    const paymentByBookingId = new Map<string, Payment>();

    for (const payment of payments) {
      paymentByBookingId.set(payment.bookingId, payment);
    }

    return {
      data: bookings.map((booking) => {
        const payment = paymentByBookingId.get(booking.id);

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
          items: (itemsByBookingId.get(booking.id) ?? []).map(
            (bookingItem) => ({
              ticketTypeId: bookingItem.ticketTypeId,
              ticketTypeName: bookingItem.ticketTypeNameSnapshot,
              unitPrice: bookingItem.unitPriceSnapshot,
              quantity: bookingItem.quantity,
              lineTotal: bookingItem.lineTotal,
            }),
          ),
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
      }),
      pagination: {
        page: command.page,
        limit: command.limit,
        total,
        totalPages: Math.ceil(total / command.limit),
      },
    };
  }

  /**
   * Applies a simulated payment to a pending booking.
   *
   * The simulation is deterministic: the caller chooses `SUCCESS` or
   * `FAILURE` and no external provider is contacted. HTTP exceptions for the
   * settlement outcome are raised only after the transaction has committed, so
   * a late expiry cannot roll back the inventory release and status changes
   * that the response reports as already applied.
   */
  async payForBooking(
    command: PayBookingCommand,
  ): Promise<BookingDetailResponseDto> {
    const result = await this.payWithRetries(command);

    switch (result.outcome) {
      case 'PAID':
      case 'FAILED':
        // Re-read through the retrieval path so the pay response and
        // `GET /bookings/:id` share one column allowlist and one parser.
        return this.getBookingForUser(command.userId, command.bookingId);
      case 'EXPIRED':
        throw new ConflictException(
          `Booking "${command.bookingId}" has expired and can no longer be paid.`,
        );
      case 'NOT_FOUND':
        throw new NotFoundException(
          `Booking "${command.bookingId}" was not found.`,
        );
      case 'INELIGIBLE':
        throw new ConflictException(
          this.toIneligiblePaymentMessage(result.status, command.bookingId),
        );
    }
  }

  /**
   * Replays the settlement transaction on MySQL deadlocks. Replaying is safe
   * because a deadlock rolled the whole transaction back, and the returned
   * result (including `EXPIRED`) is produced again by the replayed attempt.
   */
  private async payWithRetries(
    command: PayBookingCommand,
  ): Promise<PayBookingTransactionResult> {
    let retries = 0;

    for (;;) {
      try {
        return await this.payInTransaction(command);
      } catch (error) {
        if (isDeadlockError(error) && retries < MAX_DEADLOCK_RETRIES) {
          retries += 1;
          continue;
        }

        throw this.toBookingException(error);
      }
    }
  }

  private toIneligiblePaymentMessage(
    status: BookingStatus,
    bookingId: string,
  ): string {
    switch (status) {
      case BookingStatus.CONFIRMED:
        return `Booking "${bookingId}" has already been paid.`;
      case BookingStatus.PAYMENT_FAILED:
        return `Booking "${bookingId}" has already failed payment and cannot be paid again.`;
      case BookingStatus.EXPIRED:
        return `Booking "${bookingId}" has expired and can no longer be paid.`;
      case BookingStatus.CANCELLED:
        return `Booking "${bookingId}" was cancelled.`;
      default:
        return `Booking "${bookingId}" can no longer be paid.`;
    }
  }

  /**
   * Settlement transaction. The booking row is locked first and is the single
   * serialization point for concurrent payers, so a second attempt observes the
   * first attempt's terminal status instead of paying twice.
   *
   * Business outcomes that must persist (paid, failed, expired) are returned
   * rather than thrown. Only genuine abort conditions throw inside the
   * callback, so the transaction rolls back.
   */
  private async payInTransaction(
    command: PayBookingCommand,
  ): Promise<PayBookingTransactionResult> {
    return this.dataSource.transaction(async (manager) => {
      const booking = await manager.findOne(Booking, {
        where: { id: command.bookingId, userId: command.userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!booking) {
        return { outcome: 'NOT_FOUND' };
      }

      if (booking.status !== BookingStatus.PENDING_PAYMENT) {
        return { outcome: 'INELIGIBLE', status: booking.status };
      }

      // The expiry decision is made by MySQL while the booking row is locked,
      // and the returned UTC wall clock is reused for every write below. One
      // captured instant therefore drives the guard predicates and the stored
      // timestamps, instead of mixing several clocks mid-transaction.
      const [clock] = (await manager.query(
        `SELECT expires_at <= UTC_TIMESTAMP(3) AS expired,
                CAST(UTC_TIMESTAMP(3) AS CHAR) AS db_now
           FROM bookings
          WHERE id = ?`,
        [booking.id],
      )) as Array<{ expired: number | string; db_now: string }>;

      if (!clock) {
        throw new InternalServerErrorException(
          `Booking "${booking.id}" could not be re-read for payment.`,
        );
      }

      const dbNow = clock.db_now;
      const expired = Number(clock.expired) === 1;

      // The payment must be validated before any inventory is touched; a
      // booking without exactly one pending payment aborts untouched.
      const payments = await manager.find(Payment, {
        where: { bookingId: booking.id },
      });

      if (
        payments.length !== 1 ||
        payments[0].status !== PaymentStatus.PENDING
      ) {
        throw new InternalServerErrorException(
          `Booking "${booking.id}" has no pending payment.`,
        );
      }

      const bookingItems = await manager.find(BookingItem, {
        where: { bookingId: booking.id },
        order: { ticketTypeId: 'ASC' },
      });

      if (bookingItems.length === 0) {
        throw new InternalServerErrorException(
          `Booking "${booking.id}" has no booking items.`,
        );
      }

      if (expired) {
        await this.releaseReservedInventory(manager, booking.id, bookingItems);
        await this.markBookingExpired(manager, booking, dbNow);
        await this.settlePayment(
          manager,
          booking.id,
          dbNow,
          PaymentStatus.FAILED,
          'RESERVATION_EXPIRED',
        );

        return { outcome: 'EXPIRED' };
      }

      if (command.outcome === SimulatedPaymentOutcome.FAILURE) {
        await this.releaseReservedInventory(manager, booking.id, bookingItems);
        await this.markBookingPaymentFailed(manager, booking, dbNow);
        await this.settlePayment(
          manager,
          booking.id,
          dbNow,
          PaymentStatus.FAILED,
          'SIMULATED_FAILURE',
        );

        return { outcome: 'FAILED' };
      }

      await this.sellReservedInventory(manager, booking.id, bookingItems);
      await this.markBookingConfirmed(manager, booking, dbNow);
      await this.settlePayment(
        manager,
        booking.id,
        dbNow,
        PaymentStatus.SUCCEEDED,
        null,
      );

      return { outcome: 'PAID' };
    });
  }

  /**
   * Locks every ticket type referenced by the booking in ascending ID order,
   * matching the order used when the reservation was created. A consistent
   * order across booking creation and payment prevents lock cycles.
   */
  private async lockBookingInventory(
    manager: EntityManager,
    bookingId: string,
    bookingItems: BookingItem[],
  ): Promise<Map<string, TicketType>> {
    const orderedItems = [...bookingItems].sort((left, right) => {
      const leftId = left.ticketTypeId.toLowerCase();
      const rightId = right.ticketTypeId.toLowerCase();

      if (leftId < rightId) {
        return -1;
      }

      return leftId > rightId ? 1 : 0;
    });

    const ticketTypes = new Map<string, TicketType>();

    for (const item of orderedItems) {
      const ticketType = await manager.findOne(TicketType, {
        where: { id: item.ticketTypeId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!ticketType) {
        throw new InternalServerErrorException(
          `Ticket type "${item.ticketTypeId}" for booking "${bookingId}" was not found.`,
        );
      }

      ticketTypes.set(ticketType.id.toLowerCase(), ticketType);
    }

    return ticketTypes;
  }

  /**
   * Returns reserved stock for an unpaid booking. The decrement is guarded, so
   * an accounting drift aborts the transaction instead of driving the counter
   * negative or releasing more than was reserved.
   */
  private async releaseReservedInventory(
    manager: EntityManager,
    bookingId: string,
    bookingItems: BookingItem[],
  ): Promise<void> {
    const ticketTypes = await this.lockBookingInventory(
      manager,
      bookingId,
      bookingItems,
    );

    for (const item of bookingItems) {
      const ticketType = ticketTypes.get(item.ticketTypeId.toLowerCase());

      if (!ticketType) {
        throw new InternalServerErrorException(
          `Ticket type "${item.ticketTypeId}" for booking "${bookingId}" was not locked.`,
        );
      }

      const updateResult = await manager
        .createQueryBuilder()
        .update(TicketType)
        .set({ reservedQuantity: () => 'reserved_quantity - :quantity' })
        .where('id = :ticketTypeId', { ticketTypeId: ticketType.id })
        .andWhere('reserved_quantity >= :quantity')
        .setParameter('quantity', item.quantity)
        .execute();

      assertSingleRowAffected(
        updateResult.affected,
        `Reserved inventory for ticket type "${ticketType.code}" could not be released.`,
      );
    }
  }

  /**
   * Converts the reservation into a sale. Reserved and sold move by the same
   * quantity, so the total inventory invariant is unchanged, and the decrement
   * is guarded like every other inventory write.
   */
  private async sellReservedInventory(
    manager: EntityManager,
    bookingId: string,
    bookingItems: BookingItem[],
  ): Promise<void> {
    const ticketTypes = await this.lockBookingInventory(
      manager,
      bookingId,
      bookingItems,
    );

    for (const item of bookingItems) {
      const ticketType = ticketTypes.get(item.ticketTypeId.toLowerCase());

      if (!ticketType) {
        throw new InternalServerErrorException(
          `Ticket type "${item.ticketTypeId}" for booking "${bookingId}" was not locked.`,
        );
      }

      const updateResult = await manager
        .createQueryBuilder()
        .update(TicketType)
        .set({
          reservedQuantity: () => 'reserved_quantity - :quantity',
          soldQuantity: () => 'sold_quantity + :quantity',
        })
        .where('id = :ticketTypeId', { ticketTypeId: ticketType.id })
        .andWhere('reserved_quantity >= :quantity')
        .setParameter('quantity', item.quantity)
        .execute();

      assertSingleRowAffected(
        updateResult.affected,
        `Reserved inventory for ticket type "${ticketType.code}" could not be sold.`,
      );
    }
  }

  private async markBookingExpired(
    manager: EntityManager,
    booking: Booking,
    dbNow: string,
  ): Promise<void> {
    const updateResult = await manager
      .createQueryBuilder()
      .update(Booking)
      .set({ status: BookingStatus.EXPIRED })
      .where('id = :bookingId', { bookingId: booking.id })
      .andWhere('user_id = :userId', { userId: booking.userId })
      .andWhere('status = :pendingPayment', {
        pendingPayment: BookingStatus.PENDING_PAYMENT,
      })
      .andWhere('expires_at <= :dbNow')
      .setParameter('dbNow', dbNow)
      .execute();

    assertSingleRowAffected(
      updateResult.affected,
      `Booking "${booking.id}" could not be expired.`,
    );
  }

  private async markBookingPaymentFailed(
    manager: EntityManager,
    booking: Booking,
    dbNow: string,
  ): Promise<void> {
    const updateResult = await manager
      .createQueryBuilder()
      .update(Booking)
      .set({ status: BookingStatus.PAYMENT_FAILED })
      .where('id = :bookingId', { bookingId: booking.id })
      .andWhere('user_id = :userId', { userId: booking.userId })
      .andWhere('status = :pendingPayment', {
        pendingPayment: BookingStatus.PENDING_PAYMENT,
      })
      .andWhere('expires_at > :dbNow')
      .setParameter('dbNow', dbNow)
      .execute();

    assertSingleRowAffected(
      updateResult.affected,
      `Booking "${booking.id}" could not be marked as failed.`,
    );
  }

  private async markBookingConfirmed(
    manager: EntityManager,
    booking: Booking,
    dbNow: string,
  ): Promise<void> {
    const updateResult = await manager
      .createQueryBuilder()
      .update(Booking)
      .set({
        status: BookingStatus.CONFIRMED,
        paidAt: () => ':dbNow',
      })
      .where('id = :bookingId', { bookingId: booking.id })
      .andWhere('user_id = :userId', { userId: booking.userId })
      .andWhere('status = :pendingPayment', {
        pendingPayment: BookingStatus.PENDING_PAYMENT,
      })
      .andWhere('expires_at > :dbNow')
      .setParameter('dbNow', dbNow)
      .execute();

    assertSingleRowAffected(
      updateResult.affected,
      `Booking "${booking.id}" could not be confirmed.`,
    );
  }

  private async settlePayment(
    manager: EntityManager,
    bookingId: string,
    dbNow: string,
    status: PaymentStatus,
    failureReason: string | null,
  ): Promise<void> {
    const updateResult = await manager
      .createQueryBuilder()
      .update(Payment)
      .set({
        status,
        failureReason,
        completedAt: () => ':dbNow',
      })
      .where('booking_id = :bookingId', { bookingId })
      .andWhere('status = :pendingPayment', {
        pendingPayment: PaymentStatus.PENDING,
      })
      .setParameter('dbNow', dbNow)
      .execute();

    assertSingleRowAffected(
      updateResult.affected,
      `Pending payment for booking "${bookingId}" could not be settled.`,
    );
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
