import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Seed ticket types for the concert.
 *
 * Initial inventory (configurable by editing this seed before first deploy):
 * - VIP: 100 seats at $100.00
 * - FRONT_ROW: 200 seats at $50.00
 * - GA: 500 seats at $10.00
 *
 * These values are intentionally conservative for a single-concert demo and
 * can be adjusted in a follow-up migration/environment-specific seed.
 */
const TICKET_TYPES = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    code: 'VIP',
    name: 'VIP',
    price: '100.00',
    totalQuantity: 100,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    code: 'FRONT_ROW',
    name: 'Front Row',
    price: '50.00',
    totalQuantity: 200,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    code: 'GA',
    name: 'General Admission',
    price: '10.00',
    totalQuantity: 500,
  },
] as const;

export class SeedTicketTypes1777258800001 implements MigrationInterface {
  name = 'SeedTicketTypes1777258800001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const ticketType of TICKET_TYPES) {
      await queryRunner.query(
        `
          INSERT INTO \`ticket_types\` (
            \`id\`,
            \`code\`,
            \`name\`,
            \`price\`,
            \`total_quantity\`,
            \`reserved_quantity\`,
            \`sold_quantity\`
          ) VALUES (?, ?, ?, ?, ?, 0, 0)
        `,
        [
          ticketType.id,
          ticketType.code,
          ticketType.name,
          ticketType.price,
          ticketType.totalQuantity,
        ],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `
        DELETE FROM \`ticket_types\`
        WHERE \`code\` IN (?, ?, ?)
      `,
      ['VIP', 'FRONT_ROW', 'GA'],
    );
  }
}
