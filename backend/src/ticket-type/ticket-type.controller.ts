import { Controller, Get } from '@nestjs/common';
import { TicketTypeResponseDto } from './dto/ticket-type-response.dto';
import { TicketTypeService } from './ticket-type.service';

@Controller('ticket-types')
export class TicketTypeController {
  constructor(private readonly ticketTypeService: TicketTypeService) {}

  @Get()
  findAll(): Promise<TicketTypeResponseDto[]> {
    return this.ticketTypeService.findAll();
  }
}
