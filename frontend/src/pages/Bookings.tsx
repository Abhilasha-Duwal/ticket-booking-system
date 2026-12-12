import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getBookings } from '../api/booking.api'
import { CURRENT_USER_ID } from '../api/current-user'
import { ApiError } from '../types/api-error'
import type {
  BookingDetailResponse,
  BookingPagination,
  BookingStatus,
  PaymentStatus,
} from '../types/booking'

const PAGE_SIZE = 10

type LoadState = 'loading' | 'success' | 'error'
type StatusFilter = BookingStatus | 'ALL'

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PENDING_PAYMENT', label: 'Awaiting payment' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'PAYMENT_FAILED', label: 'Payment failed' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'CANCELLED', label: 'Cancelled' },
]

const EMPTY_PAGINATION: BookingPagination = {
  page: 1,
  limit: PAGE_SIZE,
  total: 0,
  totalPages: 0,
}

function formatDateTime(value: string): string {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function formatCurrency(amount: string, currency: string): string {
  const value = Number(amount)

  if (Number.isNaN(value)) {
    return `${amount} ${currency}`
  }

  try {
    const formatted = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    }).format(value)

    return formatted.includes(currency) ? formatted : `${formatted} ${currency}`
  } catch {
    return `${amount} ${currency}`
  }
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

function statusClassName(status: BookingStatus): string {
  return `booking-status booking-status-${status.toLowerCase().replace(/_/g, '-')}`
}

function Bookings() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [page, setPage] = useState(1)
  const [bookings, setBookings] = useState<BookingDetailResponse[]>([])
  const [pagination, setPagination] = useState<BookingPagination>(EMPTY_PAGINATION)
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [errorMessage, setErrorMessage] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const requestIdRef = useRef(0)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId

    getBookings(
      CURRENT_USER_ID,
      {
        page,
        limit: PAGE_SIZE,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
      },
      controller.signal,
    )
      .then((response) => {
        if (!active || requestIdRef.current !== requestId) {
          return
        }

        const lastPage = Math.max(response.pagination.totalPages, 1)

        // A filter or data change can leave the requested page out of range.
        // Move to the last available page and let the effect fetch it.
        if (page > lastPage) {
          setPage(lastPage)
          return
        }

        setBookings(response.data)
        setPagination(response.pagination)
        setLoadState('success')
      })
      .catch((error: unknown) => {
        if (!active || requestIdRef.current !== requestId) {
          return
        }

        setErrorMessage(
          error instanceof ApiError
            ? error.message
            : 'Unable to load your bookings. Please try again.',
        )
        setLoadState('error')
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [page, statusFilter, reloadToken])

  function handleFilterChange(nextFilter: StatusFilter) {
    setStatusFilter(nextFilter)
    setPage(1)
    setLoadState('loading')
    setErrorMessage('')
  }

  function handleClearFilter() {
    setStatusFilter('ALL')
    setPage(1)
    setLoadState('loading')
    setErrorMessage('')
  }

  function handlePageChange(nextPage: number) {
    setPage(Math.max(nextPage, 1))
    setLoadState('loading')
    setErrorMessage('')
  }

  function handleRetry() {
    setLoadState('loading')
    setErrorMessage('')
    setReloadToken((token) => token + 1)
  }

  const displayTotalPages = Math.max(pagination.totalPages, 1)
  const isFirstPage = page <= 1
  const isLastPage = page >= displayTotalPages

  return (
    <main className="bookings-page">
      <section className="bookings-header">
        <p className="eyebrow">YOUR TICKETS</p>
        <h1>My Bookings</h1>
        <p>View your concert ticket bookings and payment history.</p>
      </section>

      <section className="bookings-content">
        <div className="bookings-toolbar">
          <label className="bookings-filter">
            <span>Status</span>
            <select
              className="bookings-filter-select"
              value={statusFilter}
              onChange={(event) =>
                handleFilterChange(event.target.value as StatusFilter)
              }
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          {loadState === 'success' && (
            <p className="bookings-count">
              {pagination.total} {pagination.total === 1 ? 'booking' : 'bookings'}
            </p>
          )}
        </div>

        {loadState === 'loading' && (
          <div className="bookings-state" role="status" aria-live="polite">
            <p>Loading your bookings…</p>
          </div>
        )}

        {loadState === 'error' && (
          <div
            className="bookings-state bookings-state-error"
            role="alert"
            aria-live="assertive"
          >
            <h2>We couldn&apos;t load your bookings</h2>
            <p>{errorMessage}</p>
            <button
              type="button"
              className="primary-button"
              onClick={handleRetry}
            >
              Try again
            </button>
          </div>
        )}

        {loadState === 'success' && bookings.length === 0 && (
          <div className="empty-bookings">
            <div className="empty-icon">♫</div>
            {statusFilter === 'ALL' ? (
              <>
                <h2>No bookings yet</h2>
                <p>
                  You haven&apos;t booked any tickets yet. Explore available
                  tickets and reserve your spot!
                </p>
                <Link to="/tickets" className="primary-button">
                  Browse Tickets
                </Link>
              </>
            ) : (
              <>
                <h2>No matching bookings</h2>
                <p>
                  You don&apos;t have any bookings with the selected status.
                </p>
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleClearFilter}
                >
                  Show all bookings
                </button>
              </>
            )}
          </div>
        )}

        {loadState === 'success' && bookings.length > 0 && (
          <>
            <ul className="booking-history-list">
              {bookings.map((booking) => (
                <li className="booking-history-item" key={booking.id}>
                  <header className="booking-history-item-header">
                    <div>
                      <p className="booking-history-reference">
                        Ref <code>{booking.id}</code>
                      </p>
                      <p className="booking-history-date">
                        Booked {formatDateTime(booking.createdAt)}
                      </p>
                    </div>
                    <span className={statusClassName(booking.status)}>
                      {formatBookingStatus(booking.status)}
                    </span>
                  </header>

                  <ul className="booking-history-lines">
                    {booking.items.map((item) => (
                      <li key={item.ticketTypeId}>
                        <span className="booking-line-name">
                          {item.ticketTypeName}
                        </span>
                        <span className="booking-line-quantity">
                          {item.quantity} ×{' '}
                          {formatCurrency(item.unitPrice, booking.currency)}
                        </span>
                        <span className="booking-line-total">
                          {formatCurrency(item.lineTotal, booking.currency)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  <div className="booking-history-footer">
                    <div className="booking-history-total">
                      <span>Total</span>
                      <strong>
                        {formatCurrency(booking.totalAmount, booking.currency)}
                      </strong>
                    </div>

                    <div className="booking-history-payment">
                      {booking.payment ? (
                        <>
                          <p>
                            <span>Payment</span>
                            <strong>
                              {formatPaymentStatus(booking.payment.status)}
                            </strong>
                          </p>
                          <p>
                            <span>Attempted</span>
                            {formatDateTime(booking.payment.attemptedAt)}
                          </p>
                          {booking.payment.completedAt && (
                            <p>
                              <span>Completed</span>
                              {formatDateTime(booking.payment.completedAt)}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="booking-history-muted">
                          No payment attempt recorded.
                        </p>
                      )}
                      {booking.status === 'PENDING_PAYMENT' && (
                        <p>
                          <span>Expires</span>
                          {formatDateTime(booking.expiresAt)}
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <nav
              className="bookings-pagination"
              aria-label="Booking history pagination"
            >
              <button
                type="button"
                onClick={() => handlePageChange(page - 1)}
                disabled={isFirstPage}
              >
                Previous
              </button>
              <span className="pagination-status">
                Page {page} of {displayTotalPages}
              </span>
              <button
                type="button"
                onClick={() => handlePageChange(page + 1)}
                disabled={isLastPage}
              >
                Next
              </button>
            </nav>
          </>
        )}
      </section>
    </main>
  )
}

export default Bookings
