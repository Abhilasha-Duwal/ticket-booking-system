
import { Routes, Route } from 'react-router-dom'
import Navbar from './components/Navbar'
import Home from './pages/Home'
import Tickets from './pages/Tickets'
import Bookings from './pages/Bookings'
import './App.css'

function App() {
  return (
    <div className="app">
      <Navbar />

      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/tickets" element={<Tickets />} />
        <Route path="/bookings" element={<Bookings />} />
      </Routes>

      <footer>
        <p>© 2026 ConcertTickets. All rights reserved.</p>
      </footer>
    </div>
  )
}

export default App
