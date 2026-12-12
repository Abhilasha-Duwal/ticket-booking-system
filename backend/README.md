# Concert Ticket Booking System — Backend

## 1. Project Overview

This repository contains the backend for a single-concert ticket booking
system. It exposes an HTTP API that lets a client:

- browse ticket types and current availability;
- create a time-limited booking that reserves inventory;
- retrieve a booking for its owner;
- simulate a successful or failed payment.

The backend is built around a MySQL schema with explicit inventory counters.
Booking creation and payment are transactional, and concurrent requests are
protected with row locks and guarded inventory updates. Prices and totals are
calculated by the backend from database values, not trusted from the client.

The application is intended to be consumed by a separate frontend or API client.
This repository contains the backend only.

The booking currency is USD. A new booking is held for 10 minutes before it is
considered expired.

## 2. Features

### Ticket availability

`GET /ticket-types` lists the seeded ticket types. For each type it returns the
total inventory and the currently available quantity, calculated as:

```text
availableQuantity = totalQuantity - reservedQuantity - soldQuantity
```

### Booking creation

`POST /bookings` validates the requested items, loads current prices from the
database, creates a booking with `PENDING_PAYMENT` status, creates the booking
line items, creates a pending payment record, and reserves the requested
inventory.

The request is rejected if:

- the item list is empty;
- a ticket type appears more than once;
- a quantity is outside the allowed range;
- the total quantity exceeds the allowed limit;
- a ticket type does not exist;
- there is insufficient availability;
- the calculated total exceeds the supported monetary maximum.

### Inventory reservation

Inventory is tracked with three counters per ticket type:

- `total_quantity`
- `reserved_quantity`
- `sold_quantity`

Creating a booking increases `reserved_quantity`. A successful payment moves
the quantity from reserved to sold. A failed or expired payment releases the
reserved quantity.

### Concurrency protection

Booking creation and payment use database transactions. Ticket type rows are
locked with `SELECT ... FOR UPDATE`, always in ascending ticket type ID order, so
concurrent booking and payment transactions acquire locks consistently.

Inventory writes are guarded by SQL predicates and every guarded write must
affect exactly one row. If the expected row count is not met, the transaction
aborts instead of leaving partial inventory or payment state behind.

### Idempotency

`POST /bookings` requires an `Idempotency-Key` header. The key is scoped to the
user through a unique `(user_id, idempotency_key)` constraint.

- Repeating the same key with the same ticket types and quantities returns the
  existing booking with HTTP `200`.
- Reusing the same key with a different payload returns HTTP `409`.
- A booking is never created twice for the same key and payload.

### Booking retrieval

`GET /bookings/:id` returns a single booking only when it belongs to the user
identified by `x-user-id`. An unknown booking and another user's booking both
return HTTP `404`; the API does not reveal whether another user's booking exists.

The response includes the booking, its line items, and an allowlisted set of
payment fields.

### Simulated payment

`POST /bookings/:id/pay` simulates a payment outcome. It does not contact a
payment provider and does not charge a card. The caller selects `SUCCESS` or
`FAILURE`, and the backend applies the corresponding booking, payment, and
inventory transitions.

### Expiry handling

Every booking has an `expires_at` timestamp set to 10 minutes after creation.
During a payment attempt, the backend reads the database clock while holding the
booking lock and checks whether the reservation has expired. An expired booking
is marked `EXPIRED`, its reserved inventory is released, its pending payment is
marked failed, and the request returns HTTP `409`.

Expiry is currently lazy: it is processed when a payment is attempted, not by a
background job.

### Error and retry handling

- MySQL deadlocks (`1213`) are retried at most twice for booking creation and
  payment.
- Lock wait timeouts (`1205`) are not retried and return HTTP `503`.
- Unexpected internal consistency failures return HTTP `500` and roll back the
  transaction.

## 3. Technology Stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js |
| Package manager | npm |
| Framework | NestJS 12 (`@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`) |
| Language | TypeScript ^6.0.2 |
| Database | MySQL 8.0.16+ |
| ORM | TypeORM ^1.1.4 |
| MySQL driver | mysql2 ^3.26.6 |
| Configuration | `@nestjs/config` ^12.1.1 |
| Validation | class-validator ^0.15.1, class-transformer ^0.5.1 |
| Testing | Jest ^30, ts-jest ^29.4, Supertest ^7 |
| Lint and formatting | oxlint ^1.58, Prettier ^3.4 |
| Money handling | Custom integer-cent arithmetic using `bigint` |

Additional libraries include `@nestjs/typeorm`, `reflect-metadata`, and `rxjs`.
The build compiles the TypeScript sources into `dist/`.

## 4. Project Structure

```text
backend/
├── src/
│   ├── main.ts                         # Application entry point; listens on PORT
│   ├── app.module.ts                   # Root module, database config, global validation
│   ├── app.controller.ts               # Sample root route (not part of the booking API)
│   ├── app.service.ts                  # Sample root service
│   ├── booking/
│   │   ├── booking.controller.ts       # POST /bookings, GET /bookings/:id,
│   │   │                               # POST /bookings/:id/pay
│   │   ├── booking.service.ts          # Booking, retrieval, payment, and expiry logic
│   │   ├── booking.errors.ts           # MySQL error detection and mapping helpers
│   │   ├── booking.money.ts            # Decimal-to-cents and cents-to-decimal helpers
│   │   ├── booking.types.ts            # Internal booking command/result types
│   │   ├── booking.module.ts           # Booking feature module
│   │   └── dto/
│   │       ├── create-booking.dto.ts
│   │       ├── pay-booking.dto.ts
│   │       ├── find-booking-params.dto.ts
│   │       ├── booking-response.dto.ts
│   │       └── booking-detail-response.dto.ts
│   ├── ticket-type/
│   │   ├── ticket-type.controller.ts   # GET /ticket-types
│   │   ├── ticket-type.service.ts      # Availability calculation
│   │   ├── ticket-type.module.ts
│   │   └── dto/
│   │       └── ticket-type-response.dto.ts
│   ├── entities/
│   │   ├── ticket-type.entity.ts
│   │   ├── booking.entity.ts
│   │   ├── booking-item.entity.ts
│   │   ├── payment.entity.ts
│   │   └── index.ts
│   ├── migrations/
│   │   ├── 1777258800000-CreateTicketBookingSchema.ts
│   │   └── 1777258800001-SeedTicketTypes.ts
│   ├── config/
│   │   ├── env.validation.ts           # Environment variable validation
│   │   └── typeorm.config.ts           # Runtime database options
│   └── database/
│       ├── data-source.ts              # TypeORM CLI data source
│       └── database-naming.strategy.ts
├── test/
│   ├── app.e2e-spec.ts
│   ├── ticket-types.e2e-spec.ts
│   ├── bookings.e2e-spec.ts
│   ├── booking-retrieval.e2e-spec.ts
│   ├── booking-payment.e2e-spec.ts
│   └── jest-e2e.json
├── dist/                               # Generated build output (gitignored)
├── coverage/                           # Generated coverage output (gitignored)
├── .env.example
├── package.json
├── tsconfig.json
├── tsconfig.build.json
├── nest-cli.json
└── README.md
```

Important directories:

- `src/booking/` contains the booking lifecycle: creation, retrieval, payment,
  expiry handling, concurrency control, and money conversion.
- `src/ticket-type/` contains the public availability endpoint.
- `src/entities/` defines the four database entities and their constraints.
- `src/migrations/` contains the schema migration and the ticket type seed
  migration.
- `src/config/` validates environment variables and builds the runtime database
  configuration.
- `src/database/` contains the data source used by the TypeORM CLI and the
  database naming strategy.
- `test/` contains end-to-end tests that run against a real MySQL database.

## 5. Prerequisites

### Node.js

The repository does not declare an `engines` field in `package.json`. The
supported Node.js range is derived from the installed dependency metadata,
primarily TypeORM `1.1.4`, which declares:

```text
^20.19.0 || ^22.13.0 || >=24.11.0
```

Use a Node.js version in that range. The project has been verified locally with
Node.js `26.14.0`.

### npm

Use the npm version bundled with a supported Node.js release. npm 10 or newer is
recommended. The project has been verified locally with npm `11.21.3`.

### MySQL

- MySQL 8.0.16 or newer.
- InnoDB tables.
- `utf8mb4` character set with `utf8mb4_unicode_ci` collation.

MySQL 8.0.16+ is required because the schema uses `CHECK` constraints, which
MySQL enforces from that version onward.

The configured database user must be able to create and alter tables, indexes,
foreign keys, and constraints so the migrations can be applied.

### Network

- The API listens on `PORT`, which defaults to `3000`.
- MySQL defaults to `DB_PORT=3306`.

## 6. Installation and Environment Setup

Run all commands from the `backend/` directory.

### Install dependencies

```bash
cd backend
npm install
```

### Create the environment file

Copy the provided example file and edit it for your local environment:

```bash
cp .env.example .env
```

On Windows PowerShell, use:

```powershell
Copy-Item .env.example .env
```

The application loads `.env` at startup. `.env` is gitignored and must never be
committed. The example file contains placeholders only; no real credentials are
included in this repository.

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | HTTP port for the API. Defaults to `3000`. Must be an integer from `1` to `65535`. |
| `DB_HOST` | Yes | MySQL host name or IP address. Must be non-empty. |
| `DB_PORT` | No | MySQL port. Defaults to `3306`. Must be an integer from `1` to `65535`. |
| `DB_USERNAME` | Yes | MySQL user name. Must be non-empty. |
| `DB_PASSWORD` | No | MySQL password. May be empty for a local setup, but should be set for shared or deployed environments. Must be a string when provided. |
| `DB_DATABASE` | Yes | MySQL database name. Must be non-empty. |

Example `.env` values with placeholders:

```dotenv
PORT=3000
DB_HOST=localhost
DB_PORT=3306
DB_USERNAME=ticket_app
DB_PASSWORD=<your-database-password>
DB_DATABASE=ticket_booking
```

Environment validation runs before the application starts. Missing required
values, non-numeric ports, or ports outside the valid range prevent startup.

### Create the MySQL database and user

The following example creates a database and a dedicated application user. Replace
the password placeholder with a strong local password and keep it out of version
control.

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

Set the same values in `.env`:

```dotenv
DB_HOST=localhost
DB_PORT=3306
DB_USERNAME=ticket_app
DB_PASSWORD=<your-database-password>
DB_DATABASE=ticket_booking
```

The application does not create the schema automatically. Apply the migrations
described in the next section before starting the API.

## 7. Database Setup

### Schema

The migrations create four InnoDB tables:

| Table | Purpose |
| --- | --- |
| `ticket_types` | Ticket categories, prices, and inventory counters (`total_quantity`, `reserved_quantity`, `sold_quantity`). |
| `bookings` | Booking header, owner, idempotency key, status, total amount, expiry, and timestamps. |
| `booking_items` | Booking line items with ticket type name and unit price snapshots, quantity, and line total. |
| `payments` | One payment record per booking, payment status, amount, timestamps, and internal failure details. |

Important constraints include:

- `ticket_types.code` is unique.
- Inventory counters are non-negative and `reserved_quantity + sold_quantity`
  cannot exceed `total_quantity`.
- `bookings` has a unique `(user_id, idempotency_key)` constraint.
- `bookings.currency` and `payments.currency` are fixed to `USD`.
- `booking_items` has a unique `(booking_id, ticket_type_id)` constraint.
- `booking_items.line_total` must equal `unit_price_snapshot * quantity`.
- `payments.booking_id` is unique, so a booking has at most one payment record.
- Foreign keys use `ON DELETE RESTRICT` and `ON UPDATE CASCADE`.

### Migrations

The schema is managed by two migrations:

1. `src/migrations/1777258800000-CreateTicketBookingSchema.ts`
   - Creates `ticket_types`, `bookings`, `booking_items`, and `payments`.
   - Creates indexes, foreign keys, and check constraints.
2. `src/migrations/1777258800001-SeedTicketTypes.ts`
   - Inserts the initial VIP, FRONT_ROW, and GA ticket types.

The runtime configuration uses `synchronize: false`, so the application does not
create or modify the schema automatically.

No migration npm scripts are configured in `backend/package.json`. There are no
verified `npm run migration:*` commands to document. The TypeORM CLI data source
is `src/database/data-source.ts`, and its migration glob is
`src/migrations/*{.ts,.js}`. Apply the migrations with a TypeORM CLI configured
for that data source before starting the application or running E2E tests.

### Seed data

The seed migration inserts the following ticket types with zero reserved and sold
quantities:

| Code | Name | Price | Total quantity | ID |
| --- | --- | --- | --- | --- |
| `VIP` | `VIP` | `100.00` | `100` | `11111111-1111-4111-8111-111111111111` |
| `FRONT_ROW` | `Front Row` | `50.00` | `200` | `22222222-2222-4222-8222-222222222222` |
| `GA` | `General Admission` | `10.00` | `500` | `33333333-3333-4333-8333-333333333333` |

The fixed IDs are used in the API examples below. The seed data exists only after
the seed migration has been applied.

## 8. Build and Run

All commands must be run from the `backend/` directory.

| Command | Purpose |
| --- | --- |
| `npm install` | Install dependencies. |
| `npm run start` | Compile and start the application once. |
| `npm run start:dev` | Start in watch mode; recompile and restart when source files change. |
| `npm run build` | Compile the TypeScript backend into `dist/`. |
| `npm run start:prod` | Run the compiled application with `node dist/main`. |
| `npm run test` | Run unit tests. |
| `npm run test:watch` | Run unit tests in watch mode. |
| `npm run test:cov` | Run unit tests and write coverage to `coverage/`. |
| `npm run test:e2e` | Run end-to-end tests with `test/jest-e2e.json`. |
| `npm run lint` | Run type-aware linting over `src/` and `test/`. |

### Development

```bash
npm run start
npm run start:dev
```

`npm run start` compiles the TypeScript sources and starts the application once.
`npm run start:dev` is the recommended command while developing because it
watches source files and restarts the application automatically.

### Build and production

```bash
npm run build
npm run start:prod
```

`npm run build` writes the compiled application to `dist/`. `npm run start:prod`
runs `node dist/main`, so run the build before starting production mode. Rebuild
after changing source files.

The application listens on `PORT`; the default is `3000`.

### Tests and lint

```bash
npm run test
npm run test:watch
npm run test:cov
npm run test:e2e
npm run lint
```

Unit tests run with Jest and live beside the source as `*.spec.ts`. End-to-end
tests live in `test/` and require a configured, migrated, and seeded MySQL
database. Coverage is written to `coverage/`.

No database migration npm scripts are configured. Do not assume that
`npm run migration:run` or `npm run migration:revert` exists.

## 9. API Reference

The API has four booking-related endpoints:

- `GET /ticket-types`
- `POST /bookings`
- `GET /bookings/:id`
- `POST /bookings/:id/pay`

A separate sample `GET /` route exists for the project scaffold; it is not part
of the booking API and is not documented here.

The API has no global path prefix. With the default configuration, requests are
served from `http://localhost:3000`.

### Common conventions

- Request and response bodies are JSON.
- Monetary values are decimal strings such as `"210.00"`.
- IDs are UUID strings.
- Date values are ISO 8601 strings in JSON responses.
- `x-user-id` is required on booking retrieval and payment endpoints.
- `x-user-id` and `Idempotency-Key` are trimmed and must contain between 1 and
  64 characters.
- `POST /bookings` requires `Idempotency-Key`; the other endpoints do not.
- Unknown request-body fields are rejected because validation uses whitelist and
  forbid-non-whitelisted behavior.

Errors use the standard JSON error shape:

```json
{
  "statusCode": 400,
  "message": "Header \"x-user-id\" is required.",
  "error": "Bad Request"
}
```

Validation errors may return an array of messages in the `message` field.

### 9.1 `GET /ticket-types`

Returns all ticket types ordered by `code` ascending.

#### Request

```http
GET /ticket-types HTTP/1.1
Host: localhost:3000
```

No request headers or request body are required.

#### Response — `200 OK`

The following example assumes the seed data has just been applied and no
inventory has been reserved or sold.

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

`availableQuantity` changes as bookings reserve, sell, or release inventory.

#### Errors

| Status | Condition |
| --- | --- |
| `500` | Unexpected database or server failure. |

### 9.2 `POST /bookings`

Creates a new booking and reserves inventory.

#### Request headers

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |
| `Idempotency-Key` | Yes | Booking idempotency key scoped to the user. Trimmed; 1 to 64 characters. |
| `Content-Type` | Yes | Must be `application/json`. |

#### Request body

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

Rules:

- `items` must be a non-empty array.
- Each `ticketTypeId` must be a UUID and must appear only once.
- Each `quantity` must be an integer from `1` to `10`.
- The combined quantity must not exceed `20`.
- Prices are loaded from `ticket_types`; the client does not send prices.

#### Request example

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

#### Response — `201 Created`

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

The response does not include the internal payment record or `paidAt`. A pending
payment is created in the same transaction and can be read with
`GET /bookings/:id`.

If the same user repeats the request with the same idempotency key and the same
ticket types and quantities, the API returns `200 OK` with the existing booking
instead of creating a new one.

#### Errors

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized `x-user-id` or `Idempotency-Key`; invalid body; empty item list; duplicate ticket type; invalid UUID; quantity outside `1`–`10`; total quantity above `20`; unknown body fields; total amount above the supported maximum. |
| `404` | A requested ticket type does not exist. |
| `409` | Insufficient availability, or the idempotency key was already used with a different payload. |
| `503` | MySQL lock wait timeout while acquiring inventory locks. |
| `500` | Internal consistency failure or unexpected database/server error. |

### 9.3 `GET /bookings/:id`

Returns a single booking belonging to the caller.

#### Request headers

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |

#### Path parameter

| Parameter | Description |
| --- | --- |
| `id` | Booking UUID. A non-UUID value returns `400`. |

#### Request example

```http
GET /bookings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa HTTP/1.1
Host: localhost:3000
x-user-id: demo-user
```

#### Response — `200 OK`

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

Line items are ordered by ticket type ID ascending. The payment object exposes
only `status`, `amount`, `currency`, `attemptedAt`, and `completedAt`. Provider
references and internal failure reasons are never returned.

#### Errors

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized `x-user-id`; non-UUID booking ID. |
| `404` | Booking does not exist, or it belongs to another user. |
| `500` | Unexpected database or server failure. |

### 9.4 `POST /bookings/:id/pay`

Applies a simulated payment outcome to a pending booking.

#### Request headers

| Header | Required | Description |
| --- | --- | --- |
| `x-user-id` | Yes | Caller identity. Trimmed; 1 to 64 characters. |
| `Content-Type` | Yes | Must be `application/json`. |

#### Path parameter

| Parameter | Description |
| --- | --- |
| `id` | Booking UUID. A non-UUID value returns `400`. |

#### Request body

```json
{
  "outcome": "SUCCESS"
}
```

`outcome` must be either `SUCCESS` or `FAILURE`.

#### Request example

```http
POST /bookings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/pay HTTP/1.1
Host: localhost:3000
x-user-id: demo-user
Content-Type: application/json

{
  "outcome": "SUCCESS"
}
```

#### Response — `200 OK`

For `SUCCESS`, the booking is confirmed and the reserved inventory becomes sold:

```json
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
```

For `FAILURE`, the response has the same shape, with:

- booking status `PAYMENT_FAILED`;
- `paidAt` set to `null`;
- payment status `FAILED`;
- `completedAt` set to the settlement time;
- reserved inventory released and sold inventory unchanged.

There is no idempotency key for this endpoint. Repeating a payment after a
terminal transition returns `409` rather than replaying the previous response,
and it cannot move inventory twice.

#### Errors

| Status | Condition |
| --- | --- |
| `400` | Missing, blank, or oversized `x-user-id`; invalid body or outcome; non-UUID booking ID; unknown body fields. |
| `404` | Booking does not exist, or it belongs to another user. |
| `409` | The pending booking has already expired, or the booking is already confirmed, failed, expired, or cancelled. |
| `503` | MySQL lock wait timeout while acquiring locks. |
| `500` | Missing pending payment or booking items, internal consistency failure, or unexpected database/server error. |

When an expired pending booking is paid, the expiry transition is committed
inside the transaction and the endpoint then returns `409`. A subsequent
`GET /bookings/:id` shows the booking as `EXPIRED` and the payment as `FAILED`.

## 10. Booking and Concurrency Design

### Transactions

Booking creation and payment each run inside a database transaction. The
transaction rolls back on unexpected errors, so a failed operation does not leave
partially reserved inventory or partially settled payment state.

Booking retrieval is read-only and does not start a transaction or acquire locks.

### Row locking with `SELECT FOR UPDATE`

The payment transaction locks the booking row first with a pessimistic write
lock, which is translated to `SELECT ... FOR UPDATE`. That row is the
serialization point for concurrent payment attempts.

Ticket type rows are also locked with pessimistic write locks. They are always
locked one at a time in ascending ticket type ID order. The same ordering is used
for booking creation and payment, which prevents lock cycles between transactions.

### Inventory locking and guarded updates

Inventory is never updated by reading a value and writing back a calculated
number. The service uses guarded SQL updates:

- Reservation increments `reserved_quantity` only when
  `reserved_quantity + sold_quantity + quantity <= total_quantity`.
- Release decrements `reserved_quantity` only when
  `reserved_quantity >= quantity`.
- Sale decrements `reserved_quantity` and increments `sold_quantity` only when
  enough quantity is reserved.

Each guarded write must affect exactly one row. If it affects zero or more than
one row, the transaction aborts with an internal server error and rolls back.

### Idempotency

The `(user_id, idempotency_key)` unique constraint is the source of truth for
booking deduplication. The service:

1. Looks up an existing booking for the user and key without locking it.
2. Compares the stored ticket types and quantities with the incoming request.
3. Returns the existing booking with `200` when the payload matches.
4. Returns `409` when the key was used with a different payload.
5. Re-checks the key after a failed insert to close the race with a concurrent
   request that committed first.

Only a duplicate-key error on the idempotency constraint is treated as a replay.
Other duplicate-key errors remain real failures.

### Deadlock retries and lock wait timeouts

MySQL deadlocks (`1213`) are retried at most twice. A deadlock rolls back the
whole transaction, so replaying it is safe.

Lock wait timeouts (`1205`) are deliberately not retried. The competing
transaction may still commit, so retrying would only increase contention. The API
maps a lock wait timeout to HTTP `503`.

### Pricing and money

Prices come from the `ticket_types` table. Booking line items store snapshots of
the ticket type name and unit price, plus the calculated line total. Money is
converted to integer cents with `bigint` for arithmetic and converted back to a
`decimal(10,2)` string for storage and responses. This avoids floating-point
rounding errors.

## 11. Payment Simulation

Payment is simulated only. The backend does not contact a payment provider,
create a real payment intent, charge a card, or receive callbacks.

| Outcome | Booking status | Payment status | Reserved inventory | Sold inventory | HTTP |
| --- | --- | --- | --- | --- | --- |
| `SUCCESS` | `CONFIRMED` | `SUCCEEDED` | Decreases | Increases | `200` |
| `FAILURE` | `PAYMENT_FAILED` | `FAILED` with `SIMULATED_FAILURE` | Decreases | Unchanged | `200` |
| Pending booking past `expires_at` | `EXPIRED` | `FAILED` with `RESERVATION_EXPIRED` | Decreases | Unchanged | `409` |
| Already confirmed, failed, expired, or cancelled | Unchanged | Unchanged | Unchanged | Unchanged | `409` |
| Unknown booking or another user's booking | Unchanged | Unchanged | Unchanged | Unchanged | `404` |
| Invalid header, body, or booking ID | Unchanged | Unchanged | Unchanged | Unchanged | `400` |

The booking row is locked before the outcome is applied. While the lock is held,
the backend reads the database clock with `UTC_TIMESTAMP(3)` and reuses that
value for the expiry check and for payment timestamps.

The payment record keeps internal fields such as `failure_reason` and the
nullable `provider_reference` column. In the simulation, no provider reference is
set. Neither field is exposed through the API.

## 12. Testing

### Unit tests

There are 15 unit spec files under `src/`. They cover:

- booking creation, retrieval, payment, expiry, and error mapping;
- controller behavior and header validation;
- money conversion;
- entity metadata and constraints;
- environment validation and database configuration;
- module wiring.

Unit tests use Jest and mock database dependencies. They do not require a running
MySQL server.

```bash
npm run test
npm run test:watch
npm run test:cov
```

Coverage output is written to `coverage/`.

### End-to-end tests

There are 5 E2E spec files under `test/`:

- `app.e2e-spec.ts`
- `ticket-types.e2e-spec.ts`
- `bookings.e2e-spec.ts`
- `booking-retrieval.e2e-spec.ts`
- `booking-payment.e2e-spec.ts`

E2E tests start the application with the real application module and use a real
MySQL connection. They require:

- a running MySQL server;
- a database configured by the application environment variables;
- the schema and seed migrations already applied;
- the seeded VIP, FRONT_ROW, and GA ticket types.

They do not create the schema or insert seed data themselves.

```bash
npm run test:e2e
```

Some E2E tests temporarily add and remove a check constraint on the `payments`
table to force failure paths. Run E2E tests against a dedicated test database,
not a shared or production database.

### Lint

```bash
npm run lint
```

Linting uses type-aware oxlint rules over `src/` and `test/`.

## 13. Design Decisions and Current Limitations

### Mocked identity

The API does not implement authentication or user accounts. The caller supplies
an `x-user-id` header, and the backend trusts it as the booking owner. This is a
mock identity mechanism suitable for development and demonstration. If the API is
exposed to untrusted clients, a caller could impersonate another user.

There is no users table, login flow, token validation, or role-based access
control.

### Simulated payments

Payment outcomes are chosen by the caller. There is no integration with a payment
provider, no real charge, no webhook handling, and no payment idempotency key.
The payment endpoint is therefore not suitable for real money movement.

### Lazy expiry handling

Expiry is processed only when a payment is attempted. There is no scheduled
background job that scans for expired bookings. As a result, an abandoned
booking's reserved inventory continues to reduce `availableQuantity` until
someone attempts to pay for that booking and the expiry transition runs.

### Single-concert seed data

The database is seeded with one set of VIP, FRONT_ROW, and GA ticket types. There
is no concert entity, admin CRUD API, or support for multiple concerts.

### Booking management limitations

There is no `GET /bookings` list endpoint and no cancellation endpoint. The
`CANCELLED` booking status exists in the schema and service messages, but no API
operation transitions a booking into that state.

### API and frontend integration limitations

- No global `/api` prefix is configured.
- CORS is not enabled.
- No OpenAPI/Swagger document is generated.
- A separate frontend must use the exact routes shown above or be placed behind a
  same-origin proxy.

### Database and test limitations

- No migration npm scripts are configured.
- The schema must be applied manually with a TypeORM CLI.
- E2E tests run against the configured MySQL database rather than an isolated
  disposable database.
- Some E2E tests temporarily modify the `payments` table constraint.

### Currency

All monetary values are in USD. The database check constraints reject other
currencies.

## 14. Future Improvements

The following items are not implemented. They are possible next steps:

- Add real authentication and authorization, with users and roles, and derive
  the caller identity from a validated token instead of a trusted header.
- Integrate a real payment provider with server-side confirmation, webhooks,
  payment idempotency, and reconciliation.
- Add a scheduled expiry worker that releases abandoned reservations without
  waiting for a payment attempt.
- Add booking history (`GET /bookings`) and cancellation endpoints, including
  inventory release and use of the `CANCELLED` status.
- Add admin APIs for concerts and ticket types, including inventory management.
- Support multiple concerts instead of a single seeded concert.
- Add seat-level or section-level inventory and seat selection.
- Add pagination and filtering to booking and ticket type listings.
- Add CORS and a global API prefix for frontend integration.
- Add OpenAPI/Swagger documentation.
- Add database migration npm scripts and documented deployment automation.
- Use a dedicated test database or containerized database for E2E tests.
- Add rate limiting, structured logging, metrics, tracing, and health checks.
- Add email or other notifications for confirmed bookings.
- Add multi-currency support, taxes, and fees if required.
