import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTicketBookingSchema1777258800000 implements MigrationInterface {
  name = 'CreateTicketBookingSchema1777258800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`ticket_types\` (
        \`id\` char(36) NOT NULL,
        \`code\` varchar(32) NOT NULL,
        \`name\` varchar(100) NOT NULL,
        \`price\` decimal(10,2) NOT NULL,
        \`total_quantity\` int unsigned NOT NULL,
        \`reserved_quantity\` int unsigned NOT NULL DEFAULT 0,
        \`sold_quantity\` int unsigned NOT NULL DEFAULT 0,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_ticket_types_code\` (\`code\`),
        CONSTRAINT \`chk_ticket_types_price_non_negative\` CHECK (\`price\` >= 0),
        CONSTRAINT \`chk_ticket_types_total_quantity_non_negative\` CHECK (\`total_quantity\` >= 0),
        CONSTRAINT \`chk_ticket_types_reserved_quantity_non_negative\` CHECK (\`reserved_quantity\` >= 0),
        CONSTRAINT \`chk_ticket_types_sold_quantity_non_negative\` CHECK (\`sold_quantity\` >= 0),
        CONSTRAINT \`chk_ticket_types_inventory_within_total\` CHECK (\`reserved_quantity\` + \`sold_quantity\` <= \`total_quantity\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`bookings\` (
        \`id\` char(36) NOT NULL,
        \`user_id\` varchar(64) NOT NULL,
        \`idempotency_key\` varchar(64) NOT NULL,
        \`status\` enum('PENDING_PAYMENT','CONFIRMED','PAYMENT_FAILED','EXPIRED','CANCELLED') NOT NULL,
        \`total_amount\` decimal(10,2) NOT NULL,
        \`currency\` char(3) NOT NULL DEFAULT 'USD',
        \`expires_at\` datetime(3) NOT NULL,
        \`paid_at\` datetime(3) NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_bookings_user_idempotency\` (\`user_id\`, \`idempotency_key\`),
        KEY \`idx_bookings_user_created\` (\`user_id\`, \`created_at\`),
        KEY \`idx_bookings_status_expires\` (\`status\`, \`expires_at\`),
        KEY \`idx_bookings_status_created\` (\`status\`, \`created_at\`),
        CONSTRAINT \`chk_bookings_total_amount_non_negative\` CHECK (\`total_amount\` >= 0),
        CONSTRAINT \`chk_bookings_currency_usd\` CHECK (\`currency\` = 'USD')
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`booking_items\` (
        \`id\` char(36) NOT NULL,
        \`booking_id\` char(36) NOT NULL,
        \`ticket_type_id\` char(36) NOT NULL,
        \`ticket_type_name_snapshot\` varchar(100) NOT NULL,
        \`unit_price_snapshot\` decimal(10,2) NOT NULL,
        \`quantity\` int unsigned NOT NULL,
        \`line_total\` decimal(10,2) NOT NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_booking_items_booking_ticket_type\` (\`booking_id\`, \`ticket_type_id\`),
        KEY \`idx_booking_items_booking_id\` (\`booking_id\`),
        KEY \`idx_booking_items_ticket_type_id\` (\`ticket_type_id\`),
        CONSTRAINT \`fk_booking_items_booking_id\` FOREIGN KEY (\`booking_id\`) REFERENCES \`bookings\` (\`id\`) ON DELETE RESTRICT ON UPDATE CASCADE,
        CONSTRAINT \`fk_booking_items_ticket_type_id\` FOREIGN KEY (\`ticket_type_id\`) REFERENCES \`ticket_types\` (\`id\`) ON DELETE RESTRICT ON UPDATE CASCADE,
        CONSTRAINT \`chk_booking_items_quantity_positive\` CHECK (\`quantity\` > 0),
        CONSTRAINT \`chk_booking_items_unit_price_non_negative\` CHECK (\`unit_price_snapshot\` >= 0),
        CONSTRAINT \`chk_booking_items_line_total_consistent\` CHECK (\`line_total\` = \`unit_price_snapshot\` * \`quantity\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE \`payments\` (
        \`id\` char(36) NOT NULL,
        \`booking_id\` char(36) NOT NULL,
        \`amount\` decimal(10,2) NOT NULL,
        \`currency\` char(3) NOT NULL DEFAULT 'USD',
        \`status\` enum('PENDING','SUCCEEDED','FAILED') NOT NULL,
        \`provider_reference\` varchar(100) NULL,
        \`failure_reason\` varchar(255) NULL,
        \`attempted_at\` datetime(3) NOT NULL,
        \`completed_at\` datetime(3) NULL,
        \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_payments_booking_id\` (\`booking_id\`),
        UNIQUE KEY \`uq_payments_provider_reference\` (\`provider_reference\`),
        KEY \`idx_payments_booking_status\` (\`booking_id\`, \`status\`),
        CONSTRAINT \`fk_payments_booking_id\` FOREIGN KEY (\`booking_id\`) REFERENCES \`bookings\` (\`id\`) ON DELETE RESTRICT ON UPDATE CASCADE,
        CONSTRAINT \`chk_payments_amount_non_negative\` CHECK (\`amount\` >= 0),
        CONSTRAINT \`chk_payments_currency_usd\` CHECK (\`currency\` = 'USD')
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `payments`');
    await queryRunner.query('DROP TABLE IF EXISTS `booking_items`');
    await queryRunner.query('DROP TABLE IF EXISTS `bookings`');
    await queryRunner.query('DROP TABLE IF EXISTS `ticket_types`');
  }
}
