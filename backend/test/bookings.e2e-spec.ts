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

type InventorySnapshot = {
  reservedQuantity: number;
  soldQuantity: number;
};

const USER_ID = `e2e-user-${randomUUID()}`;
const UNKNOWN_TICKET_TYPE_ID = '44444444-4444-4444-8444-444444444444';
const FORCED_FAILURE_CONSTRAINT = 'chk_e2e_force_payment_failure';
const FORCED_FAILURE_AMOUNT = 700;

describe('Bookings (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let originalInventory: Map<string, InventorySnapshot>;
  let vip: TicketTypeResponse;
  let frontRow: TicketTypeResponse;
  let ga: TicketTypeResponse;

  function idempotencyKey(): string {
    return randomUUID();
  }

  function createBooking(
    body: Record<string, unknown>,
    headers: { userId?: string | null; idempotencyKey?: string | null } = {},
  ) {
    const requestBuilder = request(app.getHttpServer()).post('/bookings');
    const userId = headers.userId === undefined ? USER_ID : headers.userId;
    const key =
      headers.idempotencyKey === undefined
        ? idempotencyKey()
        : headers.idempotencyKey;

    if (userId !== null) {
      requestBuilder.set('x-user-id', userId);
    }

    if (key !== null) {
      requestBuilder.set('Idempotency-Key', key);
    }

    return requestBuilder.send(body);
  }

  async function listTicketTypes(): Promise<TicketTypeResponse[]> {
    const response = await request(app.getHttpServer())
      .get('/ticket-types')
      .expect(200);

    return response.body as TicketTypeResponse[];
  }

  async function availableQuantity(code: string): Promise<number> {
    const ticketTypes = await listTicketTypes();
    const ticketType = ticketTypes.find((item) => item.code === code);

    if (!ticketType) {
      throw new Error(`Ticket type "${code}" was not found.`);
    }

    return ticketType.availableQuantity;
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

  async function countUserBookings(): Promise<number> {
    return countRows(
      'SELECT COUNT(*) AS count FROM bookings WHERE user_id = ?',
      [USER_ID],
    );
  }

  async function countUserBookingItems(): Promise<number> {
    return countRows(
      'SELECT COUNT(*) AS count FROM booking_items WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)',
      [USER_ID],
    );
  }

  async function countUserPayments(): Promise<number> {
    return countRows(
      'SELECT COUNT(*) AS count FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)',
      [USER_ID],
    );
  }

  async function dropForcedFailureConstraintIfPresent(): Promise<void> {
    const [row] = (await dataSource.query(
      `SELECT COUNT(*) AS count
         FROM information_schema.table_constraints
        WHERE constraint_schema = DATABASE()
          AND table_name = 'payments'
          AND constraint_name = ?`,
      [FORCED_FAILURE_CONSTRAINT],
    )) as Array<{ count: number }>;

    if (Number(row.count) > 0) {
      await dataSource.query(
        `ALTER TABLE payments DROP CHECK ${FORCED_FAILURE_CONSTRAINT}`,
      );
    }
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
    frontRow = ticketTypes.find(
      (item) => item.code === 'FRONT_ROW',
    ) as TicketTypeResponse;
    ga = ticketTypes.find((item) => item.code === 'GA') as TicketTypeResponse;

    await dropForcedFailureConstraintIfPresent();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized && originalInventory) {
      try {
        await dropForcedFailureConstraintIfPresent();
      } finally {
        // Payments reference bookings, so they must be removed first.
        await dataSource.query(
          'DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)',
          [USER_ID],
        );
        await dataSource.query(
          'DELETE FROM booking_items WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)',
          [USER_ID],
        );
        await dataSource.query('DELETE FROM bookings WHERE user_id = ?', [
          USER_ID,
        ]);

        for (const [id, snapshot] of originalInventory) {
          await dataSource.query(
            'UPDATE ticket_types SET reserved_quantity = ?, sold_quantity = ? WHERE id = ?',
            [snapshot.reservedQuantity, snapshot.soldQuantity, id],
          );
        }
      }
    }

    await app?.close();
  });

  it('POST /bookings creates a pending booking, reserves inventory and schedules a pending payment', async () => {
    const key = idempotencyKey();
    const vipBefore = await availableQuantity('VIP');
    const gaBefore = await availableQuantity('GA');

    const response = await createBooking(
      {
        items: [
          { ticketTypeId: vip.id, quantity: 2 },
          { ticketTypeId: ga.id, quantity: 1 },
        ],
      },
      { idempotencyKey: key },
    ).expect(201);

    const booking = response.body as BookingResponse;

    expect(Object.keys(booking).sort()).toEqual([
      'createdAt',
      'currency',
      'expiresAt',
      'id',
      'items',
      'status',
      'totalAmount',
      'userId',
    ]);
    expect(booking.userId).toBe(USER_ID);
    expect(booking.status).toBe('PENDING_PAYMENT');
    expect(booking.totalAmount).toBe('210.00');
    expect(booking.currency).toBe('USD');
    expect(booking.items).toEqual([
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
    ]);
    expect(
      new Date(booking.expiresAt).getTime() -
        new Date(booking.createdAt).getTime(),
    ).toBe(10 * 60 * 1000);

    expect(await availableQuantity('VIP')).toBe(vipBefore - 2);
    expect(await availableQuantity('GA')).toBe(gaBefore - 1);

    const [bookingRow] = (await dataSource.query(
      'SELECT status, currency, total_amount FROM bookings WHERE id = ?',
      [booking.id],
    )) as Array<{ status: string; currency: string; total_amount: string }>;

    expect(bookingRow).toEqual({
      status: 'PENDING_PAYMENT',
      currency: 'USD',
      total_amount: '210.00',
    });

    const [paymentRow] = (await dataSource.query(
      `SELECT booking_id, amount, currency, status, provider_reference,
              failure_reason, attempted_at, completed_at
         FROM payments
        WHERE booking_id = ?`,
      [booking.id],
    )) as Array<{
      booking_id: string;
      amount: string;
      currency: string;
      status: string;
      provider_reference: string | null;
      failure_reason: string | null;
      attempted_at: Date | null;
      completed_at: Date | null;
    }>;

    expect(paymentRow).toMatchObject({
      booking_id: booking.id,
      amount: '210.00',
      currency: 'USD',
      status: 'PENDING',
      provider_reference: null,
      failure_reason: null,
      completed_at: null,
    });
    expect(paymentRow.attempted_at).not.toBeNull();
  });

  it('replays a matching idempotent request with 200 without reserving again', async () => {
    const key = idempotencyKey();
    const body = { items: [{ ticketTypeId: vip.id, quantity: 1 }] };
    const vipBefore = await availableQuantity('VIP');

    const created = await createBooking(body, { idempotencyKey: key }).expect(
      201,
    );
    const replayed = await createBooking(body, { idempotencyKey: key }).expect(
      200,
    );

    expect((replayed.body as BookingResponse).id).toBe(
      (created.body as BookingResponse).id,
    );
    expect(replayed.body).toEqual(created.body);
    expect(await availableQuantity('VIP')).toBe(vipBefore - 1);

    const [{ count }] = (await dataSource.query(
      'SELECT COUNT(*) AS count FROM bookings WHERE user_id = ? AND idempotency_key = ?',
      [USER_ID, key],
    )) as Array<{ count: number }>;

    expect(Number(count)).toBe(1);

    const payments = await countRows(
      'SELECT COUNT(*) AS count FROM payments WHERE booking_id = ?',
      [(created.body as BookingResponse).id],
    );

    expect(payments).toBe(1);
  });

  it('rejects the same idempotency key with a different payload with 409', async () => {
    const key = idempotencyKey();

    await createBooking(
      { items: [{ ticketTypeId: vip.id, quantity: 1 }] },
      { idempotencyKey: key },
    ).expect(201);

    const vipAfterCreate = await availableQuantity('VIP');

    await createBooking(
      { items: [{ ticketTypeId: vip.id, quantity: 2 }] },
      { idempotencyKey: key },
    ).expect(409);

    expect(await availableQuantity('VIP')).toBe(vipAfterCreate);
  });

  it('sells a booking to exactly one of two concurrent requests with the same key and payload', async () => {
    const key = idempotencyKey();
    const body = { items: [{ ticketTypeId: vip.id, quantity: 2 }] };
    const vipBefore = await availableQuantity('VIP');

    const responses = await Promise.all([
      createBooking(body, { idempotencyKey: key }),
      createBooking(body, { idempotencyKey: key }),
    ]);

    expect(
      responses.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([200, 201]);
    expect(new Set(responses.map((response) => response.body.id)).size).toBe(1);
    expect(await availableQuantity('VIP')).toBe(vipBefore - 2);

    const [{ count }] = (await dataSource.query(
      'SELECT COUNT(*) AS count FROM bookings WHERE user_id = ? AND idempotency_key = ?',
      [USER_ID, key],
    )) as Array<{ count: number }>;

    expect(Number(count)).toBe(1);

    expect(
      await countRows(
        'SELECT COUNT(*) AS count FROM payments WHERE booking_id = ?',
        [(responses[0].body as BookingResponse).id],
      ),
    ).toBe(1);
  });

  it('creates only one booking for two concurrent requests with the same key and different payloads', async () => {
    const key = idempotencyKey();

    const responses = await Promise.all([
      createBooking(
        { items: [{ ticketTypeId: vip.id, quantity: 1 }] },
        { idempotencyKey: key },
      ),
      createBooking(
        { items: [{ ticketTypeId: ga.id, quantity: 1 }] },
        { idempotencyKey: key },
      ),
    ]);

    expect(
      responses.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([201, 409]);

    const [{ count }] = (await dataSource.query(
      'SELECT COUNT(*) AS count FROM bookings WHERE user_id = ? AND idempotency_key = ?',
      [USER_ID, key],
    )) as Array<{ count: number }>;

    expect(Number(count)).toBe(1);
  });

  it('requires the x-user-id and Idempotency-Key headers', async () => {
    const body = { items: [{ ticketTypeId: vip.id, quantity: 1 }] };

    await createBooking(body, { userId: null }).expect(400);
    await createBooking(body, { idempotencyKey: null }).expect(400);
  });

  it('validates the body, the per-ticket-type maximum and the booking total', async () => {
    await createBooking({ items: [] }).expect(400);
    await createBooking({ items: [], userId: USER_ID }).expect(400);
    await createBooking({
      items: [{ ticketTypeId: vip.id, quantity: 0 }],
    }).expect(400);
    await createBooking({
      items: [{ ticketTypeId: vip.id, quantity: 11 }],
    }).expect(400);
    await createBooking({
      items: [{ ticketTypeId: 'not-a-uuid', quantity: 1 }],
    }).expect(400);
    await createBooking({
      items: [
        { ticketTypeId: vip.id, quantity: 10 },
        { ticketTypeId: frontRow.id, quantity: 10 },
        { ticketTypeId: ga.id, quantity: 1 },
      ],
    }).expect(400);
  });

  it('rejects duplicate ticket types in one request with 400', async () => {
    await createBooking({
      items: [
        { ticketTypeId: vip.id, quantity: 1 },
        { ticketTypeId: vip.id.toUpperCase(), quantity: 1 },
      ],
    }).expect(400);
  });

  it('returns 404 for an unknown ticket type', async () => {
    await createBooking({
      items: [{ ticketTypeId: UNKNOWN_TICKET_TYPE_ID, quantity: 1 }],
    }).expect(404);
  });

  it('rejects a multi-tier request before any write when one tier lacks inventory', async () => {
    await dataSource.query(
      'UPDATE ticket_types SET reserved_quantity = total_quantity - 1 WHERE id = ?',
      [ga.id],
    );

    const gaBefore = await availableQuantity('GA');
    const vipBefore = await availableQuantity('VIP');
    const bookingsBefore = await countUserBookings();

    // This rejection happens before the first insert, so it proves the
    // availability check but not transaction rollback.
    await createBooking({
      items: [
        { ticketTypeId: vip.id, quantity: 1 },
        { ticketTypeId: ga.id, quantity: 2 },
      ],
    }).expect(409);

    expect(await availableQuantity('GA')).toBe(gaBefore);
    expect(await availableQuantity('VIP')).toBe(vipBefore);
    expect(await countUserBookings()).toBe(bookingsBefore);
  });

  it('rolls back the booking, items, payment and inventory when a write fails after the inventory update', async () => {
    const key = idempotencyKey();
    const vipBefore = await availableQuantity('VIP');
    const bookingsBefore = await countUserBookings();
    const itemsBefore = await countUserBookingItems();
    const paymentsBefore = await countUserPayments();

    // A temporary test-owned constraint makes the payment insert (which runs
    // after the booking, booking items and inventory updates) fail, without
    // adding any production test hook. The predicate holds for every existing
    // row, and the 700.00 total identifies this booking because no other test
    // in the suite creates that amount.
    await dataSource.query(
      `ALTER TABLE payments ADD CONSTRAINT ${FORCED_FAILURE_CONSTRAINT} CHECK (amount <> ${FORCED_FAILURE_AMOUNT}.00)`,
    );

    try {
      await createBooking(
        { items: [{ ticketTypeId: vip.id, quantity: 7 }] },
        { idempotencyKey: key },
      ).expect(500);
    } finally {
      await dropForcedFailureConstraintIfPresent();
    }

    expect(
      await countRows(
        'SELECT COUNT(*) AS count FROM bookings WHERE user_id = ? AND idempotency_key = ?',
        [USER_ID, key],
      ),
    ).toBe(0);
    expect(await countUserBookings()).toBe(bookingsBefore);
    expect(await countUserBookingItems()).toBe(itemsBefore);
    expect(await countUserPayments()).toBe(paymentsBefore);
    expect(await availableQuantity('VIP')).toBe(vipBefore);
  });

  it('sells the last ticket to exactly one of two concurrent requests', async () => {
    await dataSource.query(
      'UPDATE ticket_types SET reserved_quantity = total_quantity - 1 WHERE id = ?',
      [ga.id],
    );

    expect(await availableQuantity('GA')).toBe(1);

    const body = { items: [{ ticketTypeId: ga.id, quantity: 1 }] };
    const responses = await Promise.all([
      createBooking(body),
      createBooking(body),
    ]);
    const statuses = responses
      .map((response) => response.status)
      .sort((left, right) => left - right);

    expect(statuses).toEqual([201, 409]);
    expect(await availableQuantity('GA')).toBe(0);
  });
});
