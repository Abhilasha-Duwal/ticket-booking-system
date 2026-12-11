import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { TicketType } from '../entities';
import { TicketTypeModule } from './ticket-type.module';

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

describe('TicketTypeModule', () => {
  it('registers the ticket type repository', () => {
    const featureModule = getImportedFeatureModule(TicketTypeModule);
    const repositoryTokens = (featureModule.exports ?? [])
      .map((provider) => provider.provide)
      .filter((token) => token !== undefined);

    expect(repositoryTokens).toEqual([getRepositoryToken(TicketType)]);
  });
});
