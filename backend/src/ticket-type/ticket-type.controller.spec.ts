import { Test, TestingModule } from '@nestjs/testing';
import { TicketTypeResponseDto } from './dto/ticket-type-response.dto';
import { TicketTypeController } from './ticket-type.controller';
import { TicketTypeService } from './ticket-type.service';

describe('TicketTypeController', () => {
  let controller: TicketTypeController;
  const ticketTypeService = {
    findAll: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TicketTypeController],
      providers: [
        {
          provide: TicketTypeService,
          useValue: ticketTypeService,
        },
      ],
    }).compile();

    controller = module.get<TicketTypeController>(TicketTypeController);
  });

  it('returns ticket types from the service', async () => {
    const response: TicketTypeResponseDto[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        code: 'VIP',
        name: 'VIP',
        price: '100.00',
        totalQuantity: 100,
        availableQuantity: 100,
      },
    ];
    ticketTypeService.findAll.mockResolvedValue(response);

    await expect(controller.findAll()).resolves.toBe(response);
    expect(ticketTypeService.findAll).toHaveBeenCalledTimes(1);
  });
});
