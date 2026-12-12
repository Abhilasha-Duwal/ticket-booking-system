import { useEffect, useRef, useState } from 'react'
import { createBooking, getBooking, payBooking } from '../api/booking.api'
import { CURRENT_USER_ID } from '../api/current-user'
import { getTicketTypes } from '../api/ticket.api'
import {
  clearStoredBookingId,
  getStoredBookingId,
  storeBookingId,
} from '../lib/booking-storage'
import { ApiError } from '../types/api-error'
import type {
  BookingDetailResponse,
  BookingResponse,
  BookingStatus,
  CreateBookingItem,
  PaymentStatus,
  SimulatedPaymentOutcome,
} from '../types/booking'
import type { TicketType } from '../types/ticket-type'

const MAX_QUANTITY_PER_TICKET_TYPE = 10
const MAX_TOTAL_QUANTITY = 20

type LoadState = 'loading' | 'success' | 'error'
type SubmitState = 'idle' | 'submitting' | 'success' | 'error'
type RestoreState = 'idle' | 'loading' | 'error'
type PaymentState = 'idle' | 'submitting' | 'reconciling' | 'error'

type BookingAttempt = {
  key: string
  fingerprint: string
  items: CreateBookingItem[]
}

type SectionHeading = {
  eyebrow: string
  title: string
  description: string
}

/**
 * Prices arrive as decimal strings, so totals are computed in integer cents
 * instead of floating point dollars.
 */
function parsePriceToCents(price: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(price.trim())

  if (!match) {
    return 0
  }

  const whole = Number(match[1])
  const fraction = Number((match[2] ?? '').padEnd(2, '0'))

  return whole * 100 + fraction
}

function formatCents(cents: number): string {
  const whole = Math.floor(cents / 100)
  const fraction = String(cents % 100).padStart(2, '0')

  return `$${whole}.${fraction}`
}

function formatDateTime(value: string): string {
  const date = new Date(value)

  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function formatAmount(amount: string, currency: string): string {
  return `$${amount} ${currency}`
}

function formatBookingStatus(status: BookingStatus): string {
  switch (status) {
    case 'PENDING_PAYMENT':
      return 'Awaiting payment'
    case 'CONFIRMED':
      return 'Confirmed'
    case 'PAYMENT_FAILED':
      return 'Payment failed'
    case 'EXPIRED':
      return 'Expired'
    case 'CANCELLED':
      return 'Cancelled'
    default:
      return status
  }
}

function formatPaymentStatus(status: PaymentStatus): string {
  switch (status) {
    case 'PENDING':
      return 'Pending'
    case 'SUCCEEDED':
      return 'Succeeded'
    case 'FAILED':
      return 'Failed'
    default:
      return status
  }
}

function maxQuantityFor(ticketType: TicketType): number {
  return Math.max(
    0,
    Math.min(MAX_QUANTITY_PER_TICKET_TYPE, ticketType.availableQuantity),
  )
}

function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message
  }

  if (error instanceof Error) {
    return error.message
  }

  return 'Something went wrong while loading tickets.'
}

function readErrorMessages(error: unknown): string[] {
  if (error instanceof ApiError) {
    const messages = error.messages.filter(
      (message) => message.trim().length > 0,
    )

    return messages.length > 0 ? messages : [error.message]
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return [error.message]
  }

  return ['The request could not be completed. Please try again.']
}

function fingerprintItems(items: CreateBookingItem[]): string {
  return [...items]
    .sort((left, right) => left.ticketTypeId.localeCompare(right.ticketTypeId))
    .map((item) => `${item.ticketTypeId}:${item.quantity}`)
    .join('|')
}

function validateBookingItems(
  items: CreateBookingItem[],
  ticketTypes: TicketType[],
): string[] {
  if (items.length === 0) {
    return ['Select at least one ticket before booking.']
  }

  const errors: string[] = []
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0)

  if (totalQuantity > MAX_TOTAL_QUANTITY) {
    errors.push(
      `A booking may contain at most ${MAX_TOTAL_QUANTITY} tickets.`,
    )
  }

  const ticketTypesById = new Map(
    ticketTypes.map((ticketType) => [ticketType.id, ticketType]),
  )

  for (const item of items) {
    const ticketType = ticketTypesById.get(item.ticketTypeId)

    if (!ticketType) {
      errors.push(
        'A selected ticket type is no longer available. Refresh the page and try again.',
      )
      continue
    }

    if (item.quantity > MAX_QUANTITY_PER_TICKET_TYPE) {
      errors.push(
        `You can book at most ${MAX_QUANTITY_PER_TICKET_TYPE} ${ticketType.name} tickets.`,
      )
    }

    if (item.quantity > ticketType.availableQuantity) {
      errors.push(
        `Only ${ticketType.availableQuantity} ${ticketType.name} ticket(s) remain.`,
      )
    }
  }

  return errors
}

function getErrorTitle(
  ambiguous: boolean,
  statusCode: number | null,
): string {
  if (ambiguous) {
    return 'Booking status unknown'
  }

  if (statusCode === 404 || statusCode === 409) {
    return 'Ticket availability changed'
  }

  if (statusCode === 503) {
    return 'Tickets are temporarily locked'
  }

  if (statusCode === 500) {
    return 'Booking could not be completed'
  }

  return 'Please check your selection'
}

function getErrorGuidance(
  ambiguous: boolean,
  statusCode: number | null,
): string {
  if (ambiguous) {
    return 'The request may have succeeded before the connection was lost. Your selection is locked so Retry Booking resends the exact same payload with the same idempotency key.'
  }

  if (statusCode === 404 || statusCode === 409) {
    return 'We refreshed the available tickets. Review your selection and try again.'
  }

  if (statusCode === 503) {
    return 'Another request is holding the ticket inventory locks. Please retry in a moment.'
  }

  if (statusCode === 500) {
    return 'The server encountered an error while creating the booking. You can safely retry; the same booking attempt and idempotency key will be reused.'
  }

  return 'Fix the issues below, then try again.'
}

function getPaymentErrorTitle(
  ambiguous: boolean,
  statusCode: number | null,
): string {
  if (ambiguous) {
    return 'Payment status unknown'
  }

  if (statusCode === 404) {
    return 'Booking not found'
  }

  if (statusCode === 409) {
    return 'Payment could not be completed'
  }

  if (statusCode === 400) {
    return 'Payment request was rejected'
  }

  if (statusCode === 503) {
    return 'Payment is temporarily unavailable'
  }

  if (statusCode === 500) {
    return 'Payment could not be completed'
  }

  return 'Payment could not be started'
}

function getPaymentErrorGuidance(
  ambiguous: boolean,
  statusCode: number | null,
): string {
  if (ambiguous) {
    return 'The payment request may have reached the server. We will not submit another payment until the booking state is confirmed.'
  }

  if (statusCode === 409) {
    return 'This booking is no longer awaiting payment.'
  }

  if (statusCode === 400) {
    return 'The payment request was rejected. Review the simulated outcome and try again.'
  }

  if (statusCode === 503) {
    return 'The booking is temporarily busy. Please try again in a moment.'
  }

  if (statusCode === 500) {
    return 'The server could not complete the payment. Check the booking status before trying again.'
  }

  return 'Check the details below and try again.'
}

function getPaymentButtonLabel(
  paymentState: PaymentState,
  paymentOutcome: SimulatedPaymentOutcome,
): string {
  if (paymentState === 'submitting') {
    return 'Processing Simulated Payment…'
  }

  if (paymentState === 'reconciling') {
    return 'Checking Payment Status…'
  }

  if (paymentState === 'error') {
    return 'Try Payment Again'
  }

  return paymentOutcome === 'SUCCESS'
    ? 'Simulate Successful Payment'
    : 'Simulate Failed Payment'
}

function getBookingHeading(
  restoreState: RestoreState,
  bookingStatus: BookingStatus | null,
): SectionHeading {
  if (restoreState === 'loading') {
    return {
      eyebrow: 'RESTORING RESERVATION',
      title: 'Checking Your Booking',
      description:
        'Please wait while we restore the booking saved on this device.',
    }
  }

  if (restoreState === 'error') {
    return {
      eyebrow: 'YOUR RESERVATION',
      title: 'Unable to Restore Booking',
      description:
        'Your saved booking reference is still on this device. Retry when the server is available.',
    }
  }

  switch (bookingStatus) {
    case 'PENDING_PAYMENT':
      return {
        eyebrow: 'YOUR RESERVATION',
        title: 'Complete Your Payment',
        description:
          'Your tickets are reserved. Choose a simulated payment outcome to finish.',
      }
    case 'CONFIRMED':
      return {
        eyebrow: 'PAYMENT CONFIRMED',
        title: 'Your Tickets Are Confirmed',
        description:
          'The simulated payment succeeded and your tickets are confirmed.',
      }
    case 'PAYMENT_FAILED':
      return {
        eyebrow: 'PAYMENT FAILED',
        title: 'Payment Was Not Completed',
        description:
          'The simulated payment failed and your reservation was released.',
      }
    case 'EXPIRED':
      return {
        eyebrow: 'RESERVATION EXPIRED',
        title: 'This Reservation Has Expired',
        description:
          'The held tickets were released and can be booked again.',
      }
    case 'CANCELLED':
      return {
        eyebrow: 'BOOKING CANCELLED',
        title: 'This Booking Was Cancelled',
        description: 'This booking can no longer be paid.',
      }
    case null:
      return {
        eyebrow: 'CHOOSE YOUR EXPERIENCE',
        title: 'Available Tickets',
        description: 'Select your ticket type and quantity.',
      }
    default:
      return {
        eyebrow: 'BOOKING STATUS',
        title: 'Booking Update',
        description: 'This booking is no longer awaiting payment.',
      }
  }
}

function getTerminalNote(status: BookingStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'Your tickets are confirmed. They are no longer available for other customers.'
    case 'PAYMENT_FAILED':
      return 'The simulated payment failed, so the reservation was released. This booking cannot be paid again; start a new booking to try again.'
    case 'EXPIRED':
      return 'The reservation expired and its held tickets were released. This booking can no longer be paid.'
    case 'CANCELLED':
      return 'This booking was cancelled and can no longer be paid.'
    default:
      return 'This booking is no longer awaiting payment.'
  }
}

function getTerminalActionLabel(status: BookingStatus): string {
  return status === 'CONFIRMED' ? 'Book More Tickets' : 'Book Again'
}

function getTerminalTitle(status: BookingStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'Payment successful'
    case 'PAYMENT_FAILED':
      return 'Payment unsuccessful'
    case 'EXPIRED':
      return 'Reservation expired'
    case 'CANCELLED':
      return 'Booking cancelled'
    default:
      return 'Booking updated'
  }
}

function Tickets() {
  const [ticketTypes, setTicketTypes] = useState<TicketType[]>([])
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [errorMessage, setErrorMessage] = useState('')
  const [reloadToken, setReloadToken] = useState(0)

  const [submitState, setSubmitState] = useState<SubmitState>('idle')
  const [submitErrors, setSubmitErrors] = useState<string[]>([])
  const [lastErrorStatus, setLastErrorStatus] = useState<number | null>(null)
  const [ambiguous, setAmbiguous] = useState(false)
  const [wasReplay, setWasReplay] = useState(false)

  const [booking, setBooking] = useState<BookingResponse | null>(null)
  const [bookingDetail, setBookingDetail] =
    useState<BookingDetailResponse | null>(null)
  const [selectionNotice, setSelectionNotice] = useState('')

  const [restoreState, setRestoreState] = useState<RestoreState>(() =>
    getStoredBookingId(CURRENT_USER_ID) ? 'loading' : 'idle',
  )
  const [restoreMessage, setRestoreMessage] = useState('')
  const [restoreToken, setRestoreToken] = useState(0)

  const [paymentOutcome, setPaymentOutcome] =
    useState<SimulatedPaymentOutcome>('SUCCESS')
  const [paymentState, setPaymentState] = useState<PaymentState>('idle')
  const [paymentErrors, setPaymentErrors] = useState<string[]>([])
  const [paymentErrorStatus, setPaymentErrorStatus] = useState<number | null>(
    null,
  )
  const [paymentAmbiguous, setPaymentAmbiguous] = useState(false)
  const [paymentNotice, setPaymentNotice] = useState('')

  const submittingRef = useRef(false)
  const attemptRef = useRef<BookingAttempt | null>(null)
  const isMountedRef = useRef(true)
  const activeBookingIdRef = useRef<string | null>(null)
  const payingRef = useRef(false)

  useEffect(() => {
    isMountedRef.current = true

    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const savedId = getStoredBookingId(CURRENT_USER_ID)

    if (!savedId) {
      return
    }

    const controller = new AbortController()

    getBooking(savedId, CURRENT_USER_ID, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted || !isMountedRef.current) {
          return
        }

        activeBookingIdRef.current = detail.id
        setBooking(detail)
        setBookingDetail(detail)
        setWasReplay(false)
        setSelectionNotice('')
        setRestoreState('idle')
        setPaymentOutcome('SUCCESS')
        setPaymentState('idle')
        setPaymentErrors([])
        setPaymentErrorStatus(null)
        setPaymentAmbiguous(false)
        setPaymentNotice('')
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || !isMountedRef.current) {
          return
        }

        const statusCode = error instanceof ApiError ? error.statusCode : null

        if (statusCode === 404) {
          clearStoredBookingId(CURRENT_USER_ID)
          activeBookingIdRef.current = null
          setBooking(null)
          setBookingDetail(null)
          setRestoreState('idle')
          setSelectionNotice(
            'We could not find your saved booking. It may have been removed, or it belongs to another user. Please choose tickets again.',
          )
          setReloadToken((token) => token + 1)
          return
        }

        setRestoreState('error')
        setRestoreMessage(describeError(error))
      })

    return () => controller.abort()
  }, [restoreToken])

  useEffect(() => {
    const controller = new AbortController()

    getTicketTypes(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) {
          return
        }

        setTicketTypes(data)
        setQuantities((current) => {
          const next: Record<string, number> = {}

          for (const ticketType of data) {
            next[ticketType.id] = Math.min(
              current[ticketType.id] ?? 0,
              maxQuantityFor(ticketType),
            )
          }

          return next
        })
        setLoadState('success')
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return
        }

        setErrorMessage(describeError(error))
        setLoadState('error')
      })

    return () => controller.abort()
  }, [reloadToken])

  function retryLoading() {
    setErrorMessage('')
    setLoadState('loading')
    setReloadToken((token) => token + 1)
  }

  function retryRestore() {
    setRestoreState('loading')
    setRestoreMessage('')
    setRestoreToken((token) => token + 1)
  }

  function resetPaymentFeedback() {
    setPaymentOutcome('SUCCESS')
    setPaymentState('idle')
    setPaymentErrors([])
    setPaymentErrorStatus(null)
    setPaymentAmbiguous(false)
    setPaymentNotice('')
  }

  function resetBookingState() {
    activeBookingIdRef.current = null
    setBooking(null)
    setBookingDetail(null)
    setWasReplay(false)
    setSelectionNotice('')
    setSubmitState('idle')
    setSubmitErrors([])
    setLastErrorStatus(null)
    setAmbiguous(false)
    attemptRef.current = null
    resetPaymentFeedback()
  }

  function startNewBooking() {
    clearStoredBookingId(CURRENT_USER_ID)
    resetBookingState()
    setQuantities({})
    setReloadToken((token) => token + 1)
  }

  function handleBookingNotFound() {
    clearStoredBookingId(CURRENT_USER_ID)
    resetBookingState()
    setRestoreState('idle')
    setRestoreMessage('')
    setSelectionNotice(
      'We could not find that booking. It may have been removed, or it belongs to another user. Please choose tickets again.',
    )
    setQuantities({})
    setReloadToken((token) => token + 1)
  }

  function buildBookingItems(): CreateBookingItem[] {
    return ticketTypes
      .filter((ticketType) => (quantities[ticketType.id] ?? 0) > 0)
      .map((ticketType) => ({
        ticketTypeId: ticketType.id,
        quantity: quantities[ticketType.id],
      }))
  }

  function updateQuantity(ticketType: TicketType, change: number) {
    if (ambiguous || submitState === 'submitting') {
      return
    }

    setQuantities((current) => {
      const currentQuantity = current[ticketType.id] ?? 0
      const currentTotal = Object.values(current).reduce(
        (sum, quantity) => sum + quantity,
        0,
      )
      const max = maxQuantityFor(ticketType)

      if (change > 0 && currentTotal >= MAX_TOTAL_QUANTITY) {
        return current
      }

      return {
        ...current,
        [ticketType.id]: Math.min(max, Math.max(0, currentQuantity + change)),
      }
    })

    if (submitState === 'error') {
      setSubmitState('idle')
      setSubmitErrors([])
      setLastErrorStatus(null)
    }
  }

  async function hydrateBooking(bookingId: string) {
    try {
      const detail = await getBooking(bookingId, CURRENT_USER_ID)

      if (!isMountedRef.current || activeBookingIdRef.current !== bookingId) {
        return
      }

      setBooking(detail)
      setBookingDetail(detail)
    } catch {
      // The creation summary is still usable. Refresh/status checks can
      // reconcile later.
    }
  }

  async function submitBooking(itemsOverride?: CreateBookingItem[]) {
    if (submittingRef.current) {
      return
    }

    const items = itemsOverride ?? buildBookingItems()
    const validationErrors = validateBookingItems(items, ticketTypes)

    if (validationErrors.length > 0) {
      setSubmitErrors(validationErrors)
      setLastErrorStatus(null)
      setAmbiguous(false)
      setSubmitState('error')
      return
    }

    const fingerprint = fingerprintItems(items)
    const existingAttempt = attemptRef.current
    const attempt =
      existingAttempt && existingAttempt.fingerprint === fingerprint
        ? existingAttempt
        : {
            key: crypto.randomUUID(),
            fingerprint,
            items,
          }

    attemptRef.current = attempt
    submittingRef.current = true
    setSubmitState('submitting')
    setSubmitErrors([])
    setLastErrorStatus(null)

    try {
      const result = await createBooking(
        attempt.items,
        CURRENT_USER_ID,
        attempt.key,
      )

      if (!isMountedRef.current) {
        return
      }

      attemptRef.current = null
      activeBookingIdRef.current = result.booking.id
      setBooking(result.booking)
      setBookingDetail(null)
      setWasReplay(result.replayed)
      setAmbiguous(false)
      setSubmitErrors([])
      setLastErrorStatus(null)
      setSubmitState('success')
      setQuantities({})
      setReloadToken((token) => token + 1)
      setSelectionNotice('')
      resetPaymentFeedback()
      storeBookingId(CURRENT_USER_ID, result.booking.id)

      if (result.booking.status !== 'PENDING_PAYMENT') {
        void hydrateBooking(result.booking.id)
      }
    } catch (error) {
      if (!isMountedRef.current) {
        return
      }

      const statusCode = error instanceof ApiError ? error.statusCode : null

      setSubmitErrors(readErrorMessages(error))
      setLastErrorStatus(statusCode)
      setSubmitState('error')

      if (statusCode === null) {
        // The request may have committed server-side. Keep the exact attempt
        // so the retry reuses the same payload and idempotency key.
        setAmbiguous(true)
      } else if (statusCode >= 400 && statusCode < 500) {
        // A definitive rejection means no booking was created for this payload.
        attemptRef.current = null
        setAmbiguous(false)

        if (statusCode === 404 || statusCode === 409) {
          setReloadToken((token) => token + 1)
        }
      } else {
        // 5xx responses mean the server transaction rolled back. Keeping the
        // attempt lets a retry reuse the key if the payload is unchanged.
        setAmbiguous(false)
      }
    } finally {
      submittingRef.current = false
    }
  }

  function retryBooking() {
    if (ambiguous && attemptRef.current) {
      void submitBooking(attemptRef.current.items)
      return
    }

    void submitBooking()
  }

  async function reconcileBooking(bookingId: string) {
    setPaymentState('reconciling')
    setPaymentErrors([])
    setPaymentErrorStatus(null)

    try {
      const detail = await getBooking(bookingId, CURRENT_USER_ID)

      if (!isMountedRef.current || activeBookingIdRef.current !== bookingId) {
        return
      }

      setBooking(detail)
      setBookingDetail(detail)
      setPaymentAmbiguous(false)
      setPaymentState('idle')
      setPaymentNotice(
        detail.status === 'PENDING_PAYMENT'
          ? 'We checked your booking. It is still awaiting payment, so a new payment attempt is safe.'
          : '',
      )

      if (detail.status !== 'PENDING_PAYMENT') {
        setReloadToken((token) => token + 1)
      }
    } catch (error) {
      if (!isMountedRef.current) {
        return
      }

      const statusCode = error instanceof ApiError ? error.statusCode : null

      if (statusCode === 404) {
        handleBookingNotFound()
        return
      }

      setPaymentState('error')
      setPaymentAmbiguous(true)
      setPaymentErrors(readErrorMessages(error))
      setPaymentErrorStatus(statusCode)
    }
  }

  function checkPaymentStatus() {
    if (!booking || payingRef.current) {
      return
    }

    payingRef.current = true
    void reconcileBooking(booking.id).finally(() => {
      payingRef.current = false
    })
  }

  async function submitPayment() {
    const currentBooking = booking
    const currentStatus =
      bookingDetail?.status ?? currentBooking?.status ?? null

    if (
      !currentBooking ||
      currentStatus !== 'PENDING_PAYMENT' ||
      payingRef.current ||
      paymentState === 'submitting' ||
      paymentState === 'reconciling' ||
      paymentAmbiguous
    ) {
      return
    }

    payingRef.current = true
    setPaymentState('submitting')
    setPaymentErrors([])
    setPaymentErrorStatus(null)
    setPaymentNotice('')
    setPaymentAmbiguous(false)

    try {
      const detail = await payBooking(
        currentBooking.id,
        paymentOutcome,
        CURRENT_USER_ID,
      )

      if (!isMountedRef.current) {
        return
      }

      setBooking(detail)
      setBookingDetail(detail)
      setPaymentState('idle')
      setPaymentNotice(
        detail.status === 'PENDING_PAYMENT'
          ? 'The payment is still pending. You can try again.'
          : '',
      )

      if (detail.status !== 'PENDING_PAYMENT') {
        setReloadToken((token) => token + 1)
      }
    } catch (error) {
      if (!isMountedRef.current) {
        return
      }

      const statusCode = error instanceof ApiError ? error.statusCode : null

      if (statusCode === 404) {
        handleBookingNotFound()
        return
      }

      if (statusCode === 400) {
        setPaymentState('error')
        setPaymentAmbiguous(false)
        setPaymentErrors(readErrorMessages(error))
        setPaymentErrorStatus(statusCode)
        return
      }

      // Timeouts, network failures, 409 conflicts and 5xx responses all mean
      // the booking state must be checked before another payment is allowed.
      await reconcileBooking(currentBooking.id)
    } finally {
      payingRef.current = false
    }
  }

  const totalTickets = ticketTypes.reduce(
    (sum, ticketType) => sum + (quantities[ticketType.id] ?? 0),
    0,
  )

  const totalCents = ticketTypes.reduce(
    (sum, ticketType) =>
      sum +
      parsePriceToCents(ticketType.price) * (quantities[ticketType.id] ?? 0),
    0,
  )

  const remainingTickets = Math.max(0, MAX_TOTAL_QUANTITY - totalTickets)
  const hasTickets = loadState === 'success' && ticketTypes.length > 0
  const selectionLocked = ambiguous || submitState === 'submitting'
  const bookingStatus = bookingDetail?.status ?? booking?.status ?? null
  const heading = getBookingHeading(restoreState, bookingStatus)
  const showSelection = restoreState === 'idle' && booking === null
  const showPending =
    restoreState === 'idle' && booking !== null && bookingStatus === 'PENDING_PAYMENT'
  const showTerminal =
    restoreState === 'idle' &&
    booking !== null &&
    bookingStatus !== null &&
    bookingStatus !== 'PENDING_PAYMENT'
  const paymentBusy =
    paymentState === 'submitting' || paymentState === 'reconciling'
  const paymentLocked = paymentBusy || paymentAmbiguous

  return (
    <main>
      <section className="ticket-section">
        <div className="section-heading">
          <p className="eyebrow">{heading.eyebrow}</p>
          <h2>{heading.title}</h2>
          <p>{heading.description}</p>
        </div>

        {restoreState === 'loading' && (
          <div className="ticket-status" role="status">
            <p>Restoring your last booking…</p>
          </div>
        )}

        {restoreState === 'error' && (
          <div className="ticket-status" role="alert">
            <p>Unable to restore your last booking.</p>
            <p className="ticket-status-detail">{restoreMessage}</p>
            <button
              type="button"
              className="primary-button"
              onClick={retryRestore}
            >
              Try Again
            </button>
          </div>
        )}

        {showPending && booking && (
          <div className="booking-confirmation" aria-live="polite">
            <p className="eyebrow">BOOKING RESERVED</p>
            <h2>Your tickets are reserved</h2>

            {wasReplay && (
              <p className="booking-confirmation-replay">
                Your existing reservation was restored through an idempotent
                replay.
              </p>
            )}

            <div className="booking-confirmation-meta">
              <div>
                <span>Booking reference</span>
                <strong>{booking.id}</strong>
              </div>
              <div>
                <span>Status</span>
                <strong>{formatBookingStatus(bookingStatus)}</strong>
              </div>
              <div>
                <span>Total</span>
                <strong>{formatAmount(booking.totalAmount, booking.currency)}</strong>
              </div>
              <div>
                <span>Reserved until</span>
                <strong>{formatDateTime(booking.expiresAt)}</strong>
              </div>
              {bookingDetail?.payment && (
                <div>
                  <span>Payment</span>
                  <strong>
                    {formatPaymentStatus(bookingDetail.payment.status)}
                  </strong>
                </div>
              )}
            </div>

            <ul className="booking-confirmation-items">
              {booking.items.map((item) => (
                <li
                  className="booking-confirmation-item"
                  key={item.ticketTypeId}
                >
                  <span>
                    {item.ticketTypeName} × {item.quantity}
                  </span>
                  <strong>${item.lineTotal}</strong>
                </li>
              ))}
            </ul>

            <section
              className="payment-panel"
              aria-labelledby="payment-panel-heading"
            >
              <h3 id="payment-panel-heading">Simulated Payment</h3>
              <p className="payment-simulation-note">
                This is a simulation. No real card is charged and no payment
                provider is contacted.
              </p>

              <fieldset className="payment-outcome" disabled={paymentLocked}>
                <legend>Choose the simulated outcome</legend>

                <label
                  className={`payment-outcome-option${
                    paymentOutcome === 'SUCCESS' ? ' selected' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="payment-outcome"
                    value="SUCCESS"
                    checked={paymentOutcome === 'SUCCESS'}
                    onChange={() => setPaymentOutcome('SUCCESS')}
                  />
                  <span>
                    <strong>Successful payment</strong>
                    <small>
                      Confirm this booking and mark the reserved tickets as
                      sold.
                    </small>
                  </span>
                </label>

                <label
                  className={`payment-outcome-option${
                    paymentOutcome === 'FAILURE' ? ' selected' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="payment-outcome"
                    value="FAILURE"
                    checked={paymentOutcome === 'FAILURE'}
                    onChange={() => setPaymentOutcome('FAILURE')}
                  />
                  <span>
                    <strong>Failed payment</strong>
                    <small>
                      Release the reservation and return the held tickets to
                      availability.
                    </small>
                  </span>
                </label>
              </fieldset>

              {paymentNotice && (
                <p className="payment-status-note" role="status">
                  {paymentNotice}
                </p>
              )}

              {paymentState === 'error' && (
                <div className="booking-alert" role="alert">
                  <h3>
                    {getPaymentErrorTitle(
                      paymentAmbiguous,
                      paymentErrorStatus,
                    )}
                  </h3>
                  <p>
                    {getPaymentErrorGuidance(
                      paymentAmbiguous,
                      paymentErrorStatus,
                    )}
                  </p>

                  {paymentErrors.length === 1 ? (
                    <p className="booking-alert-message">
                      {paymentErrors[0]}
                    </p>
                  ) : (
                    <ul>
                      {paymentErrors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {paymentAmbiguous ? (
                <button
                  type="button"
                  className="primary-button payment-submit"
                  onClick={checkPaymentStatus}
                  disabled={paymentBusy}
                >
                  {paymentBusy
                    ? 'Checking Payment Status…'
                    : 'Check Payment Status'}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-button payment-submit"
                  onClick={() => void submitPayment()}
                  disabled={paymentBusy}
                >
                  {getPaymentButtonLabel(paymentState, paymentOutcome)}
                </button>
              )}
            </section>
          </div>
        )}

        {showTerminal && booking && bookingStatus && (
          <div className="booking-confirmation" aria-live="polite">
            <p className="eyebrow">BOOKING RESULT</p>
            <h2>{getTerminalTitle(bookingStatus)}</h2>

            {wasReplay && (
              <p className="booking-confirmation-replay">
                Your existing reservation was restored through an idempotent
                replay.
              </p>
            )}

            <p className="booking-confirmation-terminal-note">
              {getTerminalNote(bookingStatus)}
            </p>

            <div className="booking-confirmation-meta">
              <div>
                <span>Booking reference</span>
                <strong>{booking.id}</strong>
              </div>
              <div>
                <span>Status</span>
                <strong>{formatBookingStatus(bookingStatus)}</strong>
              </div>
              <div>
                <span>Total</span>
                <strong>{formatAmount(booking.totalAmount, booking.currency)}</strong>
              </div>
              {bookingDetail?.paidAt && (
                <div>
                  <span>Paid at</span>
                  <strong>{formatDateTime(bookingDetail.paidAt)}</strong>
                </div>
              )}
              {!bookingDetail?.paidAt &&
                bookingDetail?.payment?.completedAt && (
                  <div>
                    <span>Payment completed</span>
                    <strong>
                      {formatDateTime(bookingDetail.payment.completedAt)}
                    </strong>
                  </div>
                )}
              {bookingDetail?.payment && (
                <div>
                  <span>Payment</span>
                  <strong>
                    {formatPaymentStatus(bookingDetail.payment.status)}
                  </strong>
                </div>
              )}
              {!bookingDetail && bookingStatus === 'EXPIRED' && (
                <div>
                  <span>Reservation expired</span>
                  <strong>{formatDateTime(booking.expiresAt)}</strong>
                </div>
              )}
            </div>

            <ul className="booking-confirmation-items">
              {booking.items.map((item) => (
                <li
                  className="booking-confirmation-item"
                  key={item.ticketTypeId}
                >
                  <span>
                    {item.ticketTypeName} × {item.quantity}
                  </span>
                  <strong>${item.lineTotal}</strong>
                </li>
              ))}
            </ul>

            <p className="booking-confirmation-note">
              This was a simulated payment. No real card was charged and no
              payment provider was contacted.
            </p>

            <button
              type="button"
              className="primary-button"
              onClick={startNewBooking}
            >
              {getTerminalActionLabel(bookingStatus)}
            </button>
          </div>
        )}

        {showSelection && (
          <>
            {selectionNotice && (
              <div className="booking-notice" role="status">
                <p>{selectionNotice}</p>
              </div>
            )}

            {loadState === 'loading' && (
              <div className="ticket-status" role="status">
                <p>Loading available tickets…</p>
              </div>
            )}

            {loadState === 'error' && (
              <div className="ticket-status" role="alert">
                <p>Unable to load tickets.</p>
                <p className="ticket-status-detail">{errorMessage}</p>
                <button
                  type="button"
                  className="primary-button"
                  onClick={retryLoading}
                >
                  Try Again
                </button>
              </div>
            )}

            {loadState === 'success' && ticketTypes.length === 0 && (
              <div className="ticket-status">
                <p>No tickets are available right now.</p>
                <button
                  type="button"
                  className="primary-button"
                  onClick={retryLoading}
                >
                  Refresh
                </button>
              </div>
            )}

            {hasTickets && (
              <div className="ticket-grid">
                {ticketTypes.map((ticketType) => {
                  const quantity = quantities[ticketType.id] ?? 0
                  const maxQuantity = maxQuantityFor(ticketType)
                  const soldOut = ticketType.availableQuantity <= 0

                  return (
                    <article className="ticket-card" key={ticketType.id}>
                      <h3>{ticketType.name}</h3>
                      <p className="ticket-description">
                        {soldOut ? (
                          <span className="ticket-sold-out">Sold out</span>
                        ) : (
                          `${ticketType.availableQuantity} of ${ticketType.totalQuantity} available`
                        )}
                      </p>

                      <p className="ticket-price">
                        {formatCents(parsePriceToCents(ticketType.price))}
                      </p>

                      <div className="quantity-control">
                        <button
                          type="button"
                          onClick={() => updateQuantity(ticketType, -1)}
                          disabled={quantity === 0 || selectionLocked}
                          aria-label={`Decrease ${ticketType.name} quantity`}
                        >
                          −
                        </button>

                        <span>{quantity}</span>

                        <button
                          type="button"
                          onClick={() => updateQuantity(ticketType, 1)}
                          disabled={
                            quantity >= maxQuantity ||
                            totalTickets >= MAX_TOTAL_QUANTITY ||
                            selectionLocked
                          }
                          aria-label={`Increase ${ticketType.name} quantity`}
                        >
                          +
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}

            {hasTickets && submitState === 'error' && (
              <div className="booking-alert" role="alert">
                <h3>{getErrorTitle(ambiguous, lastErrorStatus)}</h3>
                <p>{getErrorGuidance(ambiguous, lastErrorStatus)}</p>

                {submitErrors.length === 1 ? (
                  <p className="booking-alert-message">{submitErrors[0]}</p>
                ) : (
                  <ul>
                    {submitErrors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                )}

                <button
                  type="button"
                  className="primary-button"
                  onClick={retryBooking}
                >
                  {ambiguous ? 'Retry Booking' : 'Try Again'}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {showSelection && hasTickets && (
        <section className="booking-summary">
          <div>
            <h2>Booking Summary</h2>
            <p>
              {totalTickets} of {MAX_TOTAL_QUANTITY} tickets selected ·{' '}
              {remainingTickets === 0
                ? 'Maximum reached'
                : `${remainingTickets} remaining`}
            </p>
          </div>

          <div className="summary-total">
            <span>Total Amount</span>
            <strong>{formatCents(totalCents)}</strong>
          </div>

          <button
            type="button"
            className="primary-button"
            disabled={
              totalTickets === 0 ||
              selectionLocked ||
              submitState === 'error'
            }
            onClick={() => void submitBooking()}
          >
            {submitState === 'submitting'
              ? 'Creating Booking…'
              : 'Continue to Booking'}
          </button>
        </section>
      )}
    </main>
  )
}

export default Tickets
