import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';

type TicketTypeResponse = {
  id: string;
  code: string;
  name: string;
  price: string;
  totalQuantity: number;
  availableQuantity: number;
};

type BookingItemResponse = {
  ticketTypeId: string;
  ticketTypeName: string;
  unitPrice: string;
  quantity: number;
  lineTotal: string;
};

type BookingResponse = {
  id: string;
  userId: string;
  status: string;
  totalAmount: string;
  currency: string;
  expiresAt: string;
  createdAt: string;
  items: BookingItemResponse[];
};

type BookingDetailResponse = BookingResponse & {
  paidAt: string | null;
  updatedAt: string;
  payment: {
    status: string;
    amount: string;
    currency: string;
    attemptedAt: string;
    completedAt: string | null;
  } | null;
};

type InventorySnapshot = {
  reservedQuantity: number;
  soldQuantity: number;
};

const USER_ID = `e2e-retrieval-${randomUUID()}`;
const OTHER_USER_ID = `e2e-retrieval-other-${randomUUID()}`;
const UNKNOWN_BOOKING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('Booking retrieval (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let originalInventory: Map<string, InventorySnapshot>;
  let vip: TicketTypeResponse;
  let ga: TicketTypeResponse;

  function getBooking(
    bookingId: string,
    headers: { userId?: string | null } = {},
  ) {
    const requestBuilder = request(app.getHttpServer()).get(
      `/bookings/${bookingId}`,
    );
    const userId = headers.userId === undefined ? USER_ID : headers.userId;

    if (userId !== null) {
      requestBuilder.set('x-user-id', userId);
    }

    return requestBuilder;
  }

  async function createBooking(
    items: Array<{ ticketTypeId: string; quantity: number }>,
    userId = USER_ID,
  ): Promise<BookingResponse> {
    const response = await request(app.getHttpServer())
      .post('/bookings')
      .set('x-user-id', userId)
      .set('Idempotency-Key', randomUUID())
      .send({ items })
      .expect(201);

    return response.body as BookingResponse;
  }

  async function listTicketTypes(): Promise<TicketTypeResponse[]> {
    const response = await request(app.getHttpServer())
      .get('/ticket-types')
      .expect(200);

    return response.body as TicketTypeResponse[];
  }

  async function bookingRows(bookingId: string) {
    const [booking] = (await dataSource.query(
      'SELECT * FROM bookings WHERE id = ?',
      [bookingId],
    )) as unknown[];
    const items = (await dataSource.query(
      'SELECT * FROM booking_items WHERE booking_id = ? ORDER BY id',
      [bookingId],
    )) as unknown[];
    const payments = (await dataSource.query(
      'SELECT * FROM payments WHERE booking_id = ? ORDER BY id',
      [bookingId],
    )) as unknown[];

    return { booking, items, payments };
  }

  async function ticketTypeRows(): Promise<unknown[]> {
    return (await dataSource.query(
      'SELECT * FROM ticket_types ORDER BY id',
    )) as unknown[];
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    dataSource = app.get(DataSource);

    const rows = (await dataSource.query(
      'SELECT id, code, reserved_quantity, sold_quantity FROM ticket_types',
    )) as Array<{
      id: string;
      code: string;
      reserved_quantity: number;
      sold_quantity: number;
    }>;

    originalInventory = new Map(
      rows.map((row) => [
        row.id,
        {
          reservedQuantity: Number(row.reserved_quantity),
          soldQuantity: Number(row.sold_quantity),
        },
      ]),
    );

    const ticketTypes = await listTicketTypes();
    vip = ticketTypes.find((item) => item.code === 'VIP') as TicketTypeResponse;
    ga = ticketTypes.find((item) => item.code === 'GA') as TicketTypeResponse;
  });

  afterAll(async () => {
    if (dataSource?.isInitialized && originalInventory) {
      try {
        // Payments reference bookings, so they must be removed first.
        await dataSource.query(
          'DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE user_id IN (?, ?))',
          [USER_ID, OTHER_USER_ID],
        );
        await dataSource.query(
          'DELETE FROM booking_items WHERE booking_id IN (SELECT id FROM bookings WHERE user_id IN (?, ?))',
          [USER_ID, OTHER_USER_ID],
        );
        await dataSource.query('DELETE FROM bookings WHERE user_id IN (?, ?)', [
          USER_ID,
          OTHER_USER_ID,
        ]);

        for (const [id, snapshot] of originalInventory) {
          await dataSource.query(
            'UPDATE ticket_types SET reserved_quantity = ?, sold_quantity = ? WHERE id = ?',
            [snapshot.reservedQuantity, snapshot.soldQuantity, id],
          );
        }
      } finally {
        await app?.close();
      }
    } else {
      await app?.close();
    }
  });

  it('GET /bookings/:id returns the owner booking, snapshot items and payment status', async () => {
    const created = await createBooking([
      { ticketTypeId: ga.id, quantity: 1 },
      { ticketTypeId: vip.id, quantity: 2 },
    ]);

    const response = await getBooking(created.id).expect(200);
    const booking = response.body as BookingDetailResponse;

    expect(Object.keys(booking).sort()).toEqual([
      'createdAt',
      'currency',
      'expiresAt',
      'id',
      'items',
      'paidAt',
      'payment',
      'status',
      'totalAmount',
      'updatedAt',
      'userId',
    ]);
    expect(booking.id).toBe(created.id);
    expect(booking.userId).toBe(USER_ID);
    expect(booking.status).toBe('PENDING_PAYMENT');
    expect(booking.totalAmount).toBe(created.totalAmount);
    expect(booking.currency).toBe('USD');
    expect(booking.paidAt).toBeNull();
    expect(booking.expiresAt).toBe(created.expiresAt);
    expect(booking.createdAt).toBe(created.createdAt);

    const expectedItems = [
      {
        ticketTypeId: vip.id,
        ticketTypeName: vip.name,
        unitPrice: vip.price,
        quantity: 2,
        lineTotal: '200.00',
      },
      {
        ticketTypeId: ga.id,
        ticketTypeName: ga.name,
        unitPrice: ga.price,
        quantity: 1,
        lineTotal: '10.00',
      },
    ].sort((left, right) => (left.ticketTypeId < right.ticketTypeId ? -1 : 1));

    expect(booking.items).toEqual(expectedItems);

    expect(booking.payment).not.toBeNull();
    expect(Object.keys(booking.payment as object).sort()).toEqual([
      'amount',
      'attemptedAt',
      'completedAt',
      'currency',
      'status',
    ]);
    expect(booking.payment).toMatchObject({
      status: 'PENDING',
      amount: created.totalAmount,
      currency: 'USD',
      completedAt: null,
    });
    expect(booking.payment?.attemptedAt).toBeTruthy();
  });

  it('never exposes idempotency keys, provider references or payment failure details', async () => {
    const created = await createBooking([
      { ticketTypeId: vip.id, quantity: 1 },
    ]);
    const providerReference = `prov_${randomUUID()}`;

    await dataSource.query(
      `UPDATE payments
          SET status = 'FAILED',
              provider_reference = ?,
              failure_reason = 'card_declined'
        WHERE booking_id = ?`,
      [providerReference, created.id],
    );

    const response = await getBooking(created.id).expect(200);
    const booking = response.body as BookingDetailResponse;
    const serialized = JSON.stringify(booking);

    expect(booking.payment?.status).toBe('FAILED');
    expect(booking.payment).not.toHaveProperty('providerReference');
    expect(booking.payment).not.toHaveProperty('failureReason');
    expect(serialized).not.toContain('idempotencyKey');
    expect(serialized).not.toContain('providerReference');
    expect(serialized).not.toContain('failureReason');
    expect(serialized).not.toContain(providerReference);
    expect(serialized).not.toContain('card_declined');
  });

  it('returns 404 with the same message for a foreign booking and an unknown booking', async () => {
    const created = await createBooking([
      { ticketTypeId: vip.id, quantity: 1 },
    ]);

    const foreign = await getBooking(created.id, {
      userId: OTHER_USER_ID,
    }).expect(404);
    const unknown = await getBooking(UNKNOWN_BOOKING_ID).expect(404);

    expect(foreign.body).toEqual({
      statusCode: 404,
      message: `Booking "${created.id}" was not found.`,
      error: 'Not Found',
    });
    expect(unknown.body).toEqual({
      statusCode: 404,
      message: `Booking "${UNKNOWN_BOOKING_ID}" was not found.`,
      error: 'Not Found',
    });
  });

  it('validates the booking UUID and the x-user-id header', async () => {
    await getBooking('not-a-uuid').expect(400);
    await getBooking(UNKNOWN_BOOKING_ID, { userId: null }).expect(400);
    await getBooking(UNKNOWN_BOOKING_ID, { userId: '   ' }).expect(400);
    await getBooking(UNKNOWN_BOOKING_ID, { userId: 'u'.repeat(65) }).expect(
      400,
    );
  });

  it('does not modify any booking, item, payment or inventory record', async () => {
    const created = await createBooking([
      { ticketTypeId: vip.id, quantity: 2 },
      { ticketTypeId: ga.id, quantity: 3 },
    ]);

    const bookingBefore = await bookingRows(created.id);
    const ticketTypesBefore = await ticketTypeRows();

    await getBooking(created.id).expect(200);
    await getBooking(created.id).expect(200);

    expect(await bookingRows(created.id)).toEqual(bookingBefore);
    expect(await ticketTypeRows()).toEqual(ticketTypesBefore);
  });
});
