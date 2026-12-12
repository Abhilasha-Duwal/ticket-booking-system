export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'PAYMENT_FAILED'
  | 'EXPIRED'
  | 'CANCELLED'

/**
 * The create request intentionally contains no prices. The backend loads and
 * snapshots prices from the ticket type records.
 */
export interface CreateBookingItem {
  ticketTypeId: string
  quantity: number
}

export interface BookingItemResponse {
  ticketTypeId: string
  ticketTypeName: string
  unitPrice: string
  quantity: number
  lineTotal: string
}

export interface BookingResponse {
  id: string
  userId: string
  status: BookingStatus
  totalAmount: string
  currency: string
  expiresAt: string
  createdAt: string
  items: BookingItemResponse[]
}
