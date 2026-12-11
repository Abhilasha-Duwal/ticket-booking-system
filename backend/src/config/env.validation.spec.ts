import { validateEnvironment } from './env.validation';

const validConfig = {
  PORT: '4000',
  DB_HOST: 'db.internal',
  DB_PORT: '3307',
  DB_USERNAME: 'ticket_app',
  DB_PASSWORD: 'secret',
  DB_DATABASE: 'ticket_booking',
};

describe('validateEnvironment', () => {
  it('normalizes a valid configuration', () => {
    expect(validateEnvironment(validConfig)).toEqual({
      PORT: 4000,
      DB_HOST: 'db.internal',
      DB_PORT: 3307,
      DB_USERNAME: 'ticket_app',
      DB_PASSWORD: 'secret',
      DB_DATABASE: 'ticket_booking',
    });
  });

  it('trims surrounding whitespace from required string values', () => {
    const result = validateEnvironment({
      ...validConfig,
      DB_HOST: '  db.internal  ',
      DB_USERNAME: '  ticket_app  ',
      DB_DATABASE: '  ticket_booking  ',
    });

    expect(result.DB_HOST).toBe('db.internal');
    expect(result.DB_USERNAME).toBe('ticket_app');
    expect(result.DB_DATABASE).toBe('ticket_booking');
  });

  it('applies defaults for optional values', () => {
    expect(
      validateEnvironment({
        DB_HOST: 'localhost',
        DB_USERNAME: 'ticket_app',
        DB_DATABASE: 'ticket_booking',
      }),
    ).toEqual({
      PORT: 3000,
      DB_HOST: 'localhost',
      DB_PORT: 3306,
      DB_USERNAME: 'ticket_app',
      DB_PASSWORD: '',
      DB_DATABASE: 'ticket_booking',
    });
  });

  it('accepts numeric port values', () => {
    const result = validateEnvironment({
      ...validConfig,
      PORT: 4000,
      DB_PORT: 3307,
    });

    expect(result.PORT).toBe(4000);
    expect(result.DB_PORT).toBe(3307);
  });

  it('reports every missing required variable in one error', () => {
    expect(() => validateEnvironment({})).toThrow(
      /DB_HOST must be a non-empty string[\s\S]*DB_USERNAME must be a non-empty string[\s\S]*DB_DATABASE must be a non-empty string/,
    );
  });

  it.each(['DB_HOST', 'DB_USERNAME', 'DB_DATABASE'])(
    'rejects a whitespace-only %s',
    (name) => {
      expect(() =>
        validateEnvironment({ ...validConfig, [name]: '   ' }),
      ).toThrow(`${name} must be a non-empty string`);
    },
  );

  it.each(['not-a-port', '0', '65536', '3000.5'])(
    'rejects an invalid DB_PORT of %s',
    (DB_PORT) => {
      expect(() => validateEnvironment({ ...validConfig, DB_PORT })).toThrow(
        'DB_PORT must be an integer between 1 and 65535',
      );
    },
  );

  it.each(['0', '65536'])('rejects an out-of-range PORT of %s', (PORT) => {
    expect(() => validateEnvironment({ ...validConfig, PORT })).toThrow(
      'PORT must be an integer between 1 and 65535',
    );
  });

  it('rejects a non-string DB_PASSWORD', () => {
    expect(() =>
      validateEnvironment({ ...validConfig, DB_PASSWORD: 1234 }),
    ).toThrow('DB_PASSWORD must be a string');
  });

  it('preserves leading and trailing spaces in DB_PASSWORD', () => {
    const result = validateEnvironment({
      ...validConfig,
      DB_PASSWORD: '  secret with spaces  ',
    });

    expect(result.DB_PASSWORD).toBe('  secret with spaces  ');
  });
});
