
import { NavLink } from 'react-router-dom'

function Navbar() {
  return (
    <header className="navbar">
      <NavLink className="logo" to="/">
        Concert<span>Tickets</span>
      </NavLink>

      <nav>
        <NavLink to="/">Home</NavLink>
        <NavLink to="/tickets">Tickets</NavLink>
        <NavLink to="/bookings">My Bookings</NavLink>
      </nav>
    </header>
  )
}

export default Navbar
