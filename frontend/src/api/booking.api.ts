import { api } from './axios'
import type { BookingResponse, CreateBookingItem } from '../types/booking'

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
