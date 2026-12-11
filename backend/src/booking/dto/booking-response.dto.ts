import { BookingStatus } from '../../entities';

export class BookingItemResponseDto {
  readonly ticketTypeId: string;
  readonly ticketTypeName: string;
  readonly unitPrice: string;
  readonly quantity: number;
  readonly lineTotal: string;
}

export class BookingResponseDto {
  readonly id: string;
  readonly userId: string;
  readonly status: BookingStatus;
  readonly totalAmount: string;
  readonly currency: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly items: BookingItemResponseDto[];
}
