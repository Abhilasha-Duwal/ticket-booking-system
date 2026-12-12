# Concert Ticket Booking System

A full-stack demo for booking tickets to a single concert. The application lets a visitor browse ticket availability, reserve tickets for a limited time, run a simulated payment, and review a paginated booking history.

The system is built with a React + TypeScript + Vite frontend, a NestJS + TypeScript + TypeORM backend, and a MySQL database. Booking creation and payment are transactional, inventory is protected with database row locks and guarded updates, and booking creation supports idempotent retries.

> **Demo status:** This project is not production-ready. Identity is mocked with a trusted `x-user-id` header, there is no authentication, and payments are simulated. No real card is charged and no payment gateway is contacted.

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Features](#2-features)
3. [Technology Stack](#3-technology-stack)
4. [System Architecture](#4-system-architecture)
5. [Project Structure](#5-project-structure)
6. [Prerequisites](#6-prerequisites)
7. [Database Setup](#7-database-setup)
8. [Backend Setup](#8-backend-setup)
9. [Frontend Setup](#9-frontend-setup)
10. [Running the Application](#10-running-the-application)
11. [API Documentation](#11-api-documentation)
12. [Booking and Inventory Management](#12-booking-and-inventory-management)
13. [Concurrency and Idempotency](#13-concurrency-and-idempotency)
14. [Reservation Expiry](#14-reservation-expiry)
15. [Simulated Payment](#15-simulated-payment)
16. [My Bookings and Pagination](#16-my-bookings-and-pagination)
17. [Testing and Verification](#17-testing-and-verification)
18. [Design Decisions and Trade-offs](#18-design-decisions-and-trade-offs)
19. [Limitations and Future Improvements](#19-limitations-and-future-improvements)

## 1. Project Overview

The Concert Ticket Booking System models a single-concert ticket sale:

- The backend exposes an HTTP API for ticket availability, booking creation, booking retrieval, booking history, and simulated payment.
- The frontend provides a React single-page application for selecting tickets, creating a booking, simulating payment, and viewing booking history.
- MySQL stores ticket inventory, bookings, booking line items, and one payment record per booking.

A booking reserves inventory immediately and starts in `PENDING_PAYMENT`. The reservation is valid for **10 minutes**. A simulated payment then either confirms the booking and converts the reservation into a sale, or fails the payment and releases the held inventory.

Ticket types are seeded as:

| Code | Name | Price | Initial inventory |
| --- | --- | --- | --- |
| `VIP` | VIP | `100.00` USD | 100 |
| `FRONT_ROW` | Front Row | `50.00` USD | 200 |
| `GA` | General Admission | `10.00` USD | 500 |

A booking may contain at most **10 tickets per ticket type** and **20 tickets in total**.

The application uses a mocked `demo-user` identity in the frontend. This is not authentication. The backend trusts the `x-user-id` header and only validates its length, so any client can send any identity.

## 2. Features

### Backend

- Ticket availability listing with total and currently available quantities.
- Booking creation with transactional inventory reservation.
- Server-side price lookup from the database; clients never send prices.
- Per-ticket-type limit of 10 and per-booking limit of 20.
- Idempotent booking creation using a user-scoped `(user_id, idempotency_key)` unique constraint.
- Pessimistic row locking and guarded inventory updates to prevent overbooking.
- Automatic retry of whole transactions on MySQL deadlocks.
- Lock wait timeouts mapped to HTTP `503`.
- Ten-minute reservation expiry, applied lazily when an expired booking is paid.
- Simulated `SUCCESS` and `FAILURE` payment outcomes with no external provider.
- Confirmation, payment failure, and expiry transitions that update booking, payment, and inventory consistently.
- Paginated, user-scoped booking history with optional status filtering.
- Read-only booking retrieval and history endpoints.
- Withholding of internal payment fields such as provider references and failure reasons.

### Frontend

- React Router pages for Home, Tickets, and My Bookings.
- Ticket cards showing price, total inventory, and available inventory.
- Quantity controls enforcing the 10-per-type, 20-per-booking, and availability limits.
- Client-side validation before submitting a booking.
- Booking creation with an idempotency key and a fingerprint of the exact selected items.
- Exact-attempt retry on ambiguous network failures.
- Booking restoration after page refresh using `localStorage`.
- Simulated payment with explicit `SUCCESS` and `FAILURE` choices.
- Payment reconciliation after timeouts, network failures, `409` conflicts, and `5xx` responses.
- Paginated booking history with status filters and Previous/Next controls.
- Loading, empty, filtered-empty, error, retry, and terminal-state views.
- Request cancellation with `AbortController` and stale-response protection.
- Responsive Burgundy & Beige interface.

## 3. Technology Stack

Versions below reflect the ranges declared in the two `package.json` files.

| Area | Technology | Used for |
| --- | --- | --- |
| Frontend UI | React 19, React DOM 19 | Single-page application |
| Frontend routing | React Router 7 | `/`, `/tickets`, `/bookings` routes |
| Frontend HTTP | Axios 1.22 | API calls, timeout, error normalization |
| Frontend language | TypeScript ~6.0 | Typed frontend source |
| Frontend build | Vite 8.4 | Development server and production build |
| Frontend lint | ESLint 10, typescript-eslint, React Hooks and Refresh plugins | Static checks |
| Frontend styling | Plain CSS (`src/App.css`, `src/index.css`) | Responsive UI |
| Backend framework | NestJS 12 | HTTP API and dependency injection |
| Backend language | TypeScript ~6.0 | Typed backend source |
| Backend ORM | TypeORM 1.1 with `@nestjs/typeorm` 12 | Entities, transactions, migrations |
| Database driver | `mysql2` 3.26 | MySQL connection |
| Backend validation | `class-validator` 0.15, `class-transformer` 0.5 | DTO validation and transformation |
| Backend tests | Jest 30, ts-jest, Supertest | Unit and end-to-end tests |
| Backend lint | oxlint with type-aware rules | Static checks |
| Database | MySQL 8.0.16+ with InnoDB | Persistent storage |

## 4. System Architecture

```text
┌──────────────────────────────────────────────┐
│ Browser                                      │
│ React + TypeScript + Vite SPA                │
│ Routes: /, /tickets, /bookings               │
└──────────────────────┬───────────────────────┘
                       │ Axios baseURL: /api
                       │ x-user-id / Idempotency-Key
                       ▼
┌──────────────────────────────────────────────┐
│ Vite development server (:5173 by default)   │
│ /api/* -> http://localhost:3000/*            │
│ The /api prefix is removed by the proxy      │
└──────────────────────┬───────────────────────┘
                       │ HTTP/JSON
                       ▼
┌──────────────────────────────────────────────┐
│ NestJS API (:3000 by default)                │
│                                              │
│ Controllers                                  │
│   TicketTypeController                       │
│   BookingController                          │
│        │                                     │
│        ▼                                     │
│ Services                                     │
│   TicketTypeService                          │
│   BookingService                             │
│     - transactions                           │
│     - row locks                              │
│     - idempotency                            │
│     - expiry                                 │
│     - simulated settlement                   │
│        │                                     │
│        ▼                                     │
│ TypeORM entities and repositories            │
└──────────────────────┬───────────────────────┘
                       │ MySQL protocol
                       ▼
┌──────────────────────────────────────────────┐
│ MySQL 8.0.16+                                 │
│ Database: ticket_booking                     │
│ Tables: ticket_types, bookings,              │
│         booking_items, payments              │
└──────────────────────────────────────────────┘
```

Important integration details:

- The backend has **no global `/api` prefix**. Its routes are `/ticket-types`, `/bookings`, `/bookings/:id`, and `/bookings/:id/pay`.
- The frontend calls `/api/...`. During development, the Vite development-server proxy rewrites `/api/bookings` to `/bookings` on the backend.
- CORS is not enabled on the backend. Local development works because the Vite development-server proxy makes requests same-origin. A preview build or deployed frontend requires a separately configured API reverse proxy or an appropriate API base URL, or the backend would need CORS configured.
- The `/api` proxy is configured under `server.proxy` and applies to the Vite development server started by `npm run dev`. It is not a production routing mechanism; preview and production deployments must provide their own API reverse proxy or configure the frontend to call a reachable API base URL.

## 5. Project Structure

```text
ticket-booking/
├── backend/
│   ├── src/
│   │   ├── booking/
│   │   │   ├── dto/
│   │   │   │   ├── create-booking.dto.ts
│   │   │   │   ├── pay-booking.dto.ts
│   │   │   │   ├── find-booking-params.dto.ts
│   │   │   │   ├── find-bookings-query.dto.ts
│   │   │   │   ├── booking-response.dto.ts
│   │   │   │   ├── booking-detail-response.dto.ts
│   │   │   │   └── booking-list-response.dto.ts
│   │   │   ├── booking.controller.ts
│   │   │   ├── booking.service.ts
│   │   │   ├── booking.errors.ts
│   │   │   ├── booking.money.ts
│   │   │   ├── booking.module.ts
│   │   │   └── booking.types.ts
│   │   ├── config/
│   │   │   ├── env.validation.ts
│   │   │   └── typeorm.config.ts
│   │   ├── database/
│   │   │   ├── data-source.ts
│   │   │   └── database-naming.strategy.ts
│   │   ├── entities/
│   │   │   ├── ticket-type.entity.ts
│   │   │   ├── booking.entity.ts
│   │   │   ├── booking-item.entity.ts
│   │   │   └── payment.entity.ts
│   │   ├── migrations/
│   │   │   ├── 1777258800000-CreateTicketBookingSchema.ts
│   │   │   └── 1777258800001-SeedTicketTypes.ts
│   │   ├── ticket-type/
│   │   │   ├── dto/
│   │   │   ├── ticket-type.controller.ts
│   │   │   ├── ticket-type.service.ts
│   │   │   └── ticket-type.module.ts
│   │   ├── app.module.ts
│   │   ├── app.controller.ts
│   │   ├── app.service.ts
│   │   └── main.ts
│   ├── test/
│   │   ├── app.e2e-spec.ts
│   │   ├── ticket-types.e2e-spec.ts
│   │   ├── bookings.e2e-spec.ts
│   │   ├── booking-retrieval.e2e-spec.ts
│   │   ├── booking-payment.e2e-spec.ts
│   │   ├── booking-list.e2e-spec.ts
│   │   └── jest-e2e.json
│   ├── .env.example
│   ├── package.json
│   └── README.md
├── frontend/
│   ├── public/
│   │   ├── concert-ticket-favicon.ico
│   │   └── concert-ticket-favicon.png
│   ├── src/
│   │   ├── api/
│   │   │   ├── axios.ts
│   │   │   ├── booking.api.ts
│   │   │   ├── current-user.ts
│   │   │   └── ticket.api.ts
│   │   ├── components/
│   │   │   └── Navbar.tsx
│   │   ├── lib/
│   │   │   └── booking-storage.ts
│   │   ├── pages/
│   │   │   ├── Home.tsx
│   │   │   ├── Tickets.tsx
│   │   │   └── Bookings.tsx
│   │   ├── types/
│   │   │   ├── api-error.ts
│   │   │   ├── booking.ts
│   │   │   └── ticket-type.ts
│   │   ├── App.tsx
│   │   ├── App.css
│   │   ├── index.css
│   │   └── main.tsx
│   ├── index.html
│   ├── vite.config.ts
│   ├── package.json
│   └── README.md
├── .gitignore
└── README.md
```

Both `backend/dist/` and `frontend/dist/` are build output and are not source code. `node_modules/` is installed locally and is gitignored.

## 6. Prerequisites

| Requirement | Details |
| --- | --- |
| Node.js | Node.js 20.19+, 22.13+, or 24.11+. These ranges satisfy the NestJS, TypeORM, and Vite engine requirements. |
| npm | npm 10 or newer recommended. |
| MySQL | MySQL 8.0.16 or newer. `CHECK` constraints are enforced from MySQL 8.0.16 onward. |
| MySQL permissions | The configured database user must be able to create and alter tables, indexes, foreign keys, and constraints. |
| Browser | A modern browser with `crypto.randomUUID()` and `localStorage` support. |

The backend listens on `PORT` (default `3000`). MySQL defaults to port `3306`.

## 7. Database Setup

All backend commands in this section run from the `backend/` directory.

### 7.1 Create the database and user

The following example uses placeholder credentials. Replace the password and keep it out of version control.

```sql
CREATE DATABASE ticket_booking
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER 'ticket_app'@'localhost'
  IDENTIFIED BY '<your-database-password>';

GRANT ALL PRIVILEGES ON ticket_booking.*
  TO 'ticket_app'@'localhost';

FLUSH PRIVILEGES;
```

### 7.2 Configure the backend environment

```bash
cd backend
cp .env.example .env
```

Edit `backend/.env` for the local database. The example file contains placeholders only:

```dotenv
PORT=3000
DB_HOST=localhost
DB_PORT=3306
DB_USERNAME=ticket_app
DB_PASSWORD=
DB_DATABASE=ticket_booking
```

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | HTTP port for the API. Defaults to `3000`. Must be an integer from `1` to `65535`. |
| `DB_HOST` | Yes | MySQL host name or IP address. Must be non-empty. |
| `DB_PORT` | No | MySQL port. Defaults to `3306`. Must be an integer from `1` to `65535`. |
| `DB_USERNAME` | Yes | MySQL user name. Must be non-empty. |
| `DB_PASSWORD` | No | MySQL password. May be empty for a local setup. Must be a string when provided. |
| `DB_DATABASE` | Yes | MySQL database name. Must be non-empty. |

The backend loads `.env` at startup and validates these values before listening. `.env` is gitignored. No real credentials are committed to this repository.

### 7.3 Run the migrations

The schema is managed by two migrations:

1. `1777258800000-CreateTicketBookingSchema.ts` creates the four tables, indexes, foreign keys, and check constraints.
2. `1777258800001-SeedTicketTypes.ts` inserts the VIP, Front Row, and General Admission ticket types.

There are **no migration npm scripts** in `backend/package.json`. Apply the migrations with the TypeORM CLI and the checked-in data source:

```bash
cd backend
npx typeorm-ts-node-commonjs migration:run -d src/database/data-source.ts
```

Useful inspection and rollback commands:

```bash
npx typeorm-ts-node-commonjs migration:show -d src/database/data-source.ts
npx typeorm-ts-node-commonjs migration:revert -d src/database/data-source.ts
```

The data source is `src/database/data-source.ts`, and its migration glob is `src/migrations/*{.ts,.js}`. `migration:revert` reverts one migration at a time. The seed migration is applied by the same `migration:run` command; there is no separate seed script.

The runtime TypeORM configuration uses `synchronize: false`. The application does **not** create or modify the schema automatically, so migrations must be applied before starting the API or running end-to-end tests.

### 7.4 Schema and seed data

| Table | Purpose |
| --- | --- |
| `ticket_types` | Ticket code, name, price, and inventory counters: `total_quantity`, `reserved_quantity`, and `sold_quantity`. |
| `bookings` | Booking owner, idempotency key, status, total amount, currency, expiry, paid timestamp, and timestamps. |
| `booking_items` | Ticket type name and unit price snapshots, quantity, and line total for each booking line. |
| `payments` | One payment record per booking with amount, currency, status, timestamps, and internal provider/failure fields. |

Key constraints include:

- `ticket_types.code` is unique.
- Inventory counters are non-negative, and `reserved_quantity + sold_quantity <= total_quantity`.
- `bookings` has a unique `(user_id, idempotency_key)` constraint.
- Booking and payment currencies are fixed to `USD`.
- `booking_items` has a unique `(booking_id, ticket_type_id)` constraint.
- `booking_items.line_total = unit_price_snapshot * quantity`.
- `payments.booking_id` is unique, so a booking has at most one payment record.
- Foreign keys use `ON DELETE RESTRICT` and `ON UPDATE CASCADE`.

The seed migration inserts these fixed IDs, which are used in the API examples below:

| Code | Name | Price | Total quantity | ID |
| --- | --- | --- | --- | --- |
| `VIP` | `VIP` | `100.00` | `100` | `11111111-1111-4111-8111-111111111111` |
| `FRONT_ROW` | `Front Row` | `50.00` | `200` | `22222222-2222-4222-8222-222222222222` |
| `GA` | `General Admission` | `10.00` | `500` | `33333333-3333-4333-8333-333333333333` |

## 8. Backend Setup

### 8.1 Install dependencies

```bash
cd backend
npm install
```

Make sure the database exists, `.env` is configured, and the migrations have been applied before starting the API.

### 8.2 Backend scripts

These commands are defined in `backend/package.json`.

| Command | Script | Purpose |
| --- | --- | --- |
| `npm run start` | `nest start` | Compile and start the API once. |
| `npm run start:dev` | `nest start --watch` | Start the API in watch mode. |
| `npm run start:debug` | `nest start --debug --watch` | Start in debug and watch mode. |
| `npm run build` | `nest build` | Compile the backend into `dist/`. |
| `npm run start:prod` | `node dist/main` | Run the compiled backend. |
| `npm run lint` | `oxlint --type-aware src/ test/` | Run type-aware linting. |
| `npm run format` | `prettier --write "src/**/*.ts" "test/**/*.ts"` | Format backend source and tests. |
| `npm run test` | Jest | Run unit tests. |
| `npm run test:watch` | Jest `--watch` | Run unit tests in watch mode. |
| `npm run test:cov` | Jest `--coverage` | Run unit tests with coverage output. |
| `npm run test:e2e` | Jest with `test/jest-e2e.json` | Run end-to-end tests. |

### 8.3 Run the API

For development:

```bash
cd backend
npm run start:dev
```

The API listens on `http://localhost:3000` by default. A scaffold route, `GET /`, returns `Hello World!`; it is not part of the booking API.

For a compiled run:

```bash
cd backend
npm run build
npm run start:prod
```

## 9. Frontend Setup

### 9.1 Install dependencies

```bash
cd frontend
npm install
```

There are no frontend environment variables. The Axios base URL and Vite proxy target are configured directly in source and Vite configuration.

### 9.2 Frontend scripts

These commands are defined in `frontend/package.json`.

| Command | Script | Purpose |
| --- | --- | --- |
| `npm run dev` | `vite` | Start the Vite development server. |
| `npm run build` | `tsc -b && vite build` | Type-check and build the production bundle into `dist/`. |
| `npm run lint` | `eslint .` | Run ESLint over the frontend. |
| `npm run preview` | `vite preview` | Serve an existing production build. |

There is currently **no frontend test script**.

### 9.3 Development proxy and API client

The Vite configuration proxies `/api` to the backend:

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

The frontend Axios instance uses:

- `baseURL: '/api'`
- a 10-second request timeout
- JSON content type
- response-error normalization into an `ApiError`

A request to `GET /api/bookings?page=1&limit=10` reaches the backend as `GET /bookings?page=1&limit=10`.

If the backend runs on a different port, update the proxy target in `frontend/vite.config.ts`.

## 10. Running the Application

### 10.1 Start both processes

Use two terminals from the repository root.

Terminal 1 — backend:

```bash
cd backend
npm run start:dev
```

Terminal 2 — frontend:

```bash
cd frontend
npm run dev
```

The frontend prints its local URL, normally `http://localhost:5173`. The backend listens on `http://localhost:3000`.

### 10.2 What to verify

1. Open `http://localhost:5173`.
2. Visit **Tickets**, select quantities, and create a booking.
3. Use the simulated payment panel to choose `SUCCESS` or `FAILURE`.
4. Visit **My Bookings** to see the paginated history.
5. Reload the Tickets page while a booking is active to verify restoration from the last stored booking ID.

The frontend requires the backend and database for ticket loading, booking creation, payment, and history. A missing schema, missing seed data, or an unreachable database will prevent those features from working.

## 11. API Documentation

### Common conventions

| Item | Detail |
| --- | --- |
| Base URL | `http://localhost:3000` with the default configuration |
| Global prefix | None. Routes are not prefixed with `/api` on the backend. |
| Content type | JSON request and response bodies |
| IDs | UUID strings |
| Money | Decimal strings such as `"210.00"` |
| Dates | ISO 8601 strings in JSON responses |
| User scope | Booking endpoints are scoped by the `x-user-id` header. |
| Header length | `x-user-id` and `Idempotency-Key` are trimmed and must contain 1 to 64 characters. |
| Validation | Unknown fields on validated DTOs are rejected because the global `ValidationPipe` uses whitelist and forbid-non-whitelisted behavior. |

Errors use the standard NestJS shape:

```json
{
  "statusCode": 400,
  "message": "Header \"x-user-id\" is required.",
  "error": "Bad Request"
}
```

Validation errors may return an array of messages in `message`.

### 11.1 `GET /ticket-types`

Returns all ticket types ordered by `code` ascending. No headers or body are required.

```http
GET /ticket-types HTTP/1.1
Host: localhost:3000
```

Example response with the seed data and no reservations or sales:

```json
[
  {
    "id": "22222222-2222-4222-8222-222222222222",
    "code": "FRONT_ROW",
    "name": "Front Row",
    "price": "50.00",
    "totalQuantity": 200,
    "availableQuantity": 200
  },
  {
    "id": "33333333-3333-4333-8333-333333333333",
    "code": "GA",
    "name": "General Admission",
    "price": "10.00",
    "totalQuantity": 500,
    "availableQuantity": 500
  },
  {
    "id": "11111111-1111-4111-8111-111111111111",
    "code": "VIP",
    "name": "VIP",
    "price": "100.00",
    "totalQuantity": 100,
    "availableQuantity": 100
  }
]
```

`availableQuantity` is calculated as `totalQuantity - reservedQuantity - soldQuantity`.

Errors:

| Status | Condition |
| --- | --- |
| `500` | Unexpected database or server failure. |

### 11.2 `POST /bookings`

Creates a booking, reserves inventory, and creates one pending payment record in the same transaction.

Request headers:

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |
| `Idempotency-Key` | Yes | Booking idempotency key scoped to the user. Trimmed; 1 to 64 characters. |
| `Content-Type` | Yes | `application/json` |

Request body:

```json
{
  "items": [
    {
      "ticketTypeId": "11111111-1111-4111-8111-111111111111",
      "quantity": 2
    },
    {
      "ticketTypeId": "33333333-3333-4333-8333-333333333333",
      "quantity": 1
    }
  ]
}
```

Booking rules:

- `items` must be a non-empty array.
- Each `ticketTypeId` must be a UUID and may appear only once.
- Each `quantity` must be an integer from `1` to `10`.
- The combined quantity must not exceed `20`.
- Prices are loaded from `ticket_types`; the client does not send prices.
- A requested ticket type must exist and have enough available quantity.

Request example:

```http
POST /bookings HTTP/1.1
Host: localhost:3000
x-user-id: demo-user
Idempotency-Key: 3f2c1e7a-2d9b-4a61-8f0e-6c1a9b7d4e21
Content-Type: application/json

{
  "items": [
    {
      "ticketTypeId": "11111111-1111-4111-8111-111111111111",
      "quantity": 2
    },
    {
      "ticketTypeId": "33333333-3333-4333-8333-333333333333",
      "quantity": 1
    }
  ]
}
```

Response — `201 Created`:

```json
{
  "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "userId": "demo-user",
  "status": "PENDING_PAYMENT",
  "totalAmount": "210.00",
  "currency": "USD",
  "expiresAt": "2026-12-12T12:10:00.000Z",
  "createdAt": "2026-12-12T12:00:00.000Z",
  "items": [
    {
      "ticketTypeId": "11111111-1111-4111-8111-111111111111",
      "ticketTypeName": "VIP",
      "unitPrice": "100.00",
      "quantity": 2,
      "lineTotal": "200.00"
    },
    {
      "ticketTypeId": "33333333-3333-4333-8333-333333333333",
      "ticketTypeName": "General Admission",
      "unitPrice": "10.00",
      "quantity": 1,
      "lineTotal": "10.00"
    }
  ]
}
```

The creation response does not include `paidAt`, `updatedAt`, or the payment object. Those are available from `GET /bookings/:id`.

**Idempotent replay:** If the same user repeats the request with the same idempotency key and the same ticket types and quantities, the API returns `200 OK` with the existing booking instead of creating another one. Reusing the key with a different payload returns `409 Conflict`.

Errors:

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized header; invalid body; empty item list; duplicate ticket type; invalid UUID; quantity outside `1`–`10`; total quantity above `20`; unknown body fields; total amount above the supported maximum. |
| `404` | A requested ticket type does not exist. |
| `409` | Insufficient availability, or the idempotency key was already used with a different payload. |
| `503` | MySQL lock wait timeout while acquiring inventory locks. |
| `500` | Internal consistency failure or unexpected database/server error. |

### 11.3 `GET /bookings`

Returns one page of the caller's booking history, newest first. The query is scoped to `x-user-id`.

Request header:

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |

Query parameters:

| Parameter | Default | Constraints | Description |
| --- | --- | --- | --- |
| `page` | `1` | Integer, minimum `1` | Page number. |
| `limit` | `10` | Integer, `1` to `50` | Bookings per page. |
| `status` | none | Valid booking status | Optional status filter. |

Valid statuses are `PENDING_PAYMENT`, `CONFIRMED`, `PAYMENT_FAILED`, `EXPIRED`, and `CANCELLED`.

Request example:

```http
GET /bookings?page=1&limit=10&status=CONFIRMED HTTP/1.1
Host: localhost:3000
x-user-id: demo-user
```

Response — `200 OK`:

```json
{
  "data": [
    {
      "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "userId": "demo-user",
      "status": "CONFIRMED",
      "totalAmount": "210.00",
      "currency": "USD",
      "expiresAt": "2026-12-12T12:10:00.000Z",
      "paidAt": "2026-12-12T12:01:00.000Z",
      "createdAt": "2026-12-12T12:00:00.000Z",
      "updatedAt": "2026-12-12T12:01:00.000Z",
      "items": [
        {
          "ticketTypeId": "11111111-1111-4111-8111-111111111111",
          "ticketTypeName": "VIP",
          "unitPrice": "100.00",
          "quantity": 2,
          "lineTotal": "200.00"
        },
        {
          "ticketTypeId": "33333333-3333-4333-8333-333333333333",
          "ticketTypeName": "General Admission",
          "unitPrice": "10.00",
          "quantity": 1,
          "lineTotal": "10.00"
        }
      ],
      "payment": {
        "status": "SUCCEEDED",
        "amount": "210.00",
        "currency": "USD",
        "attemptedAt": "2026-12-12T12:00:00.000Z",
        "completedAt": "2026-12-12T12:01:00.000Z"
      }
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 1,
    "totalPages": 1
  }
}
```

`totalPages` is calculated as `Math.ceil(total / limit)`, so it is `0` when there are no matching bookings.

The endpoint orders by `createdAt DESC, id DESC`. Booking items and payments for the page are fetched in batched queries rather than one query per booking. The path is read-only: it does not start a transaction, acquire locks, write data, or process expiry.

Errors:

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized `x-user-id`; invalid `page`, `limit`, or `status`; unknown query parameter. |
| `500` | Unexpected database or server failure. |

### 11.4 `GET /bookings/:id`

Returns one booking belonging to the caller.

Request header:

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |

Path parameter:

| Parameter | Description |
| --- | --- |
| `id` | Booking UUID. A non-UUID value returns `400`. |

Request example:

```http
GET /bookings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa HTTP/1.1
Host: localhost:3000
x-user-id: demo-user
```

Response — `200 OK`:

```json
{
  "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "userId": "demo-user",
  "status": "PENDING_PAYMENT",
  "totalAmount": "210.00",
  "currency": "USD",
  "expiresAt": "2026-12-12T12:10:00.000Z",
  "paidAt": null,
  "createdAt": "2026-12-12T12:00:00.000Z",
  "updatedAt": "2026-12-12T12:00:00.000Z",
  "items": [
    {
      "ticketTypeId": "11111111-1111-4111-8111-111111111111",
      "ticketTypeName": "VIP",
      "unitPrice": "100.00",
      "quantity": 2,
      "lineTotal": "200.00"
    },
    {
      "ticketTypeId": "33333333-3333-4333-8333-333333333333",
      "ticketTypeName": "General Admission",
      "unitPrice": "10.00",
      "quantity": 1,
      "lineTotal": "10.00"
    }
  ],
  "payment": {
    "status": "PENDING",
    "amount": "210.00",
    "currency": "USD",
    "attemptedAt": "2026-12-12T12:00:00.000Z",
    "completedAt": null
  }
}
```

Line items are ordered by ticket type ID ascending. The payment object exposes only `status`, `amount`, `currency`, `attemptedAt`, and `completedAt`. Provider references, idempotency keys, and internal failure reasons are never returned.

A booking that does not exist and a booking owned by another user both return the same `404` message, so the endpoint does not reveal whether a booking ID exists.

Errors:

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized `x-user-id`; non-UUID booking ID. |
| `404` | Booking does not exist, or it belongs to another user. |
| `500` | Unexpected database or server failure. |

### 11.5 `POST /bookings/:id/pay`

Applies a simulated payment outcome to a pending booking. No external payment provider is contacted.

Request headers:

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |
| `Content-Type` | Yes | `application/json` |

Path parameter:

| Parameter | Description |
| --- | --- |
| `id` | Booking UUID. A non-UUID value returns `400`. |

Request body:

```json
{
  "outcome": "SUCCESS"
}
```

`outcome` must be either `SUCCESS` or `FAILURE`.

Request example:

```http
POST /bookings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/pay HTTP/1.1
Host: localhost:3000
x-user-id: demo-user
Content-Type: application/json

{
  "outcome": "SUCCESS"
}
```

Both simulated outcomes return `200 OK` with the booking-detail response shape used by `GET /bookings/:id`.

For `SUCCESS`, the key response fields change to:

```json
{
  "status": "CONFIRMED",
  "paidAt": "2026-12-12T12:01:00.000Z",
  "payment": {
    "status": "SUCCEEDED",
    "amount": "210.00",
    "currency": "USD",
    "attemptedAt": "2026-12-12T12:00:00.000Z",
    "completedAt": "2026-12-12T12:01:00.000Z"
  }
}
```

For `FAILURE`, the booking becomes `PAYMENT_FAILED`, `paidAt` remains `null`, the payment becomes `FAILED`, and `completedAt` is set to the settlement time. The reserved inventory is released and sold inventory is unchanged.

There is no idempotency key for this endpoint. Repeating a payment after a terminal transition returns `409` rather than replaying the previous response, and it cannot move inventory twice.

If a pending booking has already passed `expiresAt`, the transaction releases the reservation, marks the booking `EXPIRED`, marks the payment `FAILED` with an internal `RESERVATION_EXPIRED` reason, commits, and then returns `409`. A subsequent `GET /bookings/:id` shows the `EXPIRED` transition.

Errors:

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized `x-user-id`; invalid body or outcome; non-UUID booking ID; unknown body fields. |
| `404` | Booking does not exist, or it belongs to another user. |
| `409` | The pending booking has expired, or the booking is already confirmed, failed, expired, or cancelled. |
| `503` | MySQL lock wait timeout while acquiring locks. |
| `500` | Missing pending payment or booking items, internal consistency failure, or unexpected database/server error. |

## 12. Booking and Inventory Management

### Booking rules

- A booking must contain at least one item.
- Each ticket type may appear only once per request.
- A maximum of **10 tickets per ticket type** applies.
- A maximum of **20 tickets per booking** applies across all types.
- Available quantity is `total_quantity - reserved_quantity - sold_quantity`.
- The backend validates quantities again at the service boundary; the DTO validation pipe is not the only guard.

### Transactional creation

`POST /bookings` runs in one database transaction that:

1. Locks each requested ticket type row with a pessimistic write lock.
2. Verifies availability.
3. Calculates prices from the database.
4. Inserts the booking header with status `PENDING_PAYMENT`.
5. Inserts booking items with ticket type name and unit price snapshots.
6. Reserves inventory with a guarded update.
7. Inserts one `PENDING` payment record.

If any step fails, the transaction rolls back. This prevents a booking, line items, payment, or inventory reservation from being partially committed.

### Inventory guards

Inventory is updated with SQL predicates rather than read-modify-write calculations:

- Reservation increments `reserved_quantity` only when `reserved_quantity + sold_quantity + quantity <= total_quantity`.
- Release decrements `reserved_quantity` only when `reserved_quantity >= quantity`.
- Sale decrements `reserved_quantity` and increments `sold_quantity` only when enough quantity is reserved.

Every guarded write must affect exactly one row. If it affects zero or more than one row, the transaction aborts with an internal server error and rolls back.

### Pricing and money

- Prices come from `ticket_types`, not from the request.
- The service converts decimal prices to integer cents using `bigint`, performs exact arithmetic, and converts the result back to a `decimal(10,2)` string.
- Line items store `ticket_type_name_snapshot`, `unit_price_snapshot`, quantity, and `line_total`.
- The maximum supported total is `99999999.99` USD.

### Booking lifecycle

| Status | Meaning |
| --- | --- |
| `PENDING_PAYMENT` | Inventory is reserved and the booking can be paid until `expiresAt`. |
| `CONFIRMED` | Simulated payment succeeded; reserved inventory became sold inventory. |
| `PAYMENT_FAILED` | Simulated payment failed; reserved inventory was released. |
| `EXPIRED` | The reservation passed its expiry and was released when a payment was attempted. |
| `CANCELLED` | Present in the schema and status enum, but no API operation transitions a booking into this state. |

Payment statuses are `PENDING`, `SUCCEEDED`, and `FAILED`.

## 13. Concurrency and Idempotency

### Transactions and row locking

Booking creation and payment each run inside a database transaction. Booking retrieval and history are read-only and do not start transactions or acquire locks.

Ticket type rows are locked with `SELECT ... FOR UPDATE` translated from TypeORM's `pessimistic_write` lock mode. Rows are locked one at a time in ascending ticket type ID order for both booking creation and payment, which prevents lock cycles between transactions.

The payment transaction locks the booking row first. That row is the serialization point for concurrent payers: a second payment attempt observes the first attempt's terminal status instead of paying twice. While the booking row is locked, the backend reads the database clock with `UTC_TIMESTAMP(3)` and reuses that single instant for expiry checks and timestamps.

### Idempotent booking creation

The `(user_id, idempotency_key)` unique constraint is the source of truth for booking deduplication.

1. The service looks up an existing booking for the user and key without locking it.
2. It compares the stored ticket types and quantities with the incoming request.
3. If the payload matches, it returns the existing booking with HTTP `200`.
4. If the key was used with a different payload, it returns HTTP `409`.
5. After a failed insert, it re-checks the key to close the race with a concurrent request that committed first.

Only a duplicate-key error on the booking idempotency constraint is treated as a replay. Other duplicate-key errors remain real failures.

The frontend mirrors this with a `crypto.randomUUID()` key, a fingerprint of the sorted `ticketTypeId:quantity` pairs, and a retained booking attempt. On an ambiguous network failure, the selection is locked and a retry sends the exact same payload with the same key. If the backend already committed the booking, the replay returns the existing booking instead of creating a duplicate. Definite `4xx` responses discard the attempt; `5xx` responses retain it.

### Deadlocks and lock timeouts

- MySQL deadlock errors (`1213`) roll back the transaction and are retried at most twice.
- Lock wait timeouts (`1205`) are deliberately not retried because the competing transaction may still commit. They are mapped to HTTP `503`.

## 14. Reservation Expiry

A newly created booking has:

```text
expiresAt = createdAt + 10 minutes
```

`expiresAt` is stored in the database. Expiry handling is **lazy**: there is no scheduled background job scanning for expired bookings. The expiry transition runs only when a payment is attempted for a `PENDING_PAYMENT` booking whose `expiresAt` has passed.

When that happens, the payment transaction:

1. Releases the reserved inventory.
2. Marks the booking `EXPIRED`.
3. Marks the payment `FAILED` with internal reason `RESERVATION_EXPIRED`.
4. Commits those changes.
5. Returns HTTP `409`.

Because expiry is lazy, an abandoned booking continues to reduce `availableQuantity` until someone attempts to pay for it. A read-only `GET /bookings/:id` or `GET /bookings` does not process expiry, so a past-due booking may still appear as `PENDING_PAYMENT` until a payment attempt triggers the transition.

There is no cancellation endpoint. The `CANCELLED` status exists in the schema and in status formatting, but no API operation sets it.

## 15. Simulated Payment

Payments are simulated only. The backend does not create a real payment intent, charge a card, contact a provider, or receive callbacks. The caller chooses the outcome with `outcome: "SUCCESS"` or `outcome: "FAILURE"`.

| Simulated outcome | Booking status | Payment status | Reserved inventory | Sold inventory | HTTP |
| --- | --- | --- | --- | --- | --- |
| `SUCCESS` | `CONFIRMED` | `SUCCEEDED` | Decreases | Increases | `200` |
| `FAILURE` | `PAYMENT_FAILED` | `FAILED` with `SIMULATED_FAILURE` | Decreases | Unchanged | `200` |
| Pending booking past `expiresAt` | `EXPIRED` | `FAILED` with `RESERVATION_EXPIRED` | Decreases | Unchanged | `409` |
| Already confirmed, failed, expired, or cancelled | Unchanged | Unchanged | Unchanged | Unchanged | `409` |
| Unknown booking or another user's booking | Unchanged | Unchanged | Unchanged | Unchanged | `404` |
| Invalid header, body, or booking ID | Unchanged | Unchanged | Unchanged | Unchanged | `400` |

The payment record contains a nullable `provider_reference` column and an internal `failure_reason` column. In the simulation, no provider reference is set, and neither internal field is exposed through the API.

### Frontend payment error handling

The frontend does not blindly resubmit a payment:

- A `404` clears the stored booking and returns the user to ticket selection.
- A `400` is shown as a payment request error.
- Timeouts, network failures, `409` conflicts, and `5xx` responses trigger a `GET /bookings/:id` reconciliation.
- If reconciliation shows the booking is still `PENDING_PAYMENT`, a new payment attempt is allowed.
- If reconciliation fails, payment remains locked and the page offers **Check Payment Status** instead of retrying automatically.
- Payment controls are disabled while submitting or reconciling.

Terminal bookings cannot be paid again. Their action button starts a new booking. There is no cancellation or refund action.

## 16. My Bookings and Pagination

### Backend

`GET /bookings` returns a user-scoped page of booking history with optional status filtering.

- Default page size: `10`.
- Maximum page size: `50`.
- Ordering: `createdAt DESC, id DESC`.
- Response shape: `{ data, pagination }`.
- `pagination` contains `page`, `limit`, `total`, and `totalPages`.
- Booking items and payments for the page are fetched in two batched queries to avoid N+1 reads.
- The path is read-only and does not process expiry or acquire locks.
- Only safe payment fields are serialized: `status`, `amount`, `currency`, `attemptedAt`, and `completedAt`.

Example response pagination block:

```json
{
  "pagination": {
    "page": 2,
    "limit": 10,
    "total": 14,
    "totalPages": 2
  }
}
```

### Frontend

The My Bookings page (`/bookings`) is a read-only history view:

- Requests 10 bookings per page.
- Offers status filters: All, Awaiting payment, Confirmed, Payment failed, Expired, and Cancelled.
- Resets to page 1 when the filter changes.
- Provides Previous and Next controls plus the current page and total pages.
- Shows each booking's reference, date, status badge, line items, total, payment summary, and expiry time for pending bookings.
- Handles loading, empty, filtered-empty, error, and retry states.
- Aborts superseded requests and ignores stale responses.
- Clamps an out-of-range page to the last available page.
- Contains no payment controls and no cancellation action; payment remains on `/tickets`.

The frontend also persists only the most recent booking ID in `localStorage`, under a key namespaced by user ID:

```text
concert-tickets:last-booking:<userId>
```

On reload, `/tickets` reads that ID and calls `GET /bookings/:id`. If the booking is missing, the stored ID is cleared and the user returns to ticket selection. If restoration fails for another reason, the page offers a retry. No payment data or identity data is stored.

## 17. Testing and Verification

### Backend unit tests

There are 15 unit spec files under `backend/src/`. They cover:

- Booking creation, retrieval, payment, expiry, and error mapping.
- Controller behavior and header validation.
- Money conversion and decimal handling.
- Entity metadata and constraints.
- Environment validation and database configuration.
- Module wiring.

Unit tests mock database dependencies and do not require a running MySQL server.

```bash
cd backend
npm run test
npm run test:watch
npm run test:cov
```

Coverage output is written to `coverage/`.

### Backend end-to-end tests

There are 6 E2E spec files under `backend/test/`:

- `app.e2e-spec.ts`
- `ticket-types.e2e-spec.ts`
- `bookings.e2e-spec.ts`
- `booking-retrieval.e2e-spec.ts`
- `booking-payment.e2e-spec.ts`
- `booking-list.e2e-spec.ts`

They start the real application module and use a real MySQL connection. They require:

- A running MySQL server.
- A database configured by the backend environment variables.
- The schema and seed migrations already applied.
- The seeded `VIP`, `FRONT_ROW`, and `GA` ticket types.

They do not create the schema or insert seed data themselves.

```bash
cd backend
npm run test:e2e
```

Some E2E tests temporarily add and remove a check constraint on the `payments` table to force failure paths. Run E2E tests against a dedicated test database, not a shared or production database.

### Lint and build

Backend:

```bash
cd backend
npm run lint
npm run build
```

Frontend:

```bash
cd frontend
npm run lint
npm run build
```

The frontend has no test script. Its available verification commands are linting and building.

The commands above are the authoritative scripts declared in the checked-in `package.json` files.

## 18. Design Decisions and Trade-offs

| Decision | Rationale | Trade-off |
| --- | --- | --- |
| Explicit inventory counters (`total`, `reserved`, `sold`) | Availability is cheap to read and inventory changes are easy to audit. | Counters must stay consistent; guarded updates and check constraints enforce the invariant. |
| Pessimistic row locking | Prevents overbooking under concurrent booking and payment requests. | Concurrent requests can wait, and lock wait timeouts surface as `503`. |
| Consistent ascending lock order | Avoids lock cycles between booking creation and payment. | Requires sorting items before locking. |
| Guarded SQL updates | Turns accounting drift into a conflict or rollback instead of an overbooking. | A zero-row update aborts the transaction with an internal error. |
| Database-backed idempotency | A unique constraint is the final source of truth, even across concurrent requests. | Idempotency keys consume storage and must be scoped per user. |
| Integer cents with `bigint` | Exact monetary arithmetic without floating-point drift. | Values must be converted to and from decimal strings at the boundaries. |
| Price and name snapshots | Historical bookings retain the values used at booking time. | Later ticket type edits do not change existing booking history. |
| Lazy expiry processing | Avoids a scheduler and extra infrastructure in the demo. | Abandoned reservations hold inventory until a payment attempt triggers expiry. |
| Payment simulation with caller-chosen outcome | Makes success and failure paths deterministic and testable. | Cannot model real provider latency, declines, webhooks, or settlement. |
| Allowlisted payment response fields | Prevents provider references and failure reasons from leaking. | The API exposes less diagnostic detail to clients. |
| Mock `x-user-id` identity | Removes authentication from the demo scope. | Any caller can impersonate any user; not safe for production. |
| Vite proxy with no backend CORS | Keeps local frontend/backend integration same-origin. | A deployed frontend must be served behind a same-origin proxy or CORS must be added. |
| Read-only booking history | Separates history viewing from payment actions. | History cannot pay, cancel, or modify bookings. |
| Frontend stores only the last booking ID | Refresh recovery without storing sensitive data. | Only the most recent booking is restored; full history comes from the backend. |

## 19. Limitations and Future Improvements

### Current limitations

- **No authentication or authorization.** The frontend hardcodes `CURRENT_USER_ID = 'demo-user'`, and the backend trusts the `x-user-id` header while only validating its length. There is no users table, login flow, token validation, or role-based access control.
- **No real payments.** Payment outcomes are chosen by the caller. There is no provider integration, card processing, webhook handling, or payment idempotency key.
- **Lazy expiry only.** There is no background worker releasing abandoned reservations.
- **No cancellation endpoint.** `CANCELLED` exists in the schema and status formatting, but no API operation sets it.
- **Single-concert seed data.** There is no concert entity, admin CRUD API, multi-concert support, or seat selection.
- **No migration npm scripts.** Migrations must be applied with the TypeORM CLI and the checked-in data source.
- **E2E tests use the configured database.** Some tests temporarily modify the `payments` table constraint, so a dedicated test database is required.
- **No CORS and no global `/api` prefix on the backend.** The Vite proxy provides same-origin access in local development.
- **No OpenAPI/Swagger document.**
- **No rate limiting, structured logging, metrics, tracing, health checks, or deployment automation.**
- **No frontend test suite.**
- **Single currency only.** Booking and payment currencies are constrained to `USD`.
- **Not production-ready.** The project is intended for development and demonstration.

### Possible future improvements

- Add real authentication and authorization, and derive the caller identity from a validated token instead of a trusted header.
- Integrate a real payment provider with server-side confirmation, webhooks, and payment idempotency.
- Add a scheduled expiry worker that releases abandoned reservations.
- Add booking cancellation with inventory release and use of the `CANCELLED` status.
- Add admin APIs for concerts and ticket types, including inventory management.
- Support multiple concerts instead of one seeded concert.
- Add seat-level or section-level inventory and seat selection.
- Add CORS and a global API prefix for flexible frontend integration.
- Add OpenAPI/Swagger documentation.
- Add database migration npm scripts and deployment automation.
- Use a dedicated test database or containerized database for E2E tests.
- Add rate limiting, structured logging, metrics, tracing, and health checks.
- Add email or other notifications for confirmed bookings.
- Add multi-currency support, taxes, and fees if required.
- Add a frontend test suite and automated browser tests.
