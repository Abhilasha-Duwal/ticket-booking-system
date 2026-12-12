
import { Link } from 'react-router-dom'

function Home() {
  return (
    <main>
      <section className="hero">
        <p className="eyebrow">LIVE MUSIC EXPERIENCE</p>
        <h1>Feel the Music.<br />Live the Moment.</h1>
        <p className="hero-description">
          Get your tickets and be part of an unforgettable concert experience.
        </p>
        <Link className="primary-button" to="/tickets">
          Explore Tickets
        </Link>
      </section>
    </main>
  )
}

export default Home
