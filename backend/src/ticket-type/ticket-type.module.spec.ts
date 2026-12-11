import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { TicketType } from '../entities';
import { TicketTypeController } from './ticket-type.controller';
import { TicketTypeModule } from './ticket-type.module';
import { TicketTypeService } from './ticket-type.service';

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

  it('registers the ticket type controller and service', () => {
    const controllers = (Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      TicketTypeModule,
    ) ?? []) as unknown[];
    const providers = (Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      TicketTypeModule,
    ) ?? []) as unknown[];

    expect(controllers).toEqual([TicketTypeController]);
    expect(providers).toEqual([TicketTypeService]);
  });

  it('exports the TypeOrm feature module for other modules', () => {
    const exports = (Reflect.getMetadata(
      MODULE_METADATA.EXPORTS,
      TicketTypeModule,
    ) ?? []) as unknown[];

    expect(exports).toEqual([TypeOrmModule]);
  });
});
