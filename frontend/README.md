# ConcertTickets Frontend

## Project Overview

The frontend for the Concert Ticket Booking System is a React single-page application that lets a visitor browse ticket types, create a booking, run a simulated payment, and review a paginated booking history.

It is built with React, TypeScript, Vite, React Router, and Axios. During development it talks to the NestJS backend through the Vite dev-server proxy. The application is a demo: identity is mocked, payments are simulated, and no real payment provider is involved.

## Features

- Home page with navigation to the ticket booking flow.
- Ticket availability loaded from the backend.
- Per-ticket-type quantity selection with:
  - Maximum 10 tickets per ticket type.
  - Maximum 20 tickets per booking.
  - Server-reported availability limits.
- Client-side validation before booking creation.
- Booking creation using an idempotency key.
- Recovery from ambiguous network failures by resending the exact same booking attempt.
- Booking restoration after a page refresh using `localStorage`.
- Simulated payment with explicit `SUCCESS` and `FAILURE` outcomes.
- Terminal booking states: `CONFIRMED`, `PAYMENT_FAILED`, `EXPIRED`, and `CANCELLED`.
- Paginated My Bookings page with status filtering.
- Loading, empty, error, and retry states.
- Request cancellation with `AbortController` and protection against stale responses.
- Responsive Burgundy & Beige interface.

## Technology Stack

Versions are as declared in `package.json`.

| Area | Technology |
| --- | --- |
| UI | React 19, React DOM 19 |
| Routing | React Router 7 |
| HTTP client | Axios 1.22 |
| Language | TypeScript ~6.0 |
| Build tool | Vite 8.4 |
| Linting | ESLint 10, typescript-eslint, eslint-plugin-react-hooks, eslint-plugin-react-refresh |
| Styling | Plain CSS (`src/App.css`, `src/index.css`) |

## Prerequisites

- Node.js and npm installed.
- The backend running locally for API-backed features.
- By default, the frontend proxy expects the backend at `http://localhost:3000`.

There are currently no frontend environment variables. The Axios base URL and Vite proxy target are configured directly in source and Vite configuration.

## Installation and Setup

From the repository root:

```bash
cd frontend
npm install
```

Start the backend separately before using ticket, booking, payment, or booking-history features. The backend is expected on port `3000` by default.

The development proxy is defined in `vite.config.ts`:

```ts
server: {
  proxy: {
    '/api': {
      target: 'http://localhost:3000',
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api/, ''),
    },
  },
}
```

If the backend runs on a different port, update the proxy target in `vite.config.ts`.

## Running the Frontend

Start the Vite development server:

```bash
cd frontend
npm run dev
```

Vite prints the local development URL, which is normally `http://localhost:5173`. API requests to `/api/...` are forwarded to the backend at `http://localhost:3000/...`, with the `/api` prefix removed.

To preview a production build locally:

```bash
cd frontend
npm run build
npm run preview
```

## Available Scripts

Commands below are verified against `frontend/package.json`.

| Command | Script | Purpose |
| --- | --- | --- |
| `npm run dev` | `vite` | Start the Vite development server. |
| `npm run build` | `tsc -b && vite build` | Type-check the project and build `dist/`. |
| `npm run lint` | `eslint .` | Run ESLint over the frontend. |
| `npm run preview` | `vite preview` | Serve an existing production build. |

There is no frontend `test` script configured.

## Project Structure

```text
frontend/
├── public/                     # Static assets such as the favicon
├── src/
│   ├── api/
│   │   ├── axios.ts            # Shared Axios instance and error normalization
│   │   ├── booking.api.ts      # Booking creation, detail, list, and payment calls
│   │   ├── current-user.ts     # Mock demo-user identity
│   │   └── ticket.api.ts       # Ticket availability call
│   ├── components/
│   │   └── Navbar.tsx          # Top navigation
│   ├── lib/
│   │   └── booking-storage.ts  # Last-booking localStorage persistence
│   ├── pages/
│   │   ├── Bookings.tsx        # Paginated booking history
│   │   ├── Home.tsx            # Landing page
│   │   └── Tickets.tsx         # Selection, booking, payment, and restoration flow
│   ├── types/
│   │   ├── api-error.ts        # ApiError and NestJS error body types
│   │   ├── booking.ts          # Booking, payment, list, and query types
│   │   └── ticket-type.ts      # Ticket type shape
│   ├── App.css                 # Application and page styles
│   ├── App.tsx                 # Routes and shared layout
│   ├── index.css               # Global and My Bookings page styles
│   └── main.tsx                # React entry point and BrowserRouter
├── eslint.config.js
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.app.json
├── tsconfig.json
├── tsconfig.node.json
├── vite.config.ts
└── README.md
```

`dist/` is generated by `npm run build` and is not source code.

## Backend API Integration

All API calls use the shared Axios instance in `src/api/axios.ts`.

- Base URL: `/api`
- Request timeout: 10 seconds
- JSON content type
- No authentication token or cookie configuration

The Vite proxy strips `/api` before forwarding to the backend. For example:

```text
Frontend request:  GET /api/bookings?page=1&limit=10
Backend receives:  GET /bookings?page=1&limit=10
```

### Endpoints used

| Method | Backend path | Used by | Notes |
| --- | --- | --- | --- |
| `GET` | `/ticket-types` | `ticket.api.ts` | Loads ticket types, prices, total quantities, and available quantities. |
| `POST` | `/bookings` | `booking.api.ts` | Creates a booking. Sends `x-user-id` and `Idempotency-Key`. |
| `GET` | `/bookings/:id` | `booking.api.ts` | Loads booking detail for restoration and payment reconciliation. |
| `POST` | `/bookings/:id/pay` | `booking.api.ts` | Runs a simulated payment with `{ "outcome": "SUCCESS" \| "FAILURE" }`. |
| `GET` | `/bookings` | `booking.api.ts` | Loads a paginated, user-scoped booking history. |

Booking and booking-history requests send the current user ID in the `x-user-id` header. Booking creation additionally sends an idempotency key.

### Error handling

Axios responses are normalized into an `ApiError` with:

- `message` for display.
- `statusCode`, or `null` when no response was received.
- `messages` for NestJS validation errors.

A request with no response (for example, a connection failure or timeout) is treated as ambiguous by the booking and payment flows.

## Booking Flow

1. `Tickets.tsx` loads ticket types with `getTicketTypes()`.
2. Available ticket types are rendered with quantity controls.
3. Quantity controls enforce:
   - 10 tickets maximum per ticket type.
   - 20 tickets maximum in total.
   - The current available quantity reported by the backend.
4. Before submission, the selection is validated again in the browser.
5. A booking attempt is created containing:
   - A `crypto.randomUUID()` idempotency key.
   - A fingerprint built from the sorted `ticketTypeId:quantity` pairs.
   - The exact item payload.
6. `createBooking()` sends `POST /bookings` with the current user ID and idempotency key.
7. On success:
   - The booking is displayed with its reference, status, total, expiry, and line items.
   - The last booking ID is stored in `localStorage`.
   - Ticket availability is refreshed.
   - A `200` response is marked as an idempotent replay and shown to the user.

### Idempotency handling

The same booking attempt, payload, and idempotency key are reused only while the selection fingerprint remains unchanged.

- A definite client rejection (4xx) discards the attempt.
- A `404` or `409` also refreshes ticket availability.
- A server error (5xx) preserves the attempt so a retry can reuse the key.
- An ambiguous network failure preserves the attempt and locks the selection until retry.

### Ambiguous network errors

When a booking request fails without a response, the frontend cannot know whether the backend created the booking. In that case:

- The selection is locked.
- A retry sends the exact same payload with the same idempotency key.
- If the backend already committed the booking, its idempotency handling returns the existing booking instead of creating a duplicate.
- The user cannot change quantities until the ambiguous state is resolved.

### Booking restoration

Only the most recent booking ID is stored, under a key namespaced by user ID:

```text
concert-tickets:last-booking:<userId>
```

On reload, the Tickets page reads that ID and calls `GET /bookings/:id`.

- If the booking is found, the pending or terminal booking view is restored.
- If the booking returns `404`, the stored ID is cleared and the user is returned to ticket selection with a notice.
- Other restoration failures show a retry action.
- Storage failures are treated as unavailable storage; the current session still works, but refresh recovery is not possible.

The stored value is only a booking ID. No payment details or identity data are stored.

## Simulated Payment Flow

Payments are simulated. No real card is charged, no payment gateway is integrated, and no payment provider is contacted.

For a booking in `PENDING_PAYMENT`:

1. The user chooses a simulated outcome:
   - `SUCCESS`: confirm the booking and mark the reserved tickets as sold.
   - `FAILURE`: release the reservation and return held tickets to availability.
2. `payBooking()` sends `POST /bookings/:id/pay` with the current user ID and `{ "outcome": "SUCCESS" | "FAILURE" }`.
3. The backend answers `200` for both simulated outcomes; the resulting booking status distinguishes success from failure.
4. The page updates the booking detail and refreshes ticket availability when the booking reaches a terminal state.

Payment outcomes include:

- `CONFIRMED`: payment succeeded.
- `PAYMENT_FAILED`: the simulated payment failed and the reservation was released.
- `EXPIRED`: the reservation expired and held tickets were released.
- `CANCELLED`: the booking was cancelled.
- A still-pending result keeps the payment panel available with a notice.

### Payment error reconciliation

There is no payment idempotency key on the payment endpoint. To avoid blind resubmission:

- A `404` clears the stored booking and returns to ticket selection.
- A `400` is shown as a payment request error.
- Timeouts, network failures, `409` conflicts, and `5xx` responses trigger a `GET /bookings/:id` reconciliation.
- If reconciliation succeeds and the booking is still `PENDING_PAYMENT`, a new payment attempt is allowed.
- If reconciliation fails, payment remains locked and the page shows **Check Payment Status** instead of retrying automatically.
- Payment controls are disabled while submitting or reconciling.

Terminal bookings can no longer be paid. Their action button starts a new booking; there is no cancellation or refund action.

## My Bookings

`Bookings.tsx` loads booking history from `GET /bookings` and is read-only.

- Fetches on initial mount.
- Shows 10 bookings per page.
- Sends optional `status` filtering with these options:
  - All
  - `PENDING_PAYMENT`
  - `CONFIRMED`
  - `PAYMENT_FAILED`
  - `EXPIRED`
  - `CANCELLED`
- Resets to page 1 whenever the status filter changes.
- Provides Previous and Next controls.
- Shows the current page, total pages, and total booking count.
- Displays each booking's:
  - Full booking reference.
  - Booking date.
  - Status badge.
  - Ticket names, quantities, unit prices, and line totals.
  - Total amount and currency.
  - Safe payment summary: status, attempted time, and completed time when present.
  - Expiry time for pending bookings.
- Handles loading, empty, filtered-empty, error, and retry states.
- Aborts superseded requests and ignores stale responses.
- Clamps an out-of-range page to the last available page.
- Contains no payment controls and no cancellation action.

The list response is expected to contain:

```ts
{
  data: BookingDetailResponse[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}
```

Only safe payment fields are rendered. Provider references and failure reasons are not part of the frontend payment type.

## UI Design

The interface uses a Burgundy & Beige theme:

- Burgundy: `#8B2942`
- Dark burgundy: `#48232F`
- Beige background: `#F8F3EF`
- Cream surfaces: `#FFFCF9`
- Warm borders: `#E8D8D1`

Design details:

- Card-based ticket, booking, and history layouts.
- Distinct status badges for pending, confirmed, failed, expired, and cancelled bookings.
- Primary burgundy buttons with disabled and hover states.
- Responsive rules for tablet and mobile widths in `App.css` and `index.css`.
- Consistent navigation between Home, Tickets, and My Bookings.

Routes:

- `/` — Home
- `/tickets` — Ticket selection, booking, payment, and restoration
- `/bookings` — Paginated booking history

## Important Notes and Limitations

- **The identity is mocked.** `CURRENT_USER_ID` is the constant `demo-user`. It is not authentication. The backend trusts the `x-user-id` header and only validates its length, so any client can send any identity. This must be replaced with a real authenticated identity before any production use.
- **Payments are simulated.** There is no real payment gateway, card processing, or provider integration. No real charge can occur.
- **The app is not production-ready.** It has no authentication, authorization, secrets handling, or production deployment configuration.
- **The frontend depends on the backend.** Ticket loading, booking creation, payment, and booking history require the NestJS backend to be running at the configured proxy target.
- **No frontend test suite is configured.** The available verification commands are linting and building.
- **Only the last booking ID is persisted.** `localStorage` keeps one booking reference per user ID, not the full history. History comes from the backend and requires network access.
- **There is no cancellation feature.** The UI can display backend `CANCELLED` or `EXPIRED` states, but it does not provide cancellation controls.
- **My Bookings is read-only.** Payment remains on `/tickets`; booking history does not offer payment or cancellation actions.
- **The mock identity scopes data.** Changing the hardcoded user ID changes which user-scoped bookings the backend returns.
- **Displayed selection totals are client-side estimates** based on fetched ticket prices. The backend remains responsible for authoritative booking amounts.
- **Modern browser APIs are required.** The booking flow uses `crypto.randomUUID()` and `localStorage`; storage unavailability degrades refresh recovery but does not block the current session.
