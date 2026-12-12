import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { Response } from 'express';
import { BookingStatus, PaymentStatus } from '../entities';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';
import { BookingDetailResponseDto } from './dto/booking-detail-response.dto';
import { BookingListResponseDto } from './dto/booking-list-response.dto';
import { BookingResponseDto } from './dto/booking-response.dto';
import { FindBookingsQueryDto } from './dto/find-bookings-query.dto';
import { SimulatedPaymentOutcome } from './dto/pay-booking.dto';

const VIP_ID = '11111111-1111-4111-8111-111111111111';
const IDEMPOTENCY_KEY = '2f6a2f0e-8f0e-4a43-9a51-2a4c3f39b1f0';

function buildBookingResponse(): BookingResponseDto {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    userId: 'user-1',
    status: BookingStatus.PENDING_PAYMENT,
    totalAmount: '100.00',
    currency: 'USD',
    expiresAt: new Date('2026-01-01T00:10:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    items: [
      {
        ticketTypeId: VIP_ID,
        ticketTypeName: 'VIP',
        unitPrice: '100.00',
        quantity: 1,
        lineTotal: '100.00',
      },
    ],
  };
}

describe('BookingController', () => {
  let controller: BookingController;
  const bookingService = {
    createBooking: jest.fn(),
    findBookingsForUser: jest.fn(),
    getBookingForUser: jest.fn(),
    payForBooking: jest.fn(),
  };
  let response: { status: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BookingController],
      providers: [{ provide: BookingService, useValue: bookingService }],
    }).compile();

    controller = module.get<BookingController>(BookingController);
    response = { status: jest.fn() };
  });

  function createRequest(
    overrides: {
      userId?: string | undefined;
      idempotencyKey?: string | undefined;
      body?: { items: Array<{ ticketTypeId: string; quantity: number }> };
    } = {},
  ) {
    return controller.create(
      'userId' in overrides ? overrides.userId : 'user-1',
      'idempotencyKey' in overrides
        ? overrides.idempotencyKey
        : IDEMPOTENCY_KEY,
      overrides.body ?? { items: [{ ticketTypeId: VIP_ID, quantity: 1 }] },
      response as unknown as Response,
    );
  }

  it('responds with 201 when a booking is created', async () => {
    const booking = buildBookingResponse();
    bookingService.createBooking.mockResolvedValue({ booking, created: true });

    await expect(createRequest()).resolves.toBe(booking);
    expect(bookingService.createBooking).toHaveBeenCalledWith({
      userId: 'user-1',
      idempotencyKey: IDEMPOTENCY_KEY,
      items: [{ ticketTypeId: VIP_ID, quantity: 1 }],
    });
    expect(response.status).toHaveBeenCalledWith(201);
  });

  it('responds with 200 when an idempotent request is replayed', async () => {
    const booking = buildBookingResponse();
    bookingService.createBooking.mockResolvedValue({ booking, created: false });

    await expect(createRequest()).resolves.toBe(booking);
    expect(response.status).toHaveBeenCalledWith(200);
  });

  it('requires the x-user-id header', async () => {
    await expect(createRequest({ userId: undefined })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(createRequest({ userId: '   ' })).rejects.toThrow(
      'Header "x-user-id" is required.',
    );
    expect(bookingService.createBooking).not.toHaveBeenCalled();
  });

  it('requires the Idempotency-Key header', async () => {
    await expect(createRequest({ idempotencyKey: undefined })).rejects.toThrow(
      'Header "Idempotency-Key" is required.',
    );
    expect(bookingService.createBooking).not.toHaveBeenCalled();
  });

  it('rejects headers longer than the stored column allows', async () => {
    await expect(createRequest({ userId: 'u'.repeat(65) })).rejects.toThrow(
      'Header "x-user-id" must be at most 64 characters.',
    );
    await expect(
      createRequest({ idempotencyKey: 'k'.repeat(65) }),
    ).rejects.toThrow(
      'Header "Idempotency-Key" must be at most 64 characters.',
    );
    expect(bookingService.createBooking).not.toHaveBeenCalled();
  });

  it('trims header values before calling the service', async () => {
    const booking = buildBookingResponse();
    bookingService.createBooking.mockResolvedValue({ booking, created: true });

    await createRequest({ userId: ' user-1 ', idempotencyKey: ' key-1 ' });

    expect(bookingService.createBooking).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', idempotencyKey: 'key-1' }),
    );
  });

  describe('getOne', () => {
    const BOOKING_ID = '99999999-9999-4999-8999-999999999999';

    function detail(): BookingDetailResponseDto {
      const booking = buildBookingResponse();

      return {
        id: booking.id,
        userId: booking.userId,
        status: booking.status,
        totalAmount: booking.totalAmount,
        currency: booking.currency,
        expiresAt: booking.expiresAt,
        paidAt: null,
        createdAt: booking.createdAt,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        items: booking.items,
        payment: {
          status: PaymentStatus.PENDING,
          amount: '100.00',
          currency: 'USD',
          attemptedAt: new Date('2026-01-01T00:00:00.000Z'),
          completedAt: null,
        },
      };
    }

    it('delegates to the service with the trimmed user ID and booking ID', async () => {
      const booking = detail();
      bookingService.getBookingForUser.mockResolvedValue(booking);

      await expect(
        controller.getOne(' user-1 ', { id: BOOKING_ID }),
      ).resolves.toBe(booking);
      expect(bookingService.getBookingForUser).toHaveBeenCalledWith(
        'user-1',
        BOOKING_ID,
      );
    });

    it('requires the x-user-id header', async () => {
      await expect(
        controller.getOne(undefined, { id: BOOKING_ID }),
      ).rejects.toThrow('Header "x-user-id" is required.');
      await expect(
        controller.getOne('   ', { id: BOOKING_ID }),
      ).rejects.toThrow('Header "x-user-id" is required.');
      expect(bookingService.getBookingForUser).not.toHaveBeenCalled();
    });

    it('rejects a user ID longer than the stored column allows', async () => {
      await expect(
        controller.getOne('u'.repeat(65), { id: BOOKING_ID }),
      ).rejects.toThrow('Header "x-user-id" must be at most 64 characters.');
      expect(bookingService.getBookingForUser).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    const validationPipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    function validateQuery(
      query: Record<string, string>,
    ): Promise<FindBookingsQueryDto> {
      return validationPipe.transform(query, {
        type: 'query',
        metatype: FindBookingsQueryDto,
      }) as Promise<FindBookingsQueryDto>;
    }

    function detail(): BookingDetailResponseDto {
      const booking = buildBookingResponse();

      return {
        id: booking.id,
        userId: booking.userId,
        status: booking.status,
        totalAmount: booking.totalAmount,
        currency: booking.currency,
        expiresAt: booking.expiresAt,
        paidAt: null,
        createdAt: booking.createdAt,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        items: booking.items,
        payment: {
          status: PaymentStatus.PENDING,
          amount: '100.00',
          currency: 'USD',
          attemptedAt: new Date('2026-01-01T00:00:00.000Z'),
          completedAt: null,
        },
      };
    }

    it('delegates the trimmed user ID and query to the service', async () => {
      const list: BookingListResponseDto = {
        data: [detail()],
        pagination: { page: 2, limit: 5, total: 6, totalPages: 2 },
      };
      bookingService.findBookingsForUser.mockResolvedValue(list);

      await expect(
        controller.findAll(' user-1 ', {
          page: 2,
          limit: 5,
          status: BookingStatus.CONFIRMED,
        }),
      ).resolves.toBe(list);
      expect(bookingService.findBookingsForUser).toHaveBeenCalledWith({
        userId: 'user-1',
        page: 2,
        limit: 5,
        status: BookingStatus.CONFIRMED,
      });
    });

    it('requires the x-user-id header', async () => {
      const query = { page: 1, limit: 10 };

      await expect(controller.findAll(undefined, query)).rejects.toThrow(
        'Header "x-user-id" is required.',
      );
      await expect(controller.findAll('   ', query)).rejects.toThrow(
        'Header "x-user-id" is required.',
      );
      expect(bookingService.findBookingsForUser).not.toHaveBeenCalled();
    });

    it('rejects a user ID longer than the stored column allows', async () => {
      await expect(
        controller.findAll('u'.repeat(65), { page: 1, limit: 10 }),
      ).rejects.toThrow('Header "x-user-id" must be at most 64 characters.');
      expect(bookingService.findBookingsForUser).not.toHaveBeenCalled();
    });

    it('applies the default page and limit when the query is empty', async () => {
      await expect(validateQuery({})).resolves.toMatchObject({
        page: 1,
        limit: 10,
      });
    });

    it('coerces numeric query strings and accepts a valid status', async () => {
      await expect(
        validateQuery({
          page: '2',
          limit: '25',
          status: BookingStatus.PAYMENT_FAILED,
        }),
      ).resolves.toMatchObject({
        page: 2,
        limit: 25,
        status: BookingStatus.PAYMENT_FAILED,
      });
    });

    it('rejects invalid page and limit values', async () => {
      await expect(validateQuery({ page: '0' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(validateQuery({ page: '1.5' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(validateQuery({ page: 'nope' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(validateQuery({ limit: '0' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(validateQuery({ limit: '51' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(validateQuery({ limit: '2.5' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects an invalid status and unknown query parameters', async () => {
      await expect(
        validateQuery({ status: 'NOT_A_STATUS' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        validateQuery({ unexpected: 'value' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('pay', () => {
    const BOOKING_ID = '99999999-9999-4999-8999-999999999999';

    function detail(): BookingDetailResponseDto {
      const booking = buildBookingResponse();

      return {
        id: booking.id,
        userId: booking.userId,
        status: BookingStatus.CONFIRMED,
        totalAmount: booking.totalAmount,
        currency: booking.currency,
        expiresAt: booking.expiresAt,
        paidAt: new Date('2026-01-01T00:00:00.000Z'),
        createdAt: booking.createdAt,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        items: booking.items,
        payment: {
          status: PaymentStatus.SUCCEEDED,
          amount: '100.00',
          currency: 'USD',
          attemptedAt: new Date('2026-01-01T00:00:00.000Z'),
          completedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      };
    }

    it('delegates the trimmed user ID, booking ID and simulated outcome', async () => {
      const paid = detail();
      bookingService.payForBooking.mockResolvedValue(paid);

      await expect(
        controller.pay(
          ' user-1 ',
          { id: BOOKING_ID },
          { outcome: SimulatedPaymentOutcome.SUCCESS },
        ),
      ).resolves.toBe(paid);
      expect(bookingService.payForBooking).toHaveBeenCalledWith({
        userId: 'user-1',
        bookingId: BOOKING_ID,
        outcome: SimulatedPaymentOutcome.SUCCESS,
      });
    });

    it('passes a simulated failure through unchanged', async () => {
      const failed = detail();
      bookingService.payForBooking.mockResolvedValue(failed);

      await controller.pay(
        'user-1',
        { id: BOOKING_ID },
        {
          outcome: SimulatedPaymentOutcome.FAILURE,
        },
      );

      expect(bookingService.payForBooking).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: SimulatedPaymentOutcome.FAILURE }),
      );
    });

    it('requires the x-user-id header', async () => {
      await expect(
        controller.pay(
          undefined,
          { id: BOOKING_ID },
          {
            outcome: SimulatedPaymentOutcome.SUCCESS,
          },
        ),
      ).rejects.toThrow('Header "x-user-id" is required.');
      await expect(
        controller.pay(
          '   ',
          { id: BOOKING_ID },
          {
            outcome: SimulatedPaymentOutcome.SUCCESS,
          },
        ),
      ).rejects.toThrow('Header "x-user-id" is required.');
      expect(bookingService.payForBooking).not.toHaveBeenCalled();
    });

    it('rejects a user ID longer than the stored column allows', async () => {
      await expect(
        controller.pay(
          'u'.repeat(65),
          { id: BOOKING_ID },
          {
            outcome: SimulatedPaymentOutcome.SUCCESS,
          },
        ),
      ).rejects.toThrow('Header "x-user-id" must be at most 64 characters.');
      expect(bookingService.payForBooking).not.toHaveBeenCalled();
    });
  });
});
