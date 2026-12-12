export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'PAYMENT_FAILED'
  | 'EXPIRED'
  | 'CANCELLED'

export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED'

/**
 * The payment backend is simulated: the caller chooses the outcome it wants
 * the simulation to produce. This is not a real payment intent.
 */
export type SimulatedPaymentOutcome = 'SUCCESS' | 'FAILURE'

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

export interface BookingPaymentResponse {
  status: PaymentStatus
  amount: string
  currency: string
  attemptedAt: string
  completedAt: string | null
}

/**
 * Shape returned by `GET /bookings/:id` and `POST /bookings/:id/pay`.
 * The booking creation response does not include these extra fields.
 */
export interface BookingDetailResponse extends BookingResponse {
  paidAt: string | null
  updatedAt: string
  payment: BookingPaymentResponse | null
}

export interface BookingPagination {
  page: number
  limit: number
  total: number
  totalPages: number
}

/**
 * Paginated history returned by `GET /bookings`.
 */
export interface BookingListResponse {
  data: BookingDetailResponse[]
  pagination: BookingPagination
}

/**
 * Supported `GET /bookings` query parameters. `status` is omitted when the
 * caller wants bookings in every status.
 */
export interface BookingListQuery {
  page: number
  limit: number
  status?: BookingStatus
}
