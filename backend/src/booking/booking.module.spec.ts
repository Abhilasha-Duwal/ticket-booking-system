import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { Booking, BookingItem, Payment } from '../entities';
import { TicketTypeModule } from '../ticket-type/ticket-type.module';
import { BookingController } from './booking.controller';
import { BookingModule } from './booking.module';
import { BookingService } from './booking.service';

type FeatureModuleMetadata = {
  module?: unknown;
  exports?: Array<{ provide?: unknown }>;
};

function getImportedFeatureModule(moduleType: object): FeatureModuleMetadata {
  const imports = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, moduleType) ??
    []) as unknown[];

  const featureModule = imports.find(
    (imported): imported is FeatureModuleMetadata =>
      typeof imported === 'object' &&
      imported !== null &&
      (imported as FeatureModuleMetadata).module === TypeOrmModule,
  );

  if (!featureModule) {
    throw new Error('TypeOrmModule.forFeature() import was not found.');
  }

  return featureModule;
}

describe('BookingModule', () => {
  it('registers the booking aggregate repositories', () => {
    const featureModule = getImportedFeatureModule(BookingModule);
    const repositoryTokens = (featureModule.exports ?? [])
      .map((provider) => provider.provide)
      .filter((token) => token !== undefined);

    expect(repositoryTokens).toHaveLength(3);
    expect(repositoryTokens).toEqual(
      expect.arrayContaining([
        getRepositoryToken(Booking),
        getRepositoryToken(BookingItem),
        getRepositoryToken(Payment),
      ]),
    );
  });

  it('imports the ticket type module for inventory access', () => {
    const imports = (Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      BookingModule,
    ) ?? []) as unknown[];

    expect(imports).toEqual(expect.arrayContaining([TicketTypeModule]));
  });

  it('registers the booking controller and service', () => {
    const controllers = (Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      BookingModule,
    ) ?? []) as unknown[];
    const providers = (Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      BookingModule,
    ) ?? []) as unknown[];

    expect(controllers).toEqual([BookingController]);
    expect(providers).toEqual([BookingService]);
  });
});
