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

type BookingListResponse = {
  data: BookingDetailResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

type InventorySnapshot = {
  reservedQuantity: number;
  soldQuantity: number;
};

const USER_ID = `e2e-list-${randomUUID()}`;
const OTHER_USER_ID = `e2e-list-other-${randomUUID()}`;
const FILTER_USER_ID = `e2e-list-filter-${randomUUID()}`;
const PAGE_USER_ID = `e2e-list-page-${randomUUID()}`;
const EMPTY_USER_ID = `e2e-list-empty-${randomUUID()}`;
const WRITE_USER_ID = `e2e-list-write-${randomUUID()}`;
const USER_IDS = [
  USER_ID,
  OTHER_USER_ID,
  FILTER_USER_ID,
  PAGE_USER_ID,
  EMPTY_USER_ID,
  WRITE_USER_ID,
];

describe('Booking list (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let originalInventory: Map<string, InventorySnapshot>;
  let vip: TicketTypeResponse;
  let ga: TicketTypeResponse;

  function listBookings(
    query = '',
    headers: { userId?: string | null } = {},
  ) {
    const requestBuilder = request(app.getHttpServer()).get(
      `/bookings${query}`,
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

  async function setCreatedAt(bookingId: string, value: string): Promise<void> {
    await dataSource.query(
      'UPDATE bookings SET created_at = ? WHERE id = ?',
      [value, bookingId],
    );
  }

  async function bookingRows(): Promise<unknown[]> {
    const placeholders = USER_IDS.map(() => '?').join(', ');

    return (await dataSource.query(
      `SELECT * FROM bookings WHERE user_id IN (${placeholders}) ORDER BY id`,
      USER_IDS,
    )) as unknown[];
  }

  async function bookingItemRows(): Promise<unknown[]> {
    const placeholders = USER_IDS.map(() => '?').join(', ');

    return (await dataSource.query(
      `SELECT * FROM booking_items
        WHERE booking_id IN (
          SELECT id FROM bookings WHERE user_id IN (${placeholders})
        )
        ORDER BY id`,
      USER_IDS,
    )) as unknown[];
  }

  async function paymentRows(): Promise<unknown[]> {
    const placeholders = USER_IDS.map(() => '?').join(', ');

    return (await dataSource.query(
      `SELECT * FROM payments
        WHERE booking_id IN (
          SELECT id FROM bookings WHERE user_id IN (${placeholders})
        )
        ORDER BY id`,
      USER_IDS,
    )) as unknown[];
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
        for (const userId of USER_IDS) {
          // Payments reference bookings, so they must be removed first.
          await dataSource.query(
            'DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)',
            [userId],
          );
          await dataSource.query(
            'DELETE FROM booking_items WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ?)',
            [userId],
          );
          await dataSource.query('DELETE FROM bookings WHERE user_id = ?', [
            userId,
          ]);
        }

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

  it('returns the owner bookings newest first with details and pagination defaults', async () => {
    const oldest = await createBooking([
      { ticketTypeId: vip.id, quantity: 1 },
    ]);
    const middle = await createBooking([{ ticketTypeId: ga.id, quantity: 2 }]);
    const newest = await createBooking([
      { ticketTypeId: vip.id, quantity: 1 },
      { ticketTypeId: ga.id, quantity: 1 },
    ]);

    await createBooking(
      [{ ticketTypeId: vip.id, quantity: 1 }],
      OTHER_USER_ID,
    );

    await setCreatedAt(oldest.id, '2026-03-01 00:00:00.000');
    await setCreatedAt(middle.id, '2026-03-02 00:00:00.000');
    await setCreatedAt(newest.id, '2026-03-03 00:00:00.000');

    const providerReference = `prov_${randomUUID()}`;

    await dataSource.query(
      `UPDATE payments
          SET status = 'FAILED',
              provider_reference = ?,
              failure_reason = 'card_declined'
        WHERE booking_id = ?`,
      [providerReference, oldest.id],
    );

    const response = await listBookings().expect(200);
    const body = response.body as BookingListResponse;

    expect(body.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 3,
      totalPages: 1,
    });
    expect(body.data.map((booking) => booking.id)).toEqual([
      newest.id,
      middle.id,
      oldest.id,
    ]);
    expect(body.data.every((booking) => booking.userId === USER_ID)).toBe(true);
    expect(Object.keys(body.data[0]).sort()).toEqual([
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

    expect(body.data[0].items).toEqual(
      [
        {
          ticketTypeId: vip.id,
          ticketTypeName: vip.name,
          unitPrice: vip.price,
          quantity: 1,
          lineTotal: vip.price,
        },
        {
          ticketTypeId: ga.id,
          ticketTypeName: ga.name,
          unitPrice: ga.price,
          quantity: 1,
          lineTotal: ga.price,
        },
      ].sort((left, right) => (left.ticketTypeId < right.ticketTypeId ? -1 : 1)),
    );

    expect(body.data[2].payment).toMatchObject({
      status: 'FAILED',
      amount: oldest.totalAmount,
      currency: 'USD',
    });
    expect(Object.keys(body.data[2].payment as object).sort()).toEqual([
      'amount',
      'attemptedAt',
      'completedAt',
      'currency',
      'status',
    ]);

    const serialized = JSON.stringify(body);

    expect(serialized).not.toContain('idempotencyKey');
    expect(serialized).not.toContain('providerReference');
    expect(serialized).not.toContain('failureReason');
    expect(serialized).not.toContain(providerReference);
    expect(serialized).not.toContain('card_declined');
  });

  it('filters by status inside the user scope', async () => {
    const pending = await createBooking(
      [{ ticketTypeId: vip.id, quantity: 1 }],
      FILTER_USER_ID,
    );
    const confirmed = await createBooking(
      [{ ticketTypeId: ga.id, quantity: 1 }],
      FILTER_USER_ID,
    );
    const pendingAgain = await createBooking(
      [{ ticketTypeId: vip.id, quantity: 1 }],
      FILTER_USER_ID,
    );
    await createBooking(
      [{ ticketTypeId: vip.id, quantity: 1 }],
      OTHER_USER_ID,
    );

    await dataSource.query(
      `UPDATE bookings
          SET status = 'CONFIRMED', paid_at = '2026-03-04 00:00:00.000'
        WHERE id = ?`,
      [confirmed.id],
    );

    const confirmedResponse = await listBookings('?status=CONFIRMED', {
      userId: FILTER_USER_ID,
    }).expect(200);
    const confirmedBody = confirmedResponse.body as BookingListResponse;

    expect(confirmedBody.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
    });
    expect(confirmedBody.data.map((booking) => booking.id)).toEqual([
      confirmed.id,
    ]);
    expect(confirmedBody.data[0].status).toBe('CONFIRMED');

    const cancelledResponse = await listBookings('?status=CANCELLED', {
      userId: FILTER_USER_ID,
    }).expect(200);
    const cancelledBody = cancelledResponse.body as BookingListResponse;

    expect(cancelledBody).toEqual({
      data: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
    });

    const pendingResponse = await listBookings('?status=PENDING_PAYMENT', {
      userId: FILTER_USER_ID,
    }).expect(200);
    const pendingBody = pendingResponse.body as BookingListResponse;

    expect(pendingBody.pagination.total).toBe(2);
    expect(pendingBody.data.map((booking) => booking.id)).not.toContain(
      confirmed.id,
    );
    expect(pendingBody.data.map((booking) => booking.id)).toEqual(
      expect.arrayContaining([pending.id, pendingAgain.id]),
    );
  });

  it('paginates with database-level skip and take', async () => {
    const created: BookingResponse[] = [];

    for (let index = 0; index < 5; index += 1) {
      created.push(
        await createBooking(
          [{ ticketTypeId: vip.id, quantity: 1 }],
          PAGE_USER_ID,
        ),
      );
    }

    for (let index = 0; index < created.length; index += 1) {
      await setCreatedAt(
        created[index].id,
        `2026-04-0${index + 1} 00:00:00.000`,
      );
    }

    const response = await listBookings('?page=2&limit=2', {
      userId: PAGE_USER_ID,
    }).expect(200);
    const body = response.body as BookingListResponse;

    expect(body.pagination).toEqual({
      page: 2,
      limit: 2,
      total: 5,
      totalPages: 3,
    });
    expect(body.data.map((booking) => booking.id)).toEqual([
      created[2].id,
      created[1].id,
    ]);
  });

  it('returns an empty page for a user without bookings', async () => {
    const response = await listBookings('', { userId: EMPTY_USER_ID }).expect(
      200,
    );

    expect(response.body).toEqual({
      data: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
    });
  });

  it('validates the header, query values and unknown parameters', async () => {
    await listBookings('', { userId: null }).expect(400);
    await listBookings('', { userId: '   ' }).expect(400);
    await listBookings('', { userId: 'u'.repeat(65) }).expect(400);

    await listBookings('?page=0').expect(400);
    await listBookings('?page=1.5').expect(400);
    await listBookings('?page=nope').expect(400);
    await listBookings('?limit=0').expect(400);
    await listBookings('?limit=51').expect(400);
    await listBookings('?limit=2.5').expect(400);
    await listBookings('?status=NOT_A_STATUS').expect(400);
    await listBookings('?unexpected=value').expect(400);

    await listBookings('?page=1&limit=50&status=CONFIRMED').expect(200);
  });

  it('does not modify any booking, item, payment or inventory record', async () => {
    await createBooking(
      [
        { ticketTypeId: vip.id, quantity: 2 },
        { ticketTypeId: ga.id, quantity: 3 },
      ],
      WRITE_USER_ID,
    );

    const bookingsBefore = await bookingRows();
    const itemsBefore = await bookingItemRows();
    const paymentsBefore = await paymentRows();
    const ticketTypesBefore = await ticketTypeRows();

    await listBookings('', { userId: WRITE_USER_ID }).expect(200);
    await listBookings('?limit=1', { userId: WRITE_USER_ID }).expect(200);

    expect(await bookingRows()).toEqual(bookingsBefore);
    expect(await bookingItemRows()).toEqual(itemsBefore);
    expect(await paymentRows()).toEqual(paymentsBefore);
    expect(await ticketTypeRows()).toEqual(ticketTypesBefore);
  });
});
