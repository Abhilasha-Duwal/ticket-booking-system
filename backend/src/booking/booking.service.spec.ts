import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import {
  Booking,
  BookingItem,
  BookingStatus,
  Payment,
  PaymentStatus,
  TicketType,
} from '../entities';
import {
  BookingService,
  MAX_DEADLOCK_RETRIES,
  RESERVATION_TTL_MS,
} from './booking.service';
import { BookingDetailResponseDto } from './dto/booking-detail-response.dto';
import {
  MAX_QUANTITY_PER_TICKET_TYPE,
  MAX_TOTAL_QUANTITY,
} from './dto/create-booking.dto';
import { SimulatedPaymentOutcome } from './dto/pay-booking.dto';

const VIP_ID = '11111111-1111-4111-8111-111111111111';
const FRONT_ROW_ID = '22222222-2222-4222-8222-222222222222';
const GA_ID = '33333333-3333-4333-8333-333333333333';

function buildTicketType(overrides: Partial<TicketType> = {}): TicketType {
  return {
    id: VIP_ID,
    code: 'VIP',
    name: 'VIP',
    price: '100.00',
    totalQuantity: 100,
    reservedQuantity: 0,
    soldQuantity: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    bookingItems: [],
    ...overrides,
  };
}

function buildBooking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    userId: 'user-1',
    idempotencyKey: 'key-1',
    status: BookingStatus.PENDING_PAYMENT,
    totalAmount: '200.00',
    currency: 'USD',
    expiresAt: new Date('2026-01-01T00:10:00.000Z'),
    paidAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    items: [],
    payment: null,
    ...overrides,
  };
}

function buildBookingItem(overrides: Partial<BookingItem> = {}): BookingItem {
  return {
    id: '88888888-8888-4888-8888-888888888888',
    bookingId: '99999999-9999-4999-8999-999999999999',
    ticketTypeId: VIP_ID,
    ticketTypeNameSnapshot: 'VIP',
    unitPriceSnapshot: '100.00',
    quantity: 2,
    lineTotal: '200.00',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    booking: undefined as unknown as Booking,
    ticketType: undefined as unknown as TicketType,
    ...overrides,
  };
}

function buildPayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: '77777777-7777-4777-8777-777777777777',
    bookingId: '99999999-9999-4999-8999-999999999999',
    amount: '200.00',
    currency: 'USD',
    status: PaymentStatus.PENDING,
    providerReference: null,
    failureReason: null,
    attemptedAt: new Date('2026-01-01T00:00:00.000Z'),
    completedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    booking: undefined as unknown as Booking,
    ...overrides,
  };
}

function mysqlError(errno: number, code: string, message: string): Error {
  return Object.assign(new Error(message), {
    errno,
    code,
    sqlMessage: message,
  });
}

const DEADLOCK_ERROR = mysqlError(
  1213,
  'ER_LOCK_DEADLOCK',
  'Deadlock found when trying to get lock; try restarting transaction',
);
const LOCK_WAIT_TIMEOUT_ERROR = mysqlError(
  1205,
  'ER_LOCK_WAIT_TIMEOUT',
  'Lock wait timeout exceeded; try restarting transaction',
);
const IDEMPOTENCY_DUPLICATE_ERROR = mysqlError(
  1062,
  'ER_DUP_ENTRY',
  "Duplicate entry 'user-1-key-1' for key 'bookings.uq_bookings_user_idempotency'",
);
const UNRELATED_DUPLICATE_ERROR = mysqlError(
  1062,
  'ER_DUP_ENTRY',
  "Duplicate entry '99999999-9999-4999-8999-999999999999' for key 'bookings.PRIMARY'",
);

describe('BookingService', () => {
  let service: BookingService;
  let dataSource: { transaction: jest.Mock };
  let bookingRepository: { findOne: jest.Mock; findAndCount: jest.Mock };
  let bookingItemRepository: { find: jest.Mock };
  let paymentRepository: { findOne: jest.Mock; find: jest.Mock };
  let findOneEntity: jest.Mock;
  let findMany: jest.Mock;
  let queryRows: jest.Mock;
  let lockedBooking: Booking | null;
  let paymentRows: Payment[];
  let bookingItemRows: BookingItem[];
  let findOneTicketType: jest.Mock;
  let insertBooking: jest.Mock;
  let insertBookingItems: jest.Mock;
  let insertPayment: jest.Mock;
  let updateBuilder: {
    update: jest.Mock;
    set: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    setParameter: jest.Mock;
    execute: jest.Mock;
  };
  let manager: {
    findOne: jest.Mock;
    find: jest.Mock;
    query: jest.Mock;
    createQueryBuilder: jest.Mock;
    getRepository: jest.Mock;
  };

  function ticketTypeById(id: string): TicketType | null {
    switch (id) {
      case VIP_ID:
        return buildTicketType();
      case FRONT_ROW_ID:
        return buildTicketType({
          id: FRONT_ROW_ID,
          code: 'FRONT_ROW',
          name: 'Front Row',
          price: '50.00',
          totalQuantity: 200,
        });
      case GA_ID:
        return buildTicketType({
          id: GA_ID,
          code: 'GA',
          name: 'General Admission',
          price: '10.00',
          totalQuantity: 500,
        });
      default:
        return null;
    }
  }

  beforeEach(async () => {
    insertBooking = jest.fn().mockResolvedValue(undefined);
    insertBookingItems = jest.fn().mockResolvedValue(undefined);
    insertPayment = jest.fn().mockResolvedValue(undefined);
    findOneTicketType = jest.fn(
      (_entity: unknown, options: { where: { id: string } }) =>
        Promise.resolve(ticketTypeById(options.where.id)),
    );

    updateBuilder = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    lockedBooking = null;
    paymentRows = [buildPayment()];
    bookingItemRows = [buildBookingItem()];

    findOneEntity = jest.fn(
      (entity: unknown, options: { where: { id: string } }) => {
        if (entity === Booking) {
          return Promise.resolve(lockedBooking);
        }

        return findOneTicketType(entity, options);
      },
    );
    findMany = jest.fn((entity: unknown) => {
      if (entity === Payment) {
        return Promise.resolve(paymentRows);
      }

      if (entity === BookingItem) {
        return Promise.resolve(bookingItemRows);
      }

      throw new Error('Unexpected find request.');
    });
    queryRows = jest
      .fn()
      .mockResolvedValue([{ expired: 0, db_now: '2026-01-01 00:10:00.000' }]);

    manager = {
      findOne: findOneEntity,
      find: findMany,
      query: queryRows,
      createQueryBuilder: jest.fn().mockReturnValue(updateBuilder),
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Booking) {
          return { insert: insertBooking };
        }

        if (entity === BookingItem) {
          return { insert: insertBookingItems };
        }

        if (entity === Payment) {
          return { insert: insertPayment };
        }

        throw new Error('Unexpected repository request.');
      }),
    };

    dataSource = {
      transaction: jest.fn(async (callback: (m: unknown) => unknown) =>
        callback(manager),
      ),
    };
    bookingRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    bookingItemRepository = { find: jest.fn().mockResolvedValue([]) };
    paymentRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingService,
        { provide: DataSource, useValue: dataSource },
        {
          provide: getRepositoryToken(Booking),
          useValue: bookingRepository,
        },
        {
          provide: getRepositoryToken(BookingItem),
          useValue: bookingItemRepository,
        },
        {
          provide: getRepositoryToken(Payment),
          useValue: paymentRepository,
        },
      ],
    }).compile();

    service = module.get<BookingService>(BookingService);
  });

  it('creates a pending booking, reservation and pending payment in one transaction', async () => {
    const result = await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [
        { ticketTypeId: GA_ID, quantity: 1 },
        { ticketTypeId: VIP_ID, quantity: 2 },
      ],
    });

    expect(result.created).toBe(true);
    expect(result.booking).toMatchObject({
      userId: 'user-1',
      status: BookingStatus.PENDING_PAYMENT,
      totalAmount: '210.00',
      currency: 'USD',
      items: [
        {
          ticketTypeId: VIP_ID,
          ticketTypeName: 'VIP',
          unitPrice: '100.00',
          quantity: 2,
          lineTotal: '200.00',
        },
        {
          ticketTypeId: GA_ID,
          ticketTypeName: 'General Admission',
          unitPrice: '10.00',
          quantity: 1,
          lineTotal: '10.00',
        },
      ],
    });
    expect(
      result.booking.expiresAt.getTime() - result.booking.createdAt.getTime(),
    ).toBe(RESERVATION_TTL_MS);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(insertBooking).toHaveBeenCalledWith(
      expect.objectContaining({
        id: result.booking.id,
        userId: 'user-1',
        idempotencyKey: 'key-1',
        status: BookingStatus.PENDING_PAYMENT,
        totalAmount: '210.00',
        currency: 'USD',
        paidAt: null,
      }),
    );
    expect(insertBookingItems).toHaveBeenCalledWith([
      expect.objectContaining({
        bookingId: result.booking.id,
        ticketTypeId: VIP_ID,
        ticketTypeNameSnapshot: 'VIP',
        unitPriceSnapshot: '100.00',
        quantity: 2,
        lineTotal: '200.00',
      }),
      expect.objectContaining({
        bookingId: result.booking.id,
        ticketTypeId: GA_ID,
        unitPriceSnapshot: '10.00',
        quantity: 1,
        lineTotal: '10.00',
      }),
    ]);

    expect(insertPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: result.booking.id,
        amount: '210.00',
        currency: 'USD',
        status: PaymentStatus.PENDING,
        providerReference: null,
        failureReason: null,
        completedAt: null,
        attemptedAt: expect.any(Date),
      }),
    );

    expect(updateBuilder.execute).toHaveBeenCalledTimes(2);
    expect(updateBuilder.update).toHaveBeenCalledWith(TicketType);
    expect(updateBuilder.set).toHaveBeenCalledWith({
      reservedQuantity: expect.any(Function),
    });
    expect(updateBuilder.andWhere).toHaveBeenCalledWith(
      'reserved_quantity + sold_quantity + :quantity <= total_quantity',
    );
    expect(updateBuilder.setParameter).toHaveBeenCalledWith('quantity', 2);
    expect(updateBuilder.setParameter).toHaveBeenCalledWith('quantity', 1);
  });

  it('locks ticket type rows individually in ascending ID order', async () => {
    await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [
        { ticketTypeId: GA_ID, quantity: 1 },
        { ticketTypeId: VIP_ID, quantity: 1 },
      ],
    });

    expect(findOneTicketType).toHaveBeenCalledTimes(2);
    expect(findOneTicketType.mock.calls.map((call) => call[1])).toEqual([
      { where: { id: VIP_ID }, lock: { mode: 'pessimistic_write' } },
      { where: { id: GA_ID }, lock: { mode: 'pessimistic_write' } },
    ]);
  });

  it('replays a matching idempotent request without a transaction', async () => {
    bookingRepository.findOne.mockResolvedValue(buildBooking());
    bookingItemRepository.find.mockResolvedValue([
      buildBookingItem({ ticketTypeId: VIP_ID, quantity: 2 }),
    ]);

    const result = await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [{ ticketTypeId: VIP_ID, quantity: 2 }],
    });

    expect(result.created).toBe(false);
    expect(result.booking.id).toBe('99999999-9999-4999-8999-999999999999');
    expect(result.booking.items).toEqual([
      {
        ticketTypeId: VIP_ID,
        ticketTypeName: 'VIP',
        unitPrice: '100.00',
        quantity: 2,
        lineTotal: '200.00',
      },
    ]);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(bookingRepository.findOne).toHaveBeenCalledWith({
      where: { userId: 'user-1', idempotencyKey: 'key-1' },
    });
  });

  it('matches a replayed payload independent of item order', async () => {
    bookingRepository.findOne.mockResolvedValue(buildBooking());
    bookingItemRepository.find.mockResolvedValue([
      buildBookingItem({ ticketTypeId: VIP_ID, quantity: 2 }),
      buildBookingItem({
        id: '77777777-7777-4777-8777-777777777777',
        ticketTypeId: GA_ID,
        ticketTypeNameSnapshot: 'General Admission',
        unitPriceSnapshot: '10.00',
        quantity: 1,
        lineTotal: '10.00',
      }),
    ]);

    const result = await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [
        { ticketTypeId: GA_ID, quantity: 1 },
        { ticketTypeId: VIP_ID, quantity: 2 },
      ],
    });

    expect(result.created).toBe(false);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects the same idempotency key with a different payload', async () => {
    bookingRepository.findOne.mockResolvedValue(buildBooking());
    bookingItemRepository.find.mockResolvedValue([
      buildBookingItem({ ticketTypeId: VIP_ID, quantity: 2 }),
    ]);

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 3 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('replays the winning booking when the idempotency constraint rejects a concurrent insert', async () => {
    dataSource.transaction.mockRejectedValue(IDEMPOTENCY_DUPLICATE_ERROR);
    bookingRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(buildBooking());
    bookingItemRepository.find.mockResolvedValue([
      buildBookingItem({ ticketTypeId: VIP_ID, quantity: 2 }),
    ]);

    const result = await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [{ ticketTypeId: VIP_ID, quantity: 2 }],
    });

    expect(result.created).toBe(false);
    expect(result.booking.id).toBe('99999999-9999-4999-8999-999999999999');
    expect(bookingRepository.findOne).toHaveBeenCalledTimes(2);
  });

  it('returns 409 when a concurrent request used the key with another payload', async () => {
    dataSource.transaction.mockRejectedValue(IDEMPOTENCY_DUPLICATE_ERROR);
    bookingRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(buildBooking());
    bookingItemRepository.find.mockResolvedValue([
      buildBookingItem({ ticketTypeId: VIP_ID, quantity: 2 }),
    ]);

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('never treats an unrelated duplicate-key error as a replay', async () => {
    dataSource.transaction.mockRejectedValue(UNRELATED_DUPLICATE_ERROR);

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toBe(UNRELATED_DUPLICATE_ERROR);

    expect(bookingRepository.findOne).toHaveBeenCalledTimes(1);
    expect(insertPayment).not.toHaveBeenCalled();
  });

  it('rejects duplicate ticket types in the request before touching the database', async () => {
    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [
          { ticketTypeId: VIP_ID, quantity: 1 },
          { ticketTypeId: VIP_ID.toUpperCase(), quantity: 2 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(bookingRepository.findOne).not.toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it.each([0, -1, MAX_QUANTITY_PER_TICKET_TYPE + 1, 1.5])(
    'rejects a per-ticket-type quantity of %p at the service level',
    async (quantity) => {
      await expect(
        service.createBooking({
          userId: 'user-1',
          idempotencyKey: 'key-1',
          items: [{ ticketTypeId: VIP_ID, quantity }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(bookingRepository.findOne).not.toHaveBeenCalled();
      expect(dataSource.transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects a multi-tier request above the total ticket limit', async () => {
    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [
          { ticketTypeId: VIP_ID, quantity: 10 },
          { ticketTypeId: FRONT_ROW_ID, quantity: 10 },
          { ticketTypeId: GA_ID, quantity: 1 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('accepts a request exactly at the total ticket limit', async () => {
    const result = await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [
        { ticketTypeId: VIP_ID, quantity: 10 },
        { ticketTypeId: GA_ID, quantity: 10 },
      ],
    });

    expect(result.created).toBe(true);
    expect(result.booking.items).toHaveLength(2);
    expect(MAX_TOTAL_QUANTITY).toBe(20);
  });

  it('rejects unknown ticket types', async () => {
    findOneTicketType.mockResolvedValue(null);

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(insertBooking).not.toHaveBeenCalled();
  });

  it('rejects requests that exceed the available inventory', async () => {
    findOneTicketType.mockResolvedValue(
      buildTicketType({
        totalQuantity: 5,
        reservedQuantity: 3,
        soldQuantity: 1,
      }),
    );

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 2 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(insertBooking).not.toHaveBeenCalled();
    expect(updateBuilder.execute).not.toHaveBeenCalled();
  });

  it('rejects the booking when the guarded inventory update changes no row', async () => {
    updateBuilder.execute.mockResolvedValue({ affected: 0 });

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(insertBooking).toHaveBeenCalledTimes(1);
    expect(insertPayment).not.toHaveBeenCalled();
  });

  it('rejects a total that does not fit in decimal(10,2)', async () => {
    findOneTicketType.mockResolvedValue(
      buildTicketType({ price: '99999999.99' }),
    );

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 10 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(insertBooking).not.toHaveBeenCalled();
  });

  it('propagates a payment insert failure instead of reporting success', async () => {
    insertPayment.mockRejectedValue(new Error('payment insert failed'));

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toThrow('payment insert failed');
  });

  it('retries the whole transaction twice on deadlock before succeeding', async () => {
    dataSource.transaction
      .mockRejectedValueOnce(DEADLOCK_ERROR)
      .mockRejectedValueOnce(DEADLOCK_ERROR)
      .mockImplementationOnce(async (callback: (m: unknown) => unknown) =>
        callback(manager),
      );

    const result = await service.createBooking({
      userId: 'user-1',
      idempotencyKey: 'key-1',
      items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
    });

    expect(result.created).toBe(true);
    expect(dataSource.transaction).toHaveBeenCalledTimes(
      MAX_DEADLOCK_RETRIES + 1,
    );
  });

  it('gives up after two deadlock retries', async () => {
    dataSource.transaction.mockRejectedValue(DEADLOCK_ERROR);

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toBe(DEADLOCK_ERROR);
    expect(dataSource.transaction).toHaveBeenCalledTimes(
      MAX_DEADLOCK_RETRIES + 1,
    );
  });

  it('does not retry lock wait timeouts and performs one final lookup', async () => {
    dataSource.transaction.mockRejectedValue(LOCK_WAIT_TIMEOUT_ERROR);

    await expect(
      service.createBooking({
        userId: 'user-1',
        idempotencyKey: 'key-1',
        items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(bookingRepository.findOne).toHaveBeenCalledTimes(2);
  });

  describe('getBookingForUser', () => {
    const BOOKING_ID = '99999999-9999-4999-8999-999999999999';

    it('returns the booking, snapshot items and allowlisted payment details', async () => {
      const booking = buildBooking();
      const gaItem = buildBookingItem({
        id: '66666666-6666-4666-8666-666666666666',
        ticketTypeId: GA_ID,
        ticketTypeNameSnapshot: 'General Admission',
        unitPriceSnapshot: '10.00',
        quantity: 1,
        lineTotal: '10.00',
      });
      const vipItem = buildBookingItem();
      const payment = buildPayment({
        providerReference: 'prov_secret',
        failureReason: 'card_declined',
      });

      bookingRepository.findOne.mockResolvedValue(booking);
      bookingItemRepository.find.mockResolvedValue([vipItem, gaItem]);
      paymentRepository.findOne.mockResolvedValue(payment);

      const result = await service.getBookingForUser('user-1', BOOKING_ID);

      expect(result).toEqual({
        id: booking.id,
        userId: 'user-1',
        status: BookingStatus.PENDING_PAYMENT,
        totalAmount: '200.00',
        currency: 'USD',
        expiresAt: booking.expiresAt,
        paidAt: null,
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
        items: [
          {
            ticketTypeId: VIP_ID,
            ticketTypeName: 'VIP',
            unitPrice: '100.00',
            quantity: 2,
            lineTotal: '200.00',
          },
          {
            ticketTypeId: GA_ID,
            ticketTypeName: 'General Admission',
            unitPrice: '10.00',
            quantity: 1,
            lineTotal: '10.00',
          },
        ],
        payment: {
          status: PaymentStatus.PENDING,
          amount: '200.00',
          currency: 'USD',
          attemptedAt: payment.attemptedAt,
          completedAt: null,
        },
      });

      expect(JSON.stringify(result)).not.toContain('prov_secret');
      expect(JSON.stringify(result)).not.toContain('card_declined');
      expect(JSON.stringify(result)).not.toContain('idempotencyKey');
    });

    it('looks the booking up by booking ID and owner, without selecting the idempotency key', async () => {
      bookingRepository.findOne.mockResolvedValue(buildBooking());

      await service.getBookingForUser('user-1', BOOKING_ID);

      const options = bookingRepository.findOne.mock.calls[0][0] as {
        where: Record<string, unknown>;
        select: Record<string, boolean>;
      };

      expect(options.where).toEqual({ id: BOOKING_ID, userId: 'user-1' });
      expect(options.select).toEqual({
        id: true,
        userId: true,
        status: true,
        totalAmount: true,
        currency: true,
        expiresAt: true,
        paidAt: true,
        createdAt: true,
        updatedAt: true,
      });
      expect(options.select).not.toHaveProperty('idempotencyKey');
    });

    it('orders items by ticket type and reads only allowlisted payment columns', async () => {
      bookingRepository.findOne.mockResolvedValue(buildBooking());

      await service.getBookingForUser('user-1', BOOKING_ID);

      expect(bookingItemRepository.find).toHaveBeenCalledWith({
        where: { bookingId: BOOKING_ID },
        order: { ticketTypeId: 'ASC' },
      });
      expect(paymentRepository.findOne).toHaveBeenCalledWith({
        where: { bookingId: BOOKING_ID },
        select: {
          status: true,
          amount: true,
          currency: true,
          attemptedAt: true,
          completedAt: true,
        },
      });
    });

    it('returns 404 for an unknown booking ID without reading items or payment', async () => {
      bookingRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getBookingForUser('user-1', BOOKING_ID),
      ).rejects.toMatchObject({
        status: 404,
        message: `Booking "${BOOKING_ID}" was not found.`,
      });

      expect(bookingItemRepository.find).not.toHaveBeenCalled();
      expect(paymentRepository.findOne).not.toHaveBeenCalled();
    });

    it('returns 404 for a booking owned by another user', async () => {
      bookingRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getBookingForUser('other-user', BOOKING_ID),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(bookingRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: BOOKING_ID, userId: 'other-user' },
        }),
      );
      expect(bookingItemRepository.find).not.toHaveBeenCalled();
    });

    it('returns payment: null when the booking has no payment row', async () => {
      bookingRepository.findOne.mockResolvedValue(buildBooking());
      paymentRepository.findOne.mockResolvedValue(null);

      const result = await service.getBookingForUser('user-1', BOOKING_ID);

      expect(result.payment).toBeNull();
    });

    it('performs no transaction, lock or write', async () => {
      bookingRepository.findOne.mockResolvedValue(buildBooking());

      await service.getBookingForUser('user-1', BOOKING_ID);

      expect(dataSource.transaction).not.toHaveBeenCalled();
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(manager.createQueryBuilder).not.toHaveBeenCalled();
      expect(manager.getRepository).not.toHaveBeenCalled();
      expect(insertBooking).not.toHaveBeenCalled();
      expect(insertBookingItems).not.toHaveBeenCalled();
      expect(insertPayment).not.toHaveBeenCalled();
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });
  });

  describe('findBookingsForUser', () => {
    const BOOKING_ID = '99999999-9999-4999-8999-999999999999';
    const OTHER_BOOKING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const EARLIER = new Date('2026-01-01T00:00:00.000Z');
    const LATER = new Date('2026-01-02T00:00:00.000Z');

    function firstRequest() {
      return bookingRepository.findAndCount.mock.calls[0][0] as {
        where: Record<string, unknown>;
        select: Record<string, boolean>;
        order: Record<string, 'ASC' | 'DESC'>;
        skip: number;
        take: number;
      };
    }

    it('paginates the user-scoped query with a stable order', async () => {
      const bookings = [
        buildBooking({ id: BOOKING_ID, createdAt: LATER }),
        buildBooking({ id: OTHER_BOOKING_ID, createdAt: EARLIER }),
      ];

      bookingRepository.findAndCount.mockResolvedValue([bookings, 23]);

      const result = await service.findBookingsForUser({
        userId: 'user-1',
        page: 3,
        limit: 5,
      });

      const options = firstRequest();

      expect(options.where).toEqual({ userId: 'user-1' });
      expect(options.order).toEqual({ createdAt: 'DESC', id: 'DESC' });
      expect(options.skip).toBe(10);
      expect(options.take).toBe(5);
      expect(options.select).toEqual({
        id: true,
        userId: true,
        status: true,
        totalAmount: true,
        currency: true,
        expiresAt: true,
        paidAt: true,
        createdAt: true,
        updatedAt: true,
      });
      expect(options.select).not.toHaveProperty('idempotencyKey');
      expect(result.data.map((booking) => booking.id)).toEqual([
        BOOKING_ID,
        OTHER_BOOKING_ID,
      ]);
      expect(result.pagination).toEqual({
        page: 3,
        limit: 5,
        total: 23,
        totalPages: 5,
      });
    });

    it('applies the status filter inside the user scope', async () => {
      await service.findBookingsForUser({
        userId: 'user-9',
        page: 1,
        limit: 10,
        status: BookingStatus.CONFIRMED,
      });

      expect(bookingRepository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-9', status: BookingStatus.CONFIRMED },
        }),
      );
    });

    it('returns an empty page without reading items or payments', async () => {
      bookingRepository.findAndCount.mockResolvedValue([[], 0]);

      const result = await service.findBookingsForUser({
        userId: 'user-1',
        page: 1,
        limit: 10,
      });

      expect(result).toEqual({
        data: [],
        pagination: {
          page: 1,
          limit: 10,
          total: 0,
          totalPages: 0,
        },
      });
      expect(bookingItemRepository.find).not.toHaveBeenCalled();
      expect(paymentRepository.find).not.toHaveBeenCalled();
    });

    it('batches item and payment reads and maps only safe payment fields', async () => {
      const first = buildBooking({ id: BOOKING_ID, createdAt: LATER });
      const second = buildBooking({
        id: OTHER_BOOKING_ID,
        createdAt: EARLIER,
        status: BookingStatus.CONFIRMED,
        paidAt: LATER,
      });
      const vipItem = buildBookingItem({
        id: '88888888-8888-4888-8888-888888888888',
        bookingId: BOOKING_ID,
      });
      const gaItem = buildBookingItem({
        id: '66666666-6666-4666-8666-666666666666',
        bookingId: BOOKING_ID,
        ticketTypeId: GA_ID,
        ticketTypeNameSnapshot: 'General Admission',
        unitPriceSnapshot: '10.00',
        quantity: 1,
        lineTotal: '10.00',
      });
      const secondItem = buildBookingItem({
        id: '55555555-5555-4555-8555-555555555555',
        bookingId: OTHER_BOOKING_ID,
        ticketTypeId: GA_ID,
        ticketTypeNameSnapshot: 'General Admission',
        unitPriceSnapshot: '10.00',
        quantity: 1,
        lineTotal: '10.00',
      });
      const payment = buildPayment({
        bookingId: BOOKING_ID,
        providerReference: 'prov_secret',
        failureReason: 'card_declined',
      });

      bookingRepository.findAndCount.mockResolvedValue([[first, second], 2]);
      bookingItemRepository.find.mockResolvedValue([
        vipItem,
        gaItem,
        secondItem,
      ]);
      paymentRepository.find.mockResolvedValue([payment]);

      const result = await service.findBookingsForUser({
        userId: 'user-1',
        page: 1,
        limit: 10,
      });

      expect(bookingItemRepository.find).toHaveBeenCalledTimes(1);
      expect(bookingItemRepository.find).toHaveBeenCalledWith({
        where: { bookingId: In([BOOKING_ID, OTHER_BOOKING_ID]) },
        order: { ticketTypeId: 'ASC' },
      });
      expect(paymentRepository.find).toHaveBeenCalledTimes(1);
      expect(paymentRepository.find).toHaveBeenCalledWith({
        where: { bookingId: In([BOOKING_ID, OTHER_BOOKING_ID]) },
        select: {
          bookingId: true,
          status: true,
          amount: true,
          currency: true,
          attemptedAt: true,
          completedAt: true,
        },
      });

      expect(result.data[0]).toMatchObject({
        id: BOOKING_ID,
        userId: 'user-1',
        items: [
          {
            ticketTypeId: VIP_ID,
            ticketTypeName: 'VIP',
            unitPrice: '100.00',
            quantity: 2,
            lineTotal: '200.00',
          },
          {
            ticketTypeId: GA_ID,
            ticketTypeName: 'General Admission',
            unitPrice: '10.00',
            quantity: 1,
            lineTotal: '10.00',
          },
        ],
        payment: {
          status: PaymentStatus.PENDING,
          amount: '200.00',
          currency: 'USD',
          attemptedAt: payment.attemptedAt,
          completedAt: null,
        },
      });
      expect(result.data[1]).toMatchObject({
        id: OTHER_BOOKING_ID,
        items: [
          {
            ticketTypeId: GA_ID,
            ticketTypeName: 'General Admission',
            unitPrice: '10.00',
            quantity: 1,
            lineTotal: '10.00',
          },
        ],
        payment: null,
      });

      const serialized = JSON.stringify(result);

      expect(serialized).not.toContain('idempotencyKey');
      expect(serialized).not.toContain('providerReference');
      expect(serialized).not.toContain('failureReason');
      expect(serialized).not.toContain('prov_secret');
      expect(serialized).not.toContain('card_declined');
    });

    it('performs no transaction, lock or write', async () => {
      bookingRepository.findAndCount.mockResolvedValue([[buildBooking()], 1]);

      await service.findBookingsForUser({
        userId: 'user-1',
        page: 1,
        limit: 10,
      });

      expect(dataSource.transaction).not.toHaveBeenCalled();
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(manager.createQueryBuilder).not.toHaveBeenCalled();
      expect(manager.getRepository).not.toHaveBeenCalled();
      expect(insertBooking).not.toHaveBeenCalled();
      expect(insertBookingItems).not.toHaveBeenCalled();
      expect(insertPayment).not.toHaveBeenCalled();
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });
  });

  describe('payForBooking', () => {
    const BOOKING_ID = '99999999-9999-4999-8999-999999999999';
    const DB_NOW = '2026-01-01 00:10:00.000';
    const RETRIEVAL = { id: BOOKING_ID } as BookingDetailResponseDto;
    let getBookingForUser: jest.SpyInstance;

    function pay(outcome = SimulatedPaymentOutcome.SUCCESS) {
      return service.payForBooking({
        userId: 'user-1',
        bookingId: BOOKING_ID,
        outcome,
      });
    }

    function recordedPredicates(): string[] {
      return updateBuilder.andWhere.mock.calls.map((call) => call[0] as string);
    }

    beforeEach(() => {
      lockedBooking = buildBooking();
      paymentRows = [buildPayment()];
      bookingItemRows = [buildBookingItem({ quantity: 2 })];
      queryRows.mockResolvedValue([{ expired: 0, db_now: DB_NOW }]);
      getBookingForUser = jest
        .spyOn(service, 'getBookingForUser')
        .mockResolvedValue(RETRIEVAL);
    });

    afterEach(() => {
      getBookingForUser.mockRestore();
    });

    it('locks the booking, sells the reservation and settles the payment', async () => {
      await expect(pay()).resolves.toBe(RETRIEVAL);

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(findOneEntity).toHaveBeenCalledWith(Booking, {
        where: { id: BOOKING_ID, userId: 'user-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(queryRows).toHaveBeenCalledWith(
        expect.stringContaining('UTC_TIMESTAMP(3)'),
        [BOOKING_ID],
      );
      expect(updateBuilder.update.mock.calls).toEqual([
        [TicketType],
        [Booking],
        [Payment],
      ]);
      expect(updateBuilder.set).toHaveBeenNthCalledWith(1, {
        reservedQuantity: expect.any(Function),
        soldQuantity: expect.any(Function),
      });
      expect(updateBuilder.set).toHaveBeenNthCalledWith(2, {
        status: BookingStatus.CONFIRMED,
        paidAt: expect.any(Function),
      });
      expect(updateBuilder.set).toHaveBeenNthCalledWith(3, {
        status: PaymentStatus.SUCCEEDED,
        failureReason: null,
        completedAt: expect.any(Function),
      });
      expect(updateBuilder.setParameter).toHaveBeenCalledWith('dbNow', DB_NOW);
      expect(updateBuilder.setParameter).toHaveBeenCalledWith('quantity', 2);
      expect(updateBuilder.execute).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(updateBuilder.set.mock.calls)).not.toContain(
        'providerReference',
      );
      expect(getBookingForUser).toHaveBeenCalledWith('user-1', BOOKING_ID);
    });

    it('reads the pending payment before releasing any inventory', async () => {
      await pay();

      expect(findMany).toHaveBeenCalledWith(Payment, {
        where: { bookingId: BOOKING_ID },
      });
      expect(findMany.mock.invocationCallOrder[0]).toBeLessThan(
        updateBuilder.execute.mock.invocationCallOrder[0],
      );
      expect(findOneEntity.mock.invocationCallOrder[0]).toBeLessThan(
        queryRows.mock.invocationCallOrder[0],
      );
    });

    it('marks a simulated failure without increasing sold quantity', async () => {
      await expect(pay(SimulatedPaymentOutcome.FAILURE)).resolves.toBe(
        RETRIEVAL,
      );

      expect(updateBuilder.update.mock.calls).toEqual([
        [TicketType],
        [Booking],
        [Payment],
      ]);
      expect(updateBuilder.set).toHaveBeenNthCalledWith(1, {
        reservedQuantity: expect.any(Function),
      });
      expect(updateBuilder.set.mock.calls[0][0]).not.toHaveProperty(
        'soldQuantity',
      );
      expect(updateBuilder.set).toHaveBeenNthCalledWith(2, {
        status: BookingStatus.PAYMENT_FAILED,
      });
      expect(updateBuilder.set).toHaveBeenNthCalledWith(3, {
        status: PaymentStatus.FAILED,
        failureReason: 'SIMULATED_FAILURE',
        completedAt: expect.any(Function),
      });
      expect(recordedPredicates()).toContain('expires_at > :dbNow');
    });

    it('expires the booking inside the transaction, commits, then answers 409', async () => {
      queryRows.mockResolvedValue([{ expired: 1, db_now: DB_NOW }]);
      let committed = false;

      dataSource.transaction.mockImplementation(
        async (callback: (m: unknown) => unknown) => {
          const result = await callback(manager);
          committed = true;

          return result;
        },
      );

      await expect(pay()).rejects.toMatchObject({
        status: 409,
        message: `Booking "${BOOKING_ID}" has expired and can no longer be paid.`,
      });

      expect(committed).toBe(true);
      expect(updateBuilder.update.mock.calls).toEqual([
        [TicketType],
        [Booking],
        [Payment],
      ]);
      expect(updateBuilder.set).toHaveBeenNthCalledWith(1, {
        reservedQuantity: expect.any(Function),
      });
      expect(updateBuilder.set).toHaveBeenNthCalledWith(2, {
        status: BookingStatus.EXPIRED,
      });
      expect(updateBuilder.set).toHaveBeenNthCalledWith(3, {
        status: PaymentStatus.FAILED,
        failureReason: 'RESERVATION_EXPIRED',
        completedAt: expect.any(Function),
      });
      expect(updateBuilder.execute).toHaveBeenCalledTimes(3);
      expect(recordedPredicates()).toContain('expires_at <= :dbNow');
      expect(recordedPredicates().join(' ')).not.toContain('UTC_TIMESTAMP(3)');
      expect(getBookingForUser).not.toHaveBeenCalled();
    });

    it('aborts without inventory changes when the payment row is missing', async () => {
      paymentRows = [];

      await expect(pay()).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });

    it('aborts without inventory changes when the payment is not pending', async () => {
      paymentRows = [buildPayment({ status: PaymentStatus.SUCCEEDED })];

      await expect(pay()).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });

    it('aborts the transaction when a guarded inventory write changes no row', async () => {
      updateBuilder.execute.mockResolvedValueOnce({ affected: 0 });

      await expect(pay()).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateBuilder.execute).toHaveBeenCalledTimes(1);
    });

    it('aborts the transaction when the guarded booking write changes no row', async () => {
      updateBuilder.execute
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 0 });

      await expect(pay()).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateBuilder.execute).toHaveBeenCalledTimes(2);
    });

    it('aborts the transaction when the guarded payment write changes no row', async () => {
      updateBuilder.execute
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 0 });

      await expect(pay()).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(updateBuilder.execute).toHaveBeenCalledTimes(3);
    });

    it('returns 404 for an unknown or foreign booking without writing', async () => {
      lockedBooking = null;

      await expect(pay()).rejects.toMatchObject({
        status: 404,
        message: `Booking "${BOOKING_ID}" was not found.`,
      });

      expect(queryRows).not.toHaveBeenCalled();
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });

    it.each([
      [BookingStatus.CONFIRMED, 'has already been paid'],
      [
        BookingStatus.PAYMENT_FAILED,
        'has already failed payment and cannot be paid again',
      ],
      [BookingStatus.EXPIRED, 'has expired and can no longer be paid'],
      [BookingStatus.CANCELLED, 'was cancelled'],
    ])('returns 409 for a %s booking without writing', async (status, text) => {
      lockedBooking = buildBooking({ status });

      await expect(pay()).rejects.toMatchObject({
        status: 409,
        message: `Booking "${BOOKING_ID}" ${text}.`,
      });

      expect(queryRows).not.toHaveBeenCalled();
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });

    it('never consults the Node clock for the expiry decision', async () => {
      const nowSpy = jest.spyOn(Date, 'now');

      try {
        await pay();
      } finally {
        expect(nowSpy).not.toHaveBeenCalled();
        nowSpy.mockRestore();
      }
    });

    it('locks ticket types in ascending ID order', async () => {
      bookingItemRows = [
        buildBookingItem({
          id: '55555555-5555-4555-8555-555555555555',
          ticketTypeId: GA_ID,
          quantity: 1,
        }),
        buildBookingItem({ ticketTypeId: VIP_ID, quantity: 2 }),
      ];

      await pay();

      expect(
        findOneTicketType.mock.calls.map(
          (call) => (call[1] as { where: { id: string } }).where.id,
        ),
      ).toEqual([VIP_ID, GA_ID]);
      expect(updateBuilder.execute).toHaveBeenCalledTimes(4);
    });

    it('replays the whole transaction on a deadlock and then pays', async () => {
      dataSource.transaction.mockRejectedValueOnce(DEADLOCK_ERROR);

      await expect(pay()).resolves.toBe(RETRIEVAL);
      expect(dataSource.transaction).toHaveBeenCalledTimes(2);
    });

    it('commits an expired result from the retried attempt before answering 409', async () => {
      queryRows.mockResolvedValue([{ expired: 1, db_now: DB_NOW }]);
      let committed = 0;

      dataSource.transaction
        .mockRejectedValueOnce(DEADLOCK_ERROR)
        .mockImplementationOnce(async (callback: (m: unknown) => unknown) => {
          const result = await callback(manager);
          committed += 1;

          return result;
        });

      await expect(pay()).rejects.toBeInstanceOf(ConflictException);
      expect(dataSource.transaction).toHaveBeenCalledTimes(2);
      expect(committed).toBe(1);
    });

    it('gives up after two deadlock retries', async () => {
      dataSource.transaction.mockRejectedValue(DEADLOCK_ERROR);

      await expect(pay()).rejects.toBe(DEADLOCK_ERROR);
      expect(dataSource.transaction).toHaveBeenCalledTimes(
        MAX_DEADLOCK_RETRIES + 1,
      );
    });

    it('answers 503 on a lock wait timeout without retrying', async () => {
      dataSource.transaction.mockRejectedValue(LOCK_WAIT_TIMEOUT_ERROR);

      await expect(pay()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });
  });
});
