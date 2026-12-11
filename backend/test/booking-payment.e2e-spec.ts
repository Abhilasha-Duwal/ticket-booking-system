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

type BookingRow = {
  status: string;
  paid_at: Date | null;
};

type PaymentRow = {
  status: string;
  amount: string;
  currency: string;
  provider_reference: string | null;
  failure_reason: string | null;
  completed_at: Date | null;
};

type InventorySnapshot = {
  reservedQuantity: number;
  soldQuantity: number;
};

const USER_ID = `e2e-payment-${randomUUID()}`;
const OTHER_USER_ID = `e2e-payment-other-${randomUUID()}`;
const UNKNOWN_BOOKING_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DETAIL_KEYS = [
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
];

describe('Booking payment simulation (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let originalInventory: Map<string, InventorySnapshot>;
  let vip: TicketTypeResponse;
  let frontRow: TicketTypeResponse;
  let ga: TicketTypeResponse;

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

  function payRequest(
    bookingId: string,
    body: Record<string, unknown>,
    userId: string | null = USER_ID,
  ) {
    const requestBuilder = request(app.getHttpServer()).post(
      `/bookings/${bookingId}/pay`,
    );

    if (userId !== null) {
      requestBuilder.set('x-user-id', userId);
    }

    return requestBuilder.send(body);
  }

  function pay(bookingId: string, outcome: 'SUCCESS' | 'FAILURE') {
    return payRequest(bookingId, { outcome });
  }

  async function bookingRow(bookingId: string): Promise<BookingRow> {
    const [row] = (await dataSource.query(
      'SELECT status, paid_at FROM bookings WHERE id = ?',
      [bookingId],
    )) as BookingRow[];

    return row;
  }

  async function paymentRows(bookingId: string): Promise<PaymentRow[]> {
    return (await dataSource.query(
      `SELECT status, amount, currency, provider_reference, failure_reason, completed_at
         FROM payments
        WHERE booking_id = ?
        ORDER BY id`,
      [bookingId],
    )) as PaymentRow[];
  }

  async function inventoryOf(ticketTypeId: string): Promise<InventorySnapshot> {
    const [row] = (await dataSource.query(
      'SELECT reserved_quantity, sold_quantity FROM ticket_types WHERE id = ?',
      [ticketTypeId],
    )) as Array<{ reserved_quantity: number; sold_quantity: number }>;

    return {
      reservedQuantity: Number(row.reserved_quantity),
      soldQuantity: Number(row.sold_quantity),
    };
  }

  async function listTicketTypes(): Promise<TicketTypeResponse[]> {
    const response = await request(app.getHttpServer())
      .get('/ticket-types')
      .expect(200);

    return response.body as TicketTypeResponse[];
  }

  async function countRows(
    sql: string,
    parameters: unknown[] = [],
  ): Promise<number> {
    const [row] = (await dataSource.query(sql, parameters)) as Array<{
      count: number;
    }>;

    return Number(row.count);
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    dataSource = app.get(DataSource);

    const rows = (await dataSource.query(
      'SELECT id, reserved_quantity, sold_quantity FROM ticket_types',
    )) as Array<{
      id: string;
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
    frontRow = ticketTypes.find(
      (item) => item.code === 'FRONT_ROW',
    ) as TicketTypeResponse;
    ga = ticketTypes.find((item) => item.code === 'GA') as TicketTypeResponse;
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized || !originalInventory) {
      await app?.close();
      return;
    }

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

      const leftovers = await countRows(
        'SELECT COUNT(*) AS count FROM bookings WHERE user_id IN (?, ?)',
        [USER_ID, OTHER_USER_ID],
      );
      const leftoverPayments = await countRows(
        'SELECT COUNT(*) AS count FROM payments WHERE booking_id NOT IN (SELECT id FROM bookings)',
      );

      if (leftovers !== 0 || leftoverPayments !== 0) {
        throw new Error(
          `Payment e2e cleanup left ${leftovers} bookings and ${leftoverPayments} orphaned payments behind.`,
        );
      }

      for (const [id, snapshot] of originalInventory) {
        const current = await inventoryOf(id);

        if (
          current.reservedQuantity !== snapshot.reservedQuantity ||
          current.soldQuantity !== snapshot.soldQuantity
        ) {
          throw new Error(
            `Payment e2e cleanup did not restore ticket type "${id}" inventory.`,
          );
        }
      }
    } finally {
      await app?.close();
    }
  });

  it('stores expiry timestamps that compare correctly with the database UTC clock', async () => {
    const [clock] = (await dataSource.query(
      `SELECT @@SESSION.time_zone AS session_time_zone,
              TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), CURRENT_TIMESTAMP(3)) AS session_offset_seconds`,
    )) as Array<{
      session_time_zone: string;
      session_offset_seconds: number;
    }>;

    // The driver's `timezone: 'Z'` does not establish the session timezone, so
    // it is read here instead of assumed.
    expect(typeof clock.session_time_zone).toBe('string');
    expect(Number.isFinite(Number(clock.session_offset_seconds))).toBe(true);

    const created = await createBooking([
      { ticketTypeId: vip.id, quantity: 1 },
    ]);
    const [row] = (await dataSource.query(
      `SELECT expires_at > UTC_TIMESTAMP(3) AS in_future,
              TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), expires_at) AS ttl_seconds
         FROM bookings
        WHERE id = ?`,
      [created.id],
    )) as Array<{ in_future: number; ttl_seconds: number }>;

    expect(Number(row.in_future)).toBe(1);
    expect(Number(row.ttl_seconds)).toBeGreaterThan(590);
    expect(Number(row.ttl_seconds)).toBeLessThanOrEqual(600);
  });

  it('confirms the booking, sells the reservation and settles a simulated success', async () => {
    const vipBefore = await inventoryOf(vip.id);
    const gaBefore = await inventoryOf(ga.id);
    const created = await createBooking([
      { ticketTypeId: vip.id, quantity: 2 },
      { ticketTypeId: ga.id, quantity: 1 },
    ]);

    expect(await inventoryOf(vip.id)).toEqual({
      ...vipBefore,
      reservedQuantity: vipBefore.reservedQuantity + 2,
    });

    const response = await pay(created.id, 'SUCCESS').expect(200);
    const booking = response.body as BookingDetailResponse;

    expect(Object.keys(booking).sort()).toEqual(DETAIL_KEYS);
    expect(booking.id).toBe(created.id);
    expect(booking.status).toBe('CONFIRMED');
    expect(booking.paidAt).not.toBeNull();
    expect(booking.payment).toMatchObject({
      status: 'SUCCEEDED',
      amount: created.totalAmount,
      currency: 'USD',
    });
    expect(booking.payment?.completedAt).not.toBeNull();

    const row = await bookingRow(created.id);
    const [payment] = await paymentRows(created.id);

    expect(row.status).toBe('CONFIRMED');
    expect(row.paid_at).not.toBeNull();
    expect(payment).toMatchObject({
      status: 'SUCCEEDED',
      amount: created.totalAmount,
      currency: 'USD',
      provider_reference: null,
      failure_reason: null,
    });
    expect(payment.completed_at).not.toBeNull();
    expect(new Date(payment.completed_at as Date).getTime()).toBe(
      new Date(row.paid_at as Date).getTime(),
    );

    const [clockDelta] = (await dataSource.query(
      'SELECT ABS(TIMESTAMPDIFF(SECOND, paid_at, UTC_TIMESTAMP(3))) AS delta FROM bookings WHERE id = ?',
      [created.id],
    )) as Array<{ delta: number }>;

    expect(Number(clockDelta.delta)).toBeLessThanOrEqual(60);

    expect(await inventoryOf(vip.id)).toEqual({
      reservedQuantity: vipBefore.reservedQuantity,
      soldQuantity: vipBefore.soldQuantity + 2,
    });
    expect(await inventoryOf(ga.id)).toEqual({
      reservedQuantity: gaBefore.reservedQuantity,
      soldQuantity: gaBefore.soldQuantity + 1,
    });

    const fetched = await request(app.getHttpServer())
      .get(`/bookings/${created.id}`)
      .set('x-user-id', USER_ID)
      .expect(200);

    expect(fetched.body).toEqual(booking);

    await pay(created.id, 'SUCCESS').expect(409);
    expect((await paymentRows(created.id)).length).toBe(1);
    expect(await inventoryOf(vip.id)).toEqual({
      reservedQuantity: vipBefore.reservedQuantity,
      soldQuantity: vipBefore.soldQuantity + 2,
    });
  });

  it('marks a simulated failure, releases the reservation and leaves sold quantity unchanged', async () => {
    const before = await inventoryOf(ga.id);
    const created = await createBooking([{ ticketTypeId: ga.id, quantity: 2 }]);

    const response = await pay(created.id, 'FAILURE').expect(200);
    const booking = response.body as BookingDetailResponse;

    expect(booking.status).toBe('PAYMENT_FAILED');
    expect(booking.paidAt).toBeNull();
    expect(booking.payment).toMatchObject({
      status: 'FAILED',
      amount: created.totalAmount,
      currency: 'USD',
    });
    expect(booking.payment?.completedAt).not.toBeNull();

    const row = await bookingRow(created.id);
    const [payment] = await paymentRows(created.id);

    expect(row.status).toBe('PAYMENT_FAILED');
    expect(row.paid_at).toBeNull();
    expect(payment).toMatchObject({
      status: 'FAILED',
      provider_reference: null,
      failure_reason: 'SIMULATED_FAILURE',
    });
    expect(payment.completed_at).not.toBeNull();
    expect(await inventoryOf(ga.id)).toEqual(before);

    await pay(created.id, 'FAILURE').expect(409);
    expect((await paymentRows(created.id)).length).toBe(1);
    expect(await inventoryOf(ga.id)).toEqual(before);
  });

  it('returns an identical 404 for a foreign booking and an unknown booking without writing', async () => {
    const before = await inventoryOf(vip.id);
    const created = await createBooking([
      { ticketTypeId: vip.id, quantity: 1 },
    ]);
    const reservedAfterCreate = await inventoryOf(vip.id);

    const foreign = await payRequest(
      created.id,
      { outcome: 'SUCCESS' },
      OTHER_USER_ID,
    ).expect(404);
    const unknown = await pay(UNKNOWN_BOOKING_ID, 'SUCCESS').expect(404);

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

    const row = await bookingRow(created.id);
    const [payment] = await paymentRows(created.id);

    expect(row.status).toBe('PENDING_PAYMENT');
    expect(row.paid_at).toBeNull();
    expect(payment?.status).toBe('PENDING');
    expect(await inventoryOf(vip.id)).toEqual(reservedAfterCreate);

    // The inventory released by the suite's own cleanup is the only change
    // allowed once the booking is removed; nothing was released here.
    expect(reservedAfterCreate.reservedQuantity).toBe(
      before.reservedQuantity + 1,
    );
  });

  it('validates the non-UUID booking ID, the header and the simulated outcome', async () => {
    const created = await createBooking([{ ticketTypeId: ga.id, quantity: 1 }]);
    const reservedAfterCreate = await inventoryOf(ga.id);

    await payRequest('not-a-uuid', { outcome: 'SUCCESS' }).expect(400);
    await payRequest(created.id, { outcome: 'SUCCESS' }, null).expect(400);
    await payRequest(created.id, { outcome: 'SUCCESS' }, '   ').expect(400);
    await payRequest(created.id, { outcome: 'SUCCESS' }, 'u'.repeat(65)).expect(
      400,
    );
    await payRequest(created.id, {}).expect(400);
    await payRequest(created.id, { outcome: 'MAYBE' }).expect(400);
    await payRequest(created.id, {
      outcome: 'SUCCESS',
      providerReference: 'prov_forged',
    }).expect(400);

    expect((await bookingRow(created.id)).status).toBe('PENDING_PAYMENT');
    expect(await inventoryOf(ga.id)).toEqual(reservedAfterCreate);
  });

  it('expires a pending booking, commits the release, then answers 409', async () => {
    const before = await inventoryOf(frontRow.id);
    const created = await createBooking([
      { ticketTypeId: frontRow.id, quantity: 2 },
    ]);

    await dataSource.query(
      'UPDATE bookings SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE WHERE id = ?',
      [created.id],
    );

    const response = await pay(created.id, 'SUCCESS').expect(409);

    expect(response.body).toEqual({
      statusCode: 409,
      message: `Booking "${created.id}" has expired and can no longer be paid.`,
      error: 'Conflict',
    });

    // Read back from the database after the 409: the expiry must have been
    // committed, not rolled back by the exception.
    const row = await bookingRow(created.id);
    const [payment] = await paymentRows(created.id);

    expect(row.status).toBe('EXPIRED');
    expect(row.paid_at).toBeNull();
    expect(payment).toMatchObject({
      status: 'FAILED',
      provider_reference: null,
      failure_reason: 'RESERVATION_EXPIRED',
    });
    expect(payment.completed_at).not.toBeNull();
    expect(await inventoryOf(frontRow.id)).toEqual(before);

    const fetched = await request(app.getHttpServer())
      .get(`/bookings/${created.id}`)
      .set('x-user-id', USER_ID)
      .expect(200);
    const detail = fetched.body as BookingDetailResponse;

    expect(detail.status).toBe('EXPIRED');
    expect(detail.payment?.status).toBe('FAILED');

    await pay(created.id, 'SUCCESS').expect(409);
    expect((await paymentRows(created.id)).length).toBe(1);
    expect(await inventoryOf(frontRow.id)).toEqual(before);
  });

  it('settles exactly one of two concurrent payments and keeps inventory consistent', async () => {
    const before = await inventoryOf(frontRow.id);
    const created = await createBooking([
      { ticketTypeId: frontRow.id, quantity: 1 },
    ]);

    const responses = await Promise.all([
      pay(created.id, 'SUCCESS'),
      pay(created.id, 'FAILURE'),
    ]);
    const statuses = responses
      .map((response) => response.status)
      .sort((left, right) => left - right);

    expect(statuses).toEqual([200, 409]);

    const winner = responses.find((response) => response.status === 200)
      ?.body as BookingDetailResponse;
    const row = await bookingRow(created.id);
    const payments = await paymentRows(created.id);
    const inventory = await inventoryOf(frontRow.id);

    expect(payments).toHaveLength(1);
    expect(row.status).toBe(winner.status);
    expect(payments[0].status).toBe(winner.payment?.status);

    if (winner.status === 'CONFIRMED') {
      expect(inventory).toEqual({
        reservedQuantity: before.reservedQuantity,
        soldQuantity: before.soldQuantity + 1,
      });
    } else {
      expect(winner.status).toBe('PAYMENT_FAILED');
      expect(inventory).toEqual(before);
    }
  });

  it('releases an expired reservation exactly once across concurrent attempts', async () => {
    const before = await inventoryOf(ga.id);
    const created = await createBooking([{ ticketTypeId: ga.id, quantity: 2 }]);

    await dataSource.query(
      'UPDATE bookings SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE WHERE id = ?',
      [created.id],
    );

    const responses = await Promise.all([
      pay(created.id, 'SUCCESS'),
      pay(created.id, 'SUCCESS'),
    ]);

    expect(responses.map((response) => response.status)).toEqual([409, 409]);

    const row = await bookingRow(created.id);
    const payments = await paymentRows(created.id);

    expect(row.status).toBe('EXPIRED');
    expect(payments).toHaveLength(1);
    expect(payments[0].failure_reason).toBe('RESERVATION_EXPIRED');
    expect(await inventoryOf(ga.id)).toEqual(before);
  });

  it('never leaks provider references or failure details in the pay response', async () => {
    const created = await createBooking([{ ticketTypeId: ga.id, quantity: 1 }]);
    const response = await pay(created.id, 'FAILURE').expect(200);
    const serialized = JSON.stringify(response.body);

    expect(serialized).not.toContain('providerReference');
    expect(serialized).not.toContain('failureReason');
    expect(serialized).not.toContain('SIMULATED_FAILURE');
    expect(serialized).not.toContain('idempotencyKey');
    expect((response.body as BookingDetailResponse).payment).not.toHaveProperty(
      'failureReason',
    );
  });
});
