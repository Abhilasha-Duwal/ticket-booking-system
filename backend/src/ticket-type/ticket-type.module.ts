import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TicketType } from '../entities';

@Module({
  imports: [TypeOrmModule.forFeature([TicketType])],
})
export class TicketTypeModule {}
