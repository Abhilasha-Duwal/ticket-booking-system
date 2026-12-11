import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { Booking, BookingItem, Payment } from '../entities';
import { BookingModule } from './booking.module';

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
});
