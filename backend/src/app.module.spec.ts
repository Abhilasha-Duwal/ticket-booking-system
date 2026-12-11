import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { APP_PIPE } from '@nestjs/core';
import { AppModule } from './app.module';
import { BookingModule } from './booking/booking.module';
import { TicketTypeModule } from './ticket-type/ticket-type.module';

describe('AppModule', () => {
  it('imports the booking and ticket type feature modules', () => {
    const imports = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule) ??
      []) as unknown[];

    expect(imports).toEqual(
      expect.arrayContaining([BookingModule, TicketTypeModule]),
    );
  });

  it('registers the global validation pipe through APP_PIPE', () => {
    const providers = (Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AppModule,
    ) ?? []) as Array<{ provide?: unknown; useValue?: unknown }>;
    const validationPipeProvider = providers.find(
      (provider) => provider.provide === APP_PIPE,
    );

    expect(validationPipeProvider?.useValue).toBeInstanceOf(ValidationPipe);
  });
});
