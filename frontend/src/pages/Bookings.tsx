
import { Link } from 'react-router-dom'

function Bookings() {
  // Booking data will be loaded from the backend later.
  const bookings: unknown[] = []

  return (
    <main className="bookings-page">
      <section className="bookings-header">
        <p className="eyebrow">YOUR TICKETS</p>
        <h1>My Bookings</h1>
        <p>View and manage your concert ticket bookings.</p>
      </section>

      <section className="bookings-content">
        {bookings.length === 0 ? (
          <div className="empty-bookings">
            <div className="empty-icon">♫</div>
            <h2>No bookings yet</h2>
            <p>
              You haven't booked any tickets yet.
              Explore available tickets and reserve your spot!
            </p>
            <Link to="/tickets" className="primary-button">
              Browse Tickets
            </Link>
          </div>
        ) : (
          <div className="booking-list">
            <h2>Booking History</h2>
          </div>
        )}
      </section>
    </main>
  )
}

export default Bookings
