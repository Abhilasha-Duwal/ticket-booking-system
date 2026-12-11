const CENTS_PER_UNIT = 100n;

/**
 * The largest value a MySQL `decimal(10,2)` column can store (99,999,999.99).
 */
export const MAX_DECIMAL_CENTS = 9_999_999_999n;

const DECIMAL_AMOUNT_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Converts a MySQL `decimal(10,2)` string (as returned by TypeORM) into
 * integer cents. Integer cents keep every monetary calculation exact, unlike
 * floating point arithmetic.
 */
export function decimalToCents(value: string): bigint {
  const match = DECIMAL_AMOUNT_PATTERN.exec(value.trim());

  if (!match) {
    throw new Error(`Invalid monetary amount "${value}".`);
  }

  const fraction = (match[2] ?? '').padEnd(2, '0');

  return BigInt(match[1]) * CENTS_PER_UNIT + BigInt(fraction);
}

/**
 * Formats integer cents as a `decimal(10,2)` compatible string.
 */
export function centsToDecimal(cents: bigint): string {
  if (cents < 0n) {
    throw new Error(`Monetary amounts cannot be negative: ${cents}.`);
  }

  if (cents > MAX_DECIMAL_CENTS) {
    throw new RangeError(
      `Monetary amount ${cents} exceeds the decimal(10,2) maximum of ${MAX_DECIMAL_CENTS}.`,
    );
  }

  const units = cents / CENTS_PER_UNIT;
  const fraction = (cents % CENTS_PER_UNIT).toString().padStart(2, '0');

  return `${units}.${fraction}`;
}
