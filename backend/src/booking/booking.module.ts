import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking, BookingItem, Payment } from '../entities';

@Module({
  imports: [TypeOrmModule.forFeature([Booking, BookingItem, Payment])],
})
export class BookingModule {}
