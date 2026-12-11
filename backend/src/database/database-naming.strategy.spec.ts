import { DatabaseNamingStrategy } from './database-naming.strategy';

describe('DatabaseNamingStrategy', () => {
  const strategy = new DatabaseNamingStrategy();

  it('uses the migration naming convention for relation unique keys', () => {
    expect(strategy.relationConstraintName('payments', ['booking_id'])).toBe(
      'uq_payments_booking_id',
    );
  });

  it('keeps the optional partial-index suffix', () => {
    expect(
      strategy.relationConstraintName('payments', ['booking_id'], 'deleted'),
    ).toBe('uq_payments_booking_id_deleted');
  });
});
