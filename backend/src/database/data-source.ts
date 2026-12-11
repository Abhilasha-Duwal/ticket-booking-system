import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { DataSource } from 'typeorm';
import { DatabaseNamingStrategy } from './database-naming.strategy';
import { Booking, BookingItem, Payment, TicketType } from '../entities';

const envFilePath = path.resolve(__dirname, '../../.env');

if (existsSync(envFilePath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFilePath);
}

function readRequiredString(name: string): string {
  const value = process.env[name];

  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `Missing required environment variable "${name}" for TypeORM CLI.`,
    );
  }

  return value.trim();
}

function readPort(name: string, fallback: number): number {
  const value = process.env[name];

  if (value === undefined || value.trim().length === 0) {
    return fallback;
  }

  if (!/^\d+$/.test(value.trim())) {
    throw new Error(
      `Environment variable "${name}" must be an integer port number.`,
    );
  }

  const parsed = Number(value.trim());

  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(
      `Environment variable "${name}" must be between 1 and 65535.`,
    );
  }

  return parsed;
}

export const AppDataSource = new DataSource({
  type: 'mysql',
  host: readRequiredString('DB_HOST'),
  port: readPort('DB_PORT', 3306),
  username: readRequiredString('DB_USERNAME'),
  password: process.env.DB_PASSWORD ?? '',
  database: readRequiredString('DB_DATABASE'),
  entities: [TicketType, Booking, BookingItem, Payment],
  namingStrategy: new DatabaseNamingStrategy(),
  synchronize: false,
  connectTimeout: 10000,
  timezone: 'Z',
  migrations: [path.join(__dirname, '../migrations/*{.ts,.js}')],
});
