import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TicketType } from '../entities';
import { TicketTypeService } from './ticket-type.service';

type MockRepository = Pick<Repository<TicketType>, 'find'> & {
  find: jest.Mock;
};

function buildTicketType(overrides: Partial<TicketType> = {}): TicketType {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    code: 'VIP',
    name: 'VIP',
    price: '100.00',
    totalQuantity: 100,
    reservedQuantity: 0,
    soldQuantity: 0,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    bookingItems: [],
    ...overrides,
  };
}

describe('TicketTypeService', () => {
  let service: TicketTypeService;
  let repository: MockRepository;

  beforeEach(async () => {
    repository = { find: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TicketTypeService,
        {
          provide: getRepositoryToken(TicketType),
          useValue: repository,
        },
      ],
    }).compile();

    service = module.get<TicketTypeService>(TicketTypeService);
  });

  it('maps ticket types to the availability response', async () => {
    repository.find.mockResolvedValue([buildTicketType()]);

    await expect(service.findAll()).resolves.toEqual([
      {
        id: '11111111-1111-4111-8111-111111111111',
        code: 'VIP',
        name: 'VIP',
        price: '100.00',
        totalQuantity: 100,
        availableQuantity: 100,
      },
    ]);
  });

  it('calculates availableQuantity from total, reserved, and sold quantities', async () => {
    repository.find.mockResolvedValue([
      buildTicketType({
        totalQuantity: 200,
        reservedQuantity: 30,
        soldQuantity: 45,
      }),
    ]);

    const [ticketType] = await service.findAll();

    expect(ticketType.availableQuantity).toBe(125);
  });

  it('preserves DECIMAL prices as strings', async () => {
    repository.find.mockResolvedValue([
      buildTicketType({
        price: '10.50',
        code: 'GA',
        name: 'General Admission',
      }),
    ]);

    const [ticketType] = await service.findAll();

    expect(ticketType.price).toBe('10.50');
    expect(typeof ticketType.price).toBe('string');
  });

  it('returns an empty array when no ticket types exist', async () => {
    repository.find.mockResolvedValue([]);

    await expect(service.findAll()).resolves.toEqual([]);
  });

  it('orders ticket types by code', async () => {
    repository.find.mockResolvedValue([]);

    await service.findAll();

    expect(repository.find).toHaveBeenCalledWith({
      order: { code: 'ASC' },
    });
  });
});
