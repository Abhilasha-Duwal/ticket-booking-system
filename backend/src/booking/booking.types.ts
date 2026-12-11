import { BookingResponseDto } from './dto/booking-response.dto';

export type CreateBookingItem = {
  ticketTypeId: string;
  quantity: number;
};

export type CreateBookingCommand = {
  userId: string;
  idempotencyKey: string;
  items: CreateBookingItem[];
};

export type BookingCreationResult = {
  booking: BookingResponseDto;
  created: boolean;
};
