import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TicketType } from '../entities';
import { TicketTypeResponseDto } from './dto/ticket-type-response.dto';

@Injectable()
export class TicketTypeService {
  constructor(
    @InjectRepository(TicketType)
    private readonly ticketTypeRepository: Repository<TicketType>,
  ) {}

  async findAll(): Promise<TicketTypeResponseDto[]> {
    const ticketTypes = await this.ticketTypeRepository.find({
      order: { code: 'ASC' },
    });

    return ticketTypes.map((ticketType) => ({
      id: ticketType.id,
      code: ticketType.code,
      name: ticketType.name,
      price: ticketType.price,
      totalQuantity: ticketType.totalQuantity,
      availableQuantity:
        ticketType.totalQuantity -
        ticketType.reservedQuantity -
        ticketType.soldQuantity,
    }));
  }
}
