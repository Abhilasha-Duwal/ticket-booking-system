import {
  MAX_DECIMAL_CENTS,
  centsToDecimal,
  decimalToCents,
} from './booking.money';

describe('booking money helpers', () => {
  it('converts decimal strings to integer cents', () => {
    expect(decimalToCents('100.00')).toBe(10000n);
    expect(decimalToCents('10.50')).toBe(1050n);
    expect(decimalToCents('0.01')).toBe(1n);
    expect(decimalToCents('0')).toBe(0n);
  });

  it('formats integer cents back into decimal strings', () => {
    expect(centsToDecimal(10000n)).toBe('100.00');
    expect(centsToDecimal(1050n)).toBe('10.50');
    expect(centsToDecimal(1n)).toBe('0.01');
    expect(centsToDecimal(0n)).toBe('0.00');
  });

  it('keeps multiplication exact where floating point would drift', () => {
    const lineTotal = decimalToCents('0.10') * 3n;

    expect(lineTotal).toBe(30n);
    expect(centsToDecimal(lineTotal)).toBe('0.30');
  });

  it('formats the largest decimal(10,2) value exactly', () => {
    expect(MAX_DECIMAL_CENTS).toBe(9_999_999_999n);
    expect(centsToDecimal(MAX_DECIMAL_CENTS)).toBe('99999999.99');
  });

  it('rejects amounts that do not fit in decimal(10,2)', () => {
    expect(() => centsToDecimal(MAX_DECIMAL_CENTS + 1n)).toThrow(RangeError);
  });

  it('rejects malformed amounts', () => {
    expect(() => decimalToCents('')).toThrow('Invalid monetary amount');
    expect(() => decimalToCents('10.001')).toThrow('Invalid monetary amount');
    expect(() => decimalToCents('abc')).toThrow('Invalid monetary amount');
  });

  it('rejects negative cents', () => {
    expect(() => centsToDecimal(-1n)).toThrow(
      'Monetary amounts cannot be negative',
    );
  });
});
