const BOOKING_STORAGE_PREFIX = 'concert-tickets:last-booking'

/**
 * Development-only reference persistence. Only the last booking ID is stored,
 * never payment data or identity details. Storage failures are treated as
 * unavailable storage: the current session keeps working, but refresh
 * recovery is not possible.
 */
function storageKey(userId: string): string {
  return `${BOOKING_STORAGE_PREFIX}:${userId}`
}

export function getStoredBookingId(userId: string): string | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const value = window.localStorage.getItem(storageKey(userId))

    return value && value.trim().length > 0 ? value : null
  } catch {
    return null
  }
}

export function storeBookingId(userId: string, bookingId: string): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(storageKey(userId), bookingId)
  } catch {
    // Storage may be disabled or full. Payment still works for this session.
  }
}

export function clearStoredBookingId(userId: string): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.removeItem(storageKey(userId))
  } catch {
    // Nothing else can be done; the stored reference will be ignored if stale.
  }
}
