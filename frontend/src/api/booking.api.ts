import { api } from './axios'
import type {
  BookingDetailResponse,
  BookingResponse,
  CreateBookingItem,
  SimulatedPaymentOutcome,
} from '../types/booking'

export interface CreateBookingResult {
  booking: BookingResponse
  replayed: boolean
}

export async function createBooking(
  items: CreateBookingItem[],
  userId: string,
  idempotencyKey: string,
): Promise<CreateBookingResult> {
  const { data, status } = await api.post<BookingResponse>(
    '/bookings',
    { items },
    {
      headers: {
        'x-user-id': userId,
        'Idempotency-Key': idempotencyKey,
      },
    },
  )

  return {
    booking: data,
    replayed: status === 200,
  }
}

export async function getBooking(
  bookingId: string,
  userId: string,
  signal?: AbortSignal,
): Promise<BookingDetailResponse> {
  const { data } = await api.get<BookingDetailResponse>(
    `/bookings/${encodeURIComponent(bookingId)}`,
    {
      headers: {
        'x-user-id': userId,
      },
      signal,
    },
  )

  return data
}

/**
 * Simulated settlement. The backend has no payment idempotency key, so this
 * request must only be repeated after reconciling the booking state with
 * `getBooking`.
 */
export async function payBooking(
  bookingId: string,
  outcome: SimulatedPaymentOutcome,
  userId: string,
): Promise<BookingDetailResponse> {
  const { data } = await api.post<BookingDetailResponse>(
    `/bookings/${encodeURIComponent(bookingId)}/pay`,
    { outcome },
    {
      headers: {
        'x-user-id': userId,
      },
    },
  )

  return data
}
