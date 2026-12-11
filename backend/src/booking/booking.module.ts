import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking, BookingItem, Payment } from '../entities';
import { TicketTypeModule } from '../ticket-type/ticket-type.module';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Booking, BookingItem, Payment]),
    // Re-exports the TicketType repository used to lock and reserve inventory.
    TicketTypeModule,
  ],
  controllers: [BookingController],
  providers: [BookingService],
})
export class BookingModule {}
