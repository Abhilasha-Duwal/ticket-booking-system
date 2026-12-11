import { ConfigService } from '@nestjs/config';
import { DatabaseNamingStrategy } from '../database/database-naming.strategy';
import { Booking, BookingItem, Payment, TicketType } from '../entities';
import { createTypeOrmOptions } from './typeorm.config';

const databaseSettings: Record<string, unknown> = {
  DB_HOST: 'db.internal',
  DB_PORT: 3307,
  DB_USERNAME: 'ticket_app',
  DB_PASSWORD: 'secret',
  DB_DATABASE: 'ticket_booking',
};

function createConfigService(overrides: Record<string, unknown> = {}): {
  configService: ConfigService;
  getOrThrow: jest.Mock;
} {
  const values = { ...databaseSettings, ...overrides };
  const getOrThrow = jest.fn((key: string) => {
    if (!(key in values)) {
      throw new TypeError(`Configuration key "${key}" does not exist`);
    }

    return values[key];
  });

  return {
    configService: { getOrThrow } as unknown as ConfigService,
    getOrThrow,
  };
}

describe('createTypeOrmOptions', () => {
  it('reads the database settings from ConfigService', () => {
    const { configService, getOrThrow } = createConfigService();

    const options = createTypeOrmOptions(configService);

    expect(options).toMatchObject({
      host: 'db.internal',
      port: 3307,
      username: 'ticket_app',
      password: 'secret',
      database: 'ticket_booking',
    });
    expect(getOrThrow).toHaveBeenCalledTimes(5);
    expect(getOrThrow).toHaveBeenCalledWith('DB_HOST');
    expect(getOrThrow).toHaveBeenCalledWith('DB_PORT');
    expect(getOrThrow).toHaveBeenCalledWith('DB_USERNAME');
    expect(getOrThrow).toHaveBeenCalledWith('DB_PASSWORD');
    expect(getOrThrow).toHaveBeenCalledWith('DB_DATABASE');
  });

  it('uses the mysql driver', () => {
    const { configService } = createConfigService();

    expect(createTypeOrmOptions(configService).type).toBe('mysql');
  });

  it('always disables schema synchronization', () => {
    const { configService } = createConfigService({ synchronize: true });

    expect(createTypeOrmOptions(configService).synchronize).toBe(false);
  });

  it('enables automatic entity loading', () => {
    const { configService } = createConfigService({ autoLoadEntities: false });

    expect(createTypeOrmOptions(configService).autoLoadEntities).toBe(true);
  });

  it('registers all application entities', () => {
    const { configService } = createConfigService();

    expect(createTypeOrmOptions(configService).entities).toEqual([
      TicketType,
      Booking,
      BookingItem,
      Payment,
    ]);
  });

  it('uses the project naming strategy for relation unique keys', () => {
    const { configService } = createConfigService();

    expect(createTypeOrmOptions(configService).namingStrategy).toBeInstanceOf(
      DatabaseNamingStrategy,
    );
  });

  it('reads and writes datetimes as UTC', () => {
    const { configService } = createConfigService();

    expect(createTypeOrmOptions(configService)).toMatchObject({
      timezone: 'Z',
    });
  });

  it('sets the connect timeout to 10000 milliseconds', () => {
    const { configService } = createConfigService({ connectTimeout: 1 });

    expect(createTypeOrmOptions(configService).connectTimeout).toBe(10000);
  });
});
