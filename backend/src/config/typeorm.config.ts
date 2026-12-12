import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { DatabaseNamingStrategy } from '../database/database-naming.strategy';
import { Booking, BookingItem, Payment, TicketType } from '../entities';

export function createTypeOrmOptions(
  configService: ConfigService,
): TypeOrmModuleOptions {
  return {
    type: 'mysql',
    host: configService.getOrThrow<string>('DB_HOST'),
    port: configService.getOrThrow<number>('DB_PORT'),
    username: configService.getOrThrow<string>('DB_USERNAME'),
    password: configService.getOrThrow<string>('DB_PASSWORD'),
    database: configService.getOrThrow<string>('DB_DATABASE'),
    entities: [TicketType, Booking, BookingItem, Payment],
    namingStrategy: new DatabaseNamingStrategy(),
    autoLoadEntities: true,
    synchronize: false,
    connectTimeout: 10000,
    timezone: 'Z',
    extra: {
      allowPublicKeyRetrieval: true,
    },
  };
}
