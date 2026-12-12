import { useEffect, useRef, useState } from 'react'
import { createBooking } from '../api/booking.api'
import { CURRENT_USER_ID } from '../api/current-user'
import { getTicketTypes } from '../api/ticket.api'
import { ApiError } from '../types/api-error'
import type { BookingResponse, CreateBookingItem } from '../types/booking'
import type { TicketType } from '../types/ticket-type'

const MAX_QUANTITY_PER_TICKET_TYPE = 10
const MAX_TOTAL_QUANTITY = 20

type LoadState = 'loading' | 'success' | 'error'
type SubmitState = 'idle' | 'submitting' | 'success' | 'error'

type BookingAttempt = {
  key: string
  fingerprint: string
  items: CreateBookingItem[]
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

  return ['The booking could not be completed. Please try again.']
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
    return 'The server could not complete the booking. No booking was created, so it is safe to retry.'
  }

  return 'Fix the issues below, then try again.'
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
  const [createdBooking, setCreatedBooking] =
    useState<BookingResponse | null>(null)
  const [wasReplay, setWasReplay] = useState(false)

  const submittingRef = useRef(false)
  const attemptRef = useRef<BookingAttempt | null>(null)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true

    return () => {
      isMountedRef.current = false
    }
  }, [])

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
      setCreatedBooking(result.booking)
      setWasReplay(result.replayed)
      setAmbiguous(false)
      setSubmitErrors([])
      setLastErrorStatus(null)
      setSubmitState('success')
      setQuantities({})
      setReloadToken((token) => token + 1)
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

  function dismissConfirmation() {
    setCreatedBooking(null)
    setWasReplay(false)
    setSubmitState('idle')
    setSubmitErrors([])
    setLastErrorStatus(null)
    setAmbiguous(false)
    attemptRef.current = null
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
  const showConfirmation =
    submitState === 'success' && createdBooking !== null

  return (
    <main>
      <section className="ticket-section">
        <div className="section-heading">
          <p className="eyebrow">
            {showConfirmation ? 'YOUR RESERVATION' : 'CHOOSE YOUR EXPERIENCE'}
          </p>
          <h2>{showConfirmation ? 'Booking Confirmation' : 'Available Tickets'}</h2>
          <p>
            {showConfirmation
              ? 'Your reservation has been created.'
              : 'Select your ticket type and quantity.'}
          </p>
        </div>

        {showConfirmation && createdBooking ? (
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
                <strong>{createdBooking.id}</strong>
              </div>
              <div>
                <span>Status</span>
                <strong>{createdBooking.status}</strong>
              </div>
              <div>
                <span>Total</span>
                <strong>
                  ${createdBooking.totalAmount} {createdBooking.currency}
                </strong>
              </div>
              <div>
                <span>Reserved until</span>
                <strong>{formatDateTime(createdBooking.expiresAt)}</strong>
              </div>
            </div>

            <ul className="booking-confirmation-items">
              {createdBooking.items.map((item) => (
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
              Payment is not implemented yet, so this booking remains pending
              payment. Keep the booking reference for the payment phase.
            </p>

            <button
              type="button"
              className="primary-button"
              onClick={dismissConfirmation}
            >
              Book More Tickets
            </button>
          </div>
        ) : (
          <>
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

      {hasTickets && !showConfirmation && (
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
