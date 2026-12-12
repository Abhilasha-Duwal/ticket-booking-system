
import { useState } from 'react'

const tickets = [
  {
    id: 'vip',
    name: 'VIP',
    price: 100,
    description: 'Premium concert experience',
  },
  {
    id: 'front-row',
    name: 'Front Row',
    price: 50,
    description: 'Enjoy the show up close',
  },
  {
    id: 'general',
    name: 'General Admission',
    price: 10,
    description: 'Standard concert entry',
  },
]

function Tickets() {
  const [quantities, setQuantities] = useState<Record<string, number>>({
    vip: 0,
    'front-row': 0,
    general: 0,
  })

  const totalTickets = Object.values(quantities).reduce(
    (sum, quantity) => sum + quantity,
    0,
  )

  const totalPrice = tickets.reduce(
    (sum, ticket) => sum + ticket.price * quantities[ticket.id],
    0,
  )

  function updateQuantity(id: string, change: number) {
    setQuantities((current) => ({
      ...current,
      [id]: Math.max(0, Math.min(10, current[id] + change)),
    }))
  }

  return (
    <main>
      <section className="ticket-section">
        <div className="section-heading">
          <p className="eyebrow">CHOOSE YOUR EXPERIENCE</p>
          <h2>Available Tickets</h2>
          <p>Select your ticket type and quantity.</p>
        </div>

        <div className="ticket-grid">
          {tickets.map((ticket) => (
            <article className="ticket-card" key={ticket.id}>
              <h3>{ticket.name}</h3>
              <p className="ticket-description">
                {ticket.description}
              </p>

              <p className="ticket-price">
                ${ticket.price}
              </p>

              <div className="quantity-control">
                <button
                  onClick={() => updateQuantity(ticket.id, -1)}
                  disabled={quantities[ticket.id] === 0}
                  aria-label={`Decrease ${ticket.name} quantity`}
                >
                  −
                </button>

                <span>{quantities[ticket.id]}</span>

                <button
                  onClick={() => updateQuantity(ticket.id, 1)}
                  disabled={quantities[ticket.id] === 10}
                  aria-label={`Increase ${ticket.name} quantity`}
                >
                  +
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="booking-summary">
        <div>
          <h2>Booking Summary</h2>
          <p>{totalTickets} ticket(s) selected</p>
        </div>

        <div className="summary-total">
          <span>Total Amount</span>
          <strong>${totalPrice.toFixed(2)}</strong>
        </div>

        <button
          className="primary-button"
          disabled={totalTickets === 0}
        >
          Continue to Booking
        </button>
      </section>
    </main>
  )
}

export default Tickets
