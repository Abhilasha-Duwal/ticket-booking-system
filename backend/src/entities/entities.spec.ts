import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { DatabaseNamingStrategy } from '../database/database-naming.strategy';
import { Booking, BookingItem, Payment, TicketType } from './index';

type ColumnExpectation = {
  type: string;
  length?: string;
  precision?: number;
  scale?: number;
  nullable?: boolean;
  unsigned?: boolean;
  primary?: boolean;
  default?: string | number;
  onUpdate?: string;
  enum?: string[];
};

type IndexExpectation = {
  columns: string[];
  unique: boolean;
};

const EXPECTED_COLUMNS: Record<string, Record<string, ColumnExpectation>> = {
  ticket_types: {
    id: { type: 'char', length: '36', primary: true },
    code: { type: 'varchar', length: '32' },
    name: { type: 'varchar', length: '100' },
    price: { type: 'decimal', precision: 10, scale: 2 },
    total_quantity: { type: 'int', unsigned: true },
    reserved_quantity: { type: 'int', unsigned: true, default: 0 },
    sold_quantity: { type: 'int', unsigned: true, default: 0 },
    created_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
    },
    updated_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
      onUpdate: 'CURRENT_TIMESTAMP(3)',
    },
  },
  bookings: {
    id: { type: 'char', length: '36', primary: true },
    user_id: { type: 'varchar', length: '64' },
    idempotency_key: { type: 'varchar', length: '64' },
    status: {
      type: 'enum',
      enum: [
        'PENDING_PAYMENT',
        'CONFIRMED',
        'PAYMENT_FAILED',
        'EXPIRED',
        'CANCELLED',
      ],
    },
    total_amount: { type: 'decimal', precision: 10, scale: 2 },
    currency: { type: 'char', length: '3', default: 'USD' },
    expires_at: { type: 'datetime', precision: 3 },
    paid_at: { type: 'datetime', precision: 3, nullable: true },
    created_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
    },
    updated_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
      onUpdate: 'CURRENT_TIMESTAMP(3)',
    },
  },
  booking_items: {
    id: { type: 'char', length: '36', primary: true },
    booking_id: { type: 'char', length: '36' },
    ticket_type_id: { type: 'char', length: '36' },
    ticket_type_name_snapshot: { type: 'varchar', length: '100' },
    unit_price_snapshot: { type: 'decimal', precision: 10, scale: 2 },
    quantity: { type: 'int', unsigned: true },
    line_total: { type: 'decimal', precision: 10, scale: 2 },
    created_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
    },
  },
  payments: {
    id: { type: 'char', length: '36', primary: true },
    booking_id: { type: 'char', length: '36' },
    amount: { type: 'decimal', precision: 10, scale: 2 },
    currency: { type: 'char', length: '3', default: 'USD' },
    status: { type: 'enum', enum: ['PENDING', 'SUCCEEDED', 'FAILED'] },
    provider_reference: { type: 'varchar', length: '100', nullable: true },
    failure_reason: { type: 'varchar', length: '255', nullable: true },
    attempted_at: { type: 'datetime', precision: 3 },
    completed_at: { type: 'datetime', precision: 3, nullable: true },
    created_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
    },
    updated_at: {
      type: 'datetime',
      precision: 3,
      default: 'CURRENT_TIMESTAMP(3)',
      onUpdate: 'CURRENT_TIMESTAMP(3)',
    },
  },
};

const EXPECTED_INDEXES: Record<string, Record<string, IndexExpectation>> = {
  ticket_types: {
    uq_ticket_types_code: { columns: ['code'], unique: true },
  },
  bookings: {
    uq_bookings_user_idempotency: {
      columns: ['user_id', 'idempotency_key'],
      unique: true,
    },
    idx_bookings_user_created: {
      columns: ['user_id', 'created_at'],
      unique: false,
    },
    idx_bookings_status_expires: {
      columns: ['status', 'expires_at'],
      unique: false,
    },
    idx_bookings_status_created: {
      columns: ['status', 'created_at'],
      unique: false,
    },
  },
  booking_items: {
    uq_booking_items_booking_ticket_type: {
      columns: ['booking_id', 'ticket_type_id'],
      unique: true,
    },
    idx_booking_items_booking_id: {
      columns: ['booking_id'],
      unique: false,
    },
    idx_booking_items_ticket_type_id: {
      columns: ['ticket_type_id'],
      unique: false,
    },
  },
  payments: {
    uq_payments_booking_id: { columns: ['booking_id'], unique: true },
    uq_payments_provider_reference: {
      columns: ['provider_reference'],
      unique: true,
    },
    idx_payments_booking_status: {
      columns: ['booking_id', 'status'],
      unique: false,
    },
  },
};

const EXPECTED_CHECKS: Record<string, Record<string, string>> = {
  ticket_types: {
    chk_ticket_types_price_non_negative: 'price >= 0',
    chk_ticket_types_total_quantity_non_negative: 'total_quantity >= 0',
    chk_ticket_types_reserved_quantity_non_negative: 'reserved_quantity >= 0',
    chk_ticket_types_sold_quantity_non_negative: 'sold_quantity >= 0',
    chk_ticket_types_inventory_within_total:
      'reserved_quantity + sold_quantity <= total_quantity',
  },
  bookings: {
    chk_bookings_total_amount_non_negative: 'total_amount >= 0',
    chk_bookings_currency_usd: "currency = 'USD'",
  },
  booking_items: {
    chk_booking_items_quantity_positive: 'quantity > 0',
    chk_booking_items_unit_price_non_negative: 'unit_price_snapshot >= 0',
    chk_booking_items_line_total_consistent:
      'line_total = unit_price_snapshot * quantity',
  },
  payments: {
    chk_payments_amount_non_negative: 'amount >= 0',
    chk_payments_currency_usd: "currency = 'USD'",
  },
};

function buildDataSource(): DataSource {
  return new DataSource({
    type: 'mysql',
    database: 'ticket_booking_test',
    entities: [TicketType, Booking, BookingItem, Payment],
    namingStrategy: new DatabaseNamingStrategy(),
  });
}

async function buildMetadata(): Promise<DataSource> {
  const dataSource = buildDataSource();

  await (
    dataSource as unknown as { buildMetadatas(): Promise<void> }
  ).buildMetadatas();

  return dataSource;
}

describe('TypeORM entity metadata', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = await buildMetadata();
  });

  function metadataFor(tableName: string) {
    const metadata = dataSource.entityMetadatas.find(
      (entityMetadata) => entityMetadata.tableName === tableName,
    );

    if (!metadata) {
      throw new Error(`Missing entity metadata for table "${tableName}".`);
    }

    return metadata;
  }

  it('registers the four application tables', () => {
    expect(
      dataSource.entityMetadatas.map((metadata) => metadata.tableName).sort(),
    ).toEqual(['booking_items', 'bookings', 'payments', 'ticket_types']);
  });

  it.each(Object.entries(EXPECTED_COLUMNS))(
    'maps %s columns to the migration schema',
    (tableName, expectedColumns) => {
      const metadata = metadataFor(tableName);
      const columns = Object.fromEntries(
        metadata.columns.map((column) => [column.databaseName, column]),
      );

      expect(Object.keys(columns).sort()).toEqual(
        Object.keys(expectedColumns).sort(),
      );

      for (const [columnName, expected] of Object.entries(expectedColumns)) {
        const column = columns[columnName];

        expect(column).toBeDefined();
        expect({
          type: column.type,
          length: column.length || undefined,
          precision: column.precision,
          scale: column.scale,
          nullable: column.isNullable,
          unsigned: column.unsigned,
          primary: column.isPrimary,
          default:
            typeof column.default === 'function'
              ? column.default()
              : column.default,
          onUpdate: column.onUpdate,
          enum: column.enum,
        }).toMatchObject(expected);
      }
    },
  );

  it.each(Object.entries(EXPECTED_INDEXES))(
    'maps %s indexes and unique keys',
    (tableName, expectedIndexes) => {
      const metadata = metadataFor(tableName);
      const indexes = Object.fromEntries(
        metadata.indices.map((index) => [index.name, index]),
      );

      expect(Object.keys(indexes).sort()).toEqual(
        Object.keys(expectedIndexes).sort(),
      );

      for (const [indexName, expected] of Object.entries(expectedIndexes)) {
        const index = indexes[indexName];

        expect(index).toBeDefined();
        expect(index.isUnique).toBe(expected.unique);
        expect(index.columns.map((column) => column.databaseName)).toEqual(
          expected.columns,
        );
      }
    },
  );

  it.each(Object.entries(EXPECTED_CHECKS))(
    'maps %s check constraints',
    (tableName, expectedChecks) => {
      const metadata = metadataFor(tableName);
      const checks = Object.fromEntries(
        metadata.checks.map((check) => [check.name, check.expression]),
      );

      expect(checks).toEqual(expectedChecks);
    },
  );

  it('maps one-to-many and one-to-one relationships', () => {
    const ticketType = metadataFor('ticket_types');
    const booking = metadataFor('bookings');
    const payment = metadataFor('payments');

    const ticketTypeBookingItems = ticketType.relations.find(
      (relation) => relation.propertyName === 'bookingItems',
    );
    const bookingItems = booking.relations.find(
      (relation) => relation.propertyName === 'items',
    );
    const bookingPayment = booking.relations.find(
      (relation) => relation.propertyName === 'payment',
    );
    const paymentBooking = payment.relations.find(
      (relation) => relation.propertyName === 'booking',
    );

    expect(ticketTypeBookingItems).toMatchObject({
      relationType: 'one-to-many',
      isOwning: false,
    });
    expect(ticketTypeBookingItems?.inverseEntityMetadata.tableName).toBe(
      'booking_items',
    );

    expect(bookingItems).toMatchObject({
      relationType: 'one-to-many',
      isOwning: false,
    });
    expect(bookingItems?.inverseEntityMetadata.tableName).toBe('booking_items');

    expect(bookingPayment).toMatchObject({
      relationType: 'one-to-one',
      isOwning: false,
    });
    expect(bookingPayment?.inverseEntityMetadata.tableName).toBe('payments');

    expect(paymentBooking).toMatchObject({
      relationType: 'one-to-one',
      isOwning: true,
      isNullable: false,
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    });
    expect(paymentBooking?.inverseEntityMetadata.tableName).toBe('bookings');
  });

  it('preserves booking_items foreign keys and deletion behavior', () => {
    const bookingItems = metadataFor('booking_items');
    const bookingRelation = bookingItems.relations.find(
      (relation) => relation.propertyName === 'booking',
    );
    const ticketTypeRelation = bookingItems.relations.find(
      (relation) => relation.propertyName === 'ticketType',
    );

    expect(bookingRelation).toMatchObject({
      relationType: 'many-to-one',
      isOwning: true,
      isNullable: false,
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    });
    expect(bookingRelation?.inverseEntityMetadata.tableName).toBe('bookings');
    expect(
      bookingRelation?.joinColumns.map((column) => column.databaseName),
    ).toEqual(['booking_id']);
    expect(
      bookingRelation?.foreignKeys.map((foreignKey) => foreignKey.name),
    ).toEqual(['fk_booking_items_booking_id']);

    expect(ticketTypeRelation).toMatchObject({
      relationType: 'many-to-one',
      isOwning: true,
      isNullable: false,
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    });
    expect(ticketTypeRelation?.inverseEntityMetadata.tableName).toBe(
      'ticket_types',
    );
    expect(
      ticketTypeRelation?.joinColumns.map((column) => column.databaseName),
    ).toEqual(['ticket_type_id']);
    expect(
      ticketTypeRelation?.foreignKeys.map((foreignKey) => foreignKey.name),
    ).toEqual(['fk_booking_items_ticket_type_id']);
  });

  it('preserves the payments foreign key and deletion behavior', () => {
    const payment = metadataFor('payments');
    const bookingRelation = payment.relations.find(
      (relation) => relation.propertyName === 'booking',
    );

    expect(bookingRelation).toMatchObject({
      relationType: 'one-to-one',
      isOwning: true,
      isNullable: false,
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE',
    });
    expect(bookingRelation?.inverseEntityMetadata.tableName).toBe('bookings');
    expect(
      bookingRelation?.joinColumns.map((column) => column.databaseName),
    ).toEqual(['booking_id']);
    expect(
      bookingRelation?.foreignKeys.map((foreignKey) => foreignKey.name),
    ).toEqual(['fk_payments_booking_id']);
  });
});
