import { BookingStatus } from '../entities';
import { BookingResponseDto } from './dto/booking-response.dto';
import { SimulatedPaymentOutcome } from './dto/pay-booking.dto';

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

export type PayBookingCommand = {
  userId: string;
  bookingId: string;
  outcome: SimulatedPaymentOutcome;
};

export type FindBookingsCommand = {
  userId: string;
  page: number;
  limit: number;
  status?: BookingStatus;
};

/**
 * The settlement transaction never throws for a business outcome whose writes
 * must be committed (the request was paid, failed or expired). It returns this
 * result instead, and the HTTP exception is raised by the caller only after the
 * transaction has committed.
 */
export type PayBookingTransactionResult =
  | { outcome: 'PAID' }
  | { outcome: 'FAILED' }
  | { outcome: 'EXPIRED' }
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'INELIGIBLE'; status: BookingStatus };
