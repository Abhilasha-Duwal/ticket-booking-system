describe('TypeORM CLI data source', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('builds a MySQL data source from environment variables', async () => {
    process.env.DB_HOST = 'localhost';
    process.env.DB_PORT = '3306';
    process.env.DB_USERNAME = 'ticket_app';
    process.env.DB_PASSWORD = 'secret';
    process.env.DB_DATABASE = 'ticket_booking';

    const { AppDataSource } = await import('./data-source');

    expect(AppDataSource.options).toMatchObject({
      type: 'mysql',
      host: 'localhost',
      port: 3306,
      username: 'ticket_app',
      password: 'secret',
      database: 'ticket_booking',
      synchronize: false,
      connectTimeout: 10000,
      timezone: 'Z',
    });
    expect(
      (AppDataSource.options.entities as Array<{ name: string }>).map(
        (entity) => entity.name,
      ),
    ).toEqual(['TicketType', 'Booking', 'BookingItem', 'Payment']);
    expect(AppDataSource.options.namingStrategy?.constructor.name).toBe(
      'DatabaseNamingStrategy',
    );
    expect(AppDataSource.options.migrations).toEqual([
      expect.stringContaining('migrations/*{.ts,.js}'),
    ]);
  });

  it('rejects an invalid DB_PORT', async () => {
    process.env.DB_HOST = 'localhost';
    process.env.DB_PORT = 'not-a-port';
    process.env.DB_USERNAME = 'ticket_app';
    process.env.DB_PASSWORD = 'secret';
    process.env.DB_DATABASE = 'ticket_booking';

    await expect(import('./data-source')).rejects.toThrow(
      'Environment variable "DB_PORT" must be an integer port number.',
    );
  });
});
