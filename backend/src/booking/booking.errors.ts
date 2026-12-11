const MYSQL_ERRNO_LOCK_WAIT_TIMEOUT = 1205;
const MYSQL_ERRNO_DEADLOCK = 1213;
const MYSQL_ERRNO_DUPLICATE_ENTRY = 1062;

const IDEMPOTENCY_UNIQUE_CONSTRAINT = 'uq_bookings_user_idempotency';

type MySqlErrorDetails = {
  errno?: number;
  code?: string;
  message?: string;
  sqlMessage?: string;
  sql?: string;
};

/**
 * Reads the MySQL driver error, unwrapping TypeORM's `QueryFailedError`, which
 * keeps the original driver error under `driverError`.
 */
function readMySqlError(error: unknown): MySqlErrorDetails | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const candidate = error as {
    errno?: unknown;
    code?: unknown;
    message?: unknown;
    sqlMessage?: unknown;
    sql?: unknown;
    driverError?: unknown;
  };

  if (
    typeof candidate.errno === 'number' ||
    typeof candidate.code === 'string'
  ) {
    return {
      errno: typeof candidate.errno === 'number' ? candidate.errno : undefined,
      code: typeof candidate.code === 'string' ? candidate.code : undefined,
      message:
        typeof candidate.message === 'string' ? candidate.message : undefined,
      sqlMessage:
        typeof candidate.sqlMessage === 'string'
          ? candidate.sqlMessage
          : undefined,
      sql: typeof candidate.sql === 'string' ? candidate.sql : undefined,
    };
  }

  return readMySqlError(candidate.driverError);
}

/**
 * Error 1213 (`ER_LOCK_DEADLOCK`) is the only failure these transactions are
 * retried on, because the transaction was rolled back and can be replayed.
 */
export function isDeadlockError(error: unknown): boolean {
  const details = readMySqlError(error);

  return (
    details?.errno === MYSQL_ERRNO_DEADLOCK ||
    details?.code === 'ER_LOCK_DEADLOCK'
  );
}

/**
 * Error 1205 (`ER_LOCK_WAIT_TIMEOUT`) is deliberately never retried here: the
 * competing transaction may still commit, so retrying only piles up waiting
 * sessions.
 */
export function isLockWaitTimeoutError(error: unknown): boolean {
  const details = readMySqlError(error);

  return (
    details?.errno === MYSQL_ERRNO_LOCK_WAIT_TIMEOUT ||
    details?.code === 'ER_LOCK_WAIT_TIMEOUT'
  );
}

export function isDuplicateEntryError(error: unknown): boolean {
  const details = readMySqlError(error);

  return (
    details?.errno === MYSQL_ERRNO_DUPLICATE_ENTRY ||
    details?.code === 'ER_DUP_ENTRY'
  );
}

/**
 * Only a duplicate-key failure on `uq_bookings_user_idempotency` may be turned
 * into an idempotent replay. Any other 1062 (for example a primary key
 * collision) is an unrelated database error and must surface as a failure.
 */
export function isIdempotencyDuplicateEntryError(error: unknown): boolean {
  if (!isDuplicateEntryError(error)) {
    return false;
  }

  const details = readMySqlError(error);

  return [details?.message, details?.sqlMessage, details?.sql].some(
    (text) => text?.includes(IDEMPOTENCY_UNIQUE_CONSTRAINT) ?? false,
  );
}
