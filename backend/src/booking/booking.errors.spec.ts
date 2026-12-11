import {
  isDeadlockError,
  isDuplicateEntryError,
  isIdempotencyDuplicateEntryError,
  isLockWaitTimeoutError,
} from './booking.errors';

function queryFailedError(driverError: unknown): Error {
  return Object.assign(new Error('Query failed'), { driverError });
}

describe('booking error helpers', () => {
  it('recognizes deadlock errors, including wrapped driver errors', () => {
    expect(isDeadlockError({ errno: 1213 })).toBe(true);
    expect(isDeadlockError({ code: 'ER_LOCK_DEADLOCK' })).toBe(true);
    expect(isDeadlockError(queryFailedError({ errno: 1213 }))).toBe(true);
    expect(isDeadlockError(queryFailedError({ errno: 1205 }))).toBe(false);
  });

  it('recognizes lock wait timeouts', () => {
    expect(isLockWaitTimeoutError({ errno: 1205 })).toBe(true);
    expect(
      isLockWaitTimeoutError(
        queryFailedError({ code: 'ER_LOCK_WAIT_TIMEOUT' }),
      ),
    ).toBe(true);
    expect(isLockWaitTimeoutError({ errno: 1213 })).toBe(false);
  });

  it('recognizes duplicate entry errors', () => {
    expect(isDuplicateEntryError({ errno: 1062 })).toBe(true);
    expect(isDuplicateEntryError(queryFailedError({ errno: 1062 }))).toBe(true);
    expect(isDuplicateEntryError({ errno: 1213 })).toBe(false);
  });

  it('only classifies the booking idempotency constraint as replayable', () => {
    const mysqlMessage =
      "Duplicate entry 'user-key' for key 'bookings.uq_bookings_user_idempotency'";

    expect(
      isIdempotencyDuplicateEntryError({
        errno: 1062,
        code: 'ER_DUP_ENTRY',
        message: mysqlMessage,
      }),
    ).toBe(true);
    expect(
      isIdempotencyDuplicateEntryError(
        queryFailedError({
          errno: 1062,
          code: 'ER_DUP_ENTRY',
          sqlMessage: mysqlMessage,
        }),
      ),
    ).toBe(true);
    expect(
      isIdempotencyDuplicateEntryError({
        errno: 1062,
        code: 'ER_DUP_ENTRY',
        message: "Duplicate entry 'id' for key 'bookings.PRIMARY'",
      }),
    ).toBe(false);
    expect(
      isIdempotencyDuplicateEntryError({
        errno: 1062,
        code: 'ER_DUP_ENTRY',
        message:
          "Duplicate entry 'code' for key 'ticket_types.uq_ticket_types_code'",
      }),
    ).toBe(false);
    expect(
      isIdempotencyDuplicateEntryError({ errno: 1062, code: 'ER_DUP_ENTRY' }),
    ).toBe(false);
    expect(isIdempotencyDuplicateEntryError({ errno: 1213 })).toBe(false);
  });

  it('ignores values that are not MySQL errors', () => {
    expect(isDeadlockError(null)).toBe(false);
    expect(isDeadlockError('deadlock')).toBe(false);
    expect(isLockWaitTimeoutError(new Error('boom'))).toBe(false);
    expect(isDuplicateEntryError(undefined)).toBe(false);
    expect(isIdempotencyDuplicateEntryError(undefined)).toBe(false);
  });
});
