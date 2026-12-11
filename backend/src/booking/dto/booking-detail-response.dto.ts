import { BookingStatus, PaymentStatus } from '../../entities';
import { BookingItemResponseDto } from './booking-response.dto';

export class BookingPaymentResponseDto {
  readonly status: PaymentStatus;
  readonly amount: string;
  readonly currency: string;
  readonly attemptedAt: Date;
  readonly completedAt: Date | null;
}

export class BookingDetailResponseDto {
  readonly id: string;
  readonly userId: string;
  readonly status: BookingStatus;
  readonly totalAmount: string;
  readonly currency: string;
  readonly expiresAt: Date;
  readonly paidAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly items: BookingItemResponseDto[];
  readonly payment: BookingPaymentResponseDto | null;
}
