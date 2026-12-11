import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

type TicketTypeResponse = {
  id: string;
  code: string;
  name: string;
  price: string;
  totalQuantity: number;
  availableQuantity: number;
};

const SEEDED_TICKET_TYPES = [
  { code: 'FRONT_ROW', name: 'Front Row', price: '50.00', totalQuantity: 200 },
  {
    code: 'GA',
    name: 'General Admission',
    price: '10.00',
    totalQuantity: 500,
  },
  { code: 'VIP', name: 'VIP', price: '100.00', totalQuantity: 100 },
];

describe('TicketTypes (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /ticket-types returns ticket availability', async () => {
    const response = await request(app.getHttpServer())
      .get('/ticket-types')
      .expect(200);

    const body = response.body as TicketTypeResponse[];

    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThanOrEqual(SEEDED_TICKET_TYPES.length);

    for (const ticketType of body) {
      expect(Object.keys(ticketType).sort()).toEqual([
        'availableQuantity',
        'code',
        'id',
        'name',
        'price',
        'totalQuantity',
      ]);
      expect(typeof ticketType.id).toBe('string');
      expect(typeof ticketType.code).toBe('string');
      expect(typeof ticketType.name).toBe('string');
      expect(typeof ticketType.price).toBe('string');
      expect(Number.isInteger(ticketType.totalQuantity)).toBe(true);
      expect(Number.isInteger(ticketType.availableQuantity)).toBe(true);
      expect(ticketType.availableQuantity).toBeGreaterThanOrEqual(0);
      expect(ticketType.availableQuantity).toBeLessThanOrEqual(
        ticketType.totalQuantity,
      );
    }

    for (const seeded of SEEDED_TICKET_TYPES) {
      const ticketType = body.find((item) => item.code === seeded.code);

      expect(ticketType).toMatchObject(seeded);
    }
  });
});
