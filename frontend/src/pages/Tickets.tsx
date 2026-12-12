import { useEffect, useState } from 'react'
import { getTicketTypes } from '../api/ticket.api'
import { ApiError } from '../types/api-error'
import type { TicketType } from '../types/ticket-type'

const MAX_QUANTITY_PER_TICKET_TYPE = 10

type LoadState = 'loading' | 'success' | 'error'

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

function Tickets() {
  const [ticketTypes, setTicketTypes] = useState<TicketType[]>([])
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [errorMessage, setErrorMessage] = useState('')
  const [reloadToken, setReloadToken] = useState(0)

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

  function updateQuantity(ticketType: TicketType, change: number) {
    const max = maxQuantityFor(ticketType)

    setQuantities((current) => ({
      ...current,
      [ticketType.id]: Math.min(
        max,
        Math.max(0, (current[ticketType.id] ?? 0) + change),
      ),
    }))
  }

  const totalTickets = ticketTypes.reduce(
    (sum, ticketType) => sum + (quantities[ticketType.id] ?? 0),
    0,
  )

  const totalCents = ticketTypes.reduce(
    (sum, ticketType) =>
      sum + parsePriceToCents(ticketType.price) * (quantities[ticketType.id] ?? 0),
    0,
  )

  const hasTickets = loadState === 'success' && ticketTypes.length > 0

  return (
    <main>
      <section className="ticket-section">
        <div className="section-heading">
          <p className="eyebrow">CHOOSE YOUR EXPERIENCE</p>
          <h2>Available Tickets</h2>
          <p>Select your ticket type and quantity.</p>
        </div>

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
                      disabled={quantity === 0}
                      aria-label={`Decrease ${ticketType.name} quantity`}
                    >
                      −
                    </button>

                    <span>{quantity}</span>

                    <button
                      type="button"
                      onClick={() => updateQuantity(ticketType, 1)}
                      disabled={quantity >= maxQuantity}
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
      </section>

      {hasTickets && (
        <section className="booking-summary">
          <div>
            <h2>Booking Summary</h2>
            <p>{totalTickets} ticket(s) selected</p>
          </div>

          <div className="summary-total">
            <span>Total Amount</span>
            <strong>{formatCents(totalCents)}</strong>
          </div>

          <button
            type="button"
            className="primary-button"
            disabled={totalTickets === 0}
          >
            Continue to Booking
          </button>
        </section>
      )}
    </main>
  )
}

export default Tickets
