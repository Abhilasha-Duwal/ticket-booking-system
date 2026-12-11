import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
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
});
