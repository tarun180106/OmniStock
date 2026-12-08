# OmniStock – Omnichannel Inventory Reservation and Allocation Engine

## 1. Overview

OmniStock is a distributed inventory reservation and checkout system designed to manage stock across multiple fulfillment locations, including warehouses and retail stores.

The system supports temporary inventory reservations, checkout processing, payment simulation, fulfillment allocation, and recovery of interrupted checkout workflows.

It uses PostgreSQL for persistent storage and Node.js with Express for backend APIs. Multiple API replicas run behind an Nginx reverse proxy.

## 2. Technology Stack

- **Backend:** Node.js, Express.js
- **Database:** PostgreSQL
- **Frontend:** HTML, CSS, JavaScript
- **Containerization:** Docker and Docker Compose
- **Reverse Proxy:** Nginx
- **Testing:** Jest and Supertest

## 3. Features

- Inventory tracking across multiple fulfillment nodes.
- Temporary reservations with a five-minute expiry.
- Inventory reservation using database transactions and row-level locking.
- Safety stock protection during allocation.
- Fulfillment allocation that considers the number of nodes and their distances.
- Checkout processing using a persisted saga workflow.
- Mock payment processing with success, decline, and timeout outcomes.
- Payment reconciliation for unknown payment states.
- Compensation by releasing reservations after payment failure.
- Idempotency keys for reservation and checkout requests.
- Background workers for reservation expiry and checkout recovery.
- Multiple API replicas behind Nginx.

## 4. Project Structure

```text
OmniStock/
├── database/
│   ├── init.sql
│   ├── reservation-migration.sql
│   ├── checkout-migration.sql
│   └── seed.sql
├── docs/
│   └── DESIGN.md
├── harness/
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── src/
│   ├── config/
│   ├── controllers/
│   ├── routes/
│   ├── services/
│   └── workers/
├── tests/
├── Dockerfile
├── docker-compose.yml
├── nginx.conf
├── package.json
└── README.md
```

## 5. Prerequisites

Install the following:

- Docker Desktop
- Node.js
- npm

## 6. Configuration

Create a `.env` file in the project root using `.env.example` as a reference.

Example configuration for running the application locally:

```env
PORT=3000
NODE_ENV=development
DB_HOST=localhost
DB_PORT=5432
DB_NAME=omnistock
DB_USER=postgres
DB_PASSWORD=your_password
```

Do not commit your actual `.env` file or database credentials.

## 7. Running the Application

### Start the application using Docker

From the project root, run:

```bash
docker compose up -d --build --scale api=2
```

This starts:

- PostgreSQL database
- Two Node.js API replicas
- Nginx reverse proxy

The application is available at:

`http://localhost:3000`

### Check container status

```bash
docker compose ps
```

### View application logs

```bash
docker compose logs api --tail 50
```

### Stop the application

```bash
docker compose down
```

The PostgreSQL volume is preserved when using this command.

## 8. API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Health and database connectivity |
| GET | `/api/products` | Retrieve products |
| GET | `/api/inventory` | Retrieve inventory |
| POST | `/api/reservations` | Create an inventory reservation |
| POST | `/api/checkout` | Process checkout |
 
### Create a reservation

```http
POST /api/reservations
Idempotency-Key: reservation-001
Content-Type: application/json
```

Example request:

```json
{
  "items": [
    {
      "sku": "SAMSUNG-S25",
      "quantity": 1
    }
  ]
}
```

Reservations are held for five minutes. Expired reservations are released by the background expiry worker.

### Checkout

```http
POST /api/checkout
Idempotency-Key: checkout-001
Content-Type: application/json
```

Example request:

```json
{
  "reservationId": "YOUR_RESERVATION_ID"
}
```

Checkout processes payment and, upon successful payment, confirms inventory and creates an order.

## 9. Idempotency

Write requests use the `Idempotency-Key` header.

If the same key is submitted again for the same operation, the system returns the previously stored result rather than creating a duplicate reservation or checkout.

Reusing a key with a different request is rejected.

## 10. Checkout and Recovery

Checkout operations are represented as persisted saga records in PostgreSQL.

The workflow records its status and current step. Payment outcomes are persisted, including unknown outcomes caused by simulated timeouts.

The recovery worker periodically checks unfinished checkout sagas and attempts to resume processing. PostgreSQL advisory locks coordinate processing of an individual checkout across API replicas.

If payment is declined, the reservation is released through a compensation operation.

## 11. Running Automated Tests

Install dependencies:

```bash
npm install
```

Run the test suite:

```bash
npm test
```

The automated tests cover the implemented reservation and allocation functionality.

## 12. Known Limitations

- Payment processing is simulated; no real payment gateway is integrated.
- Inventory and fulfillment data are based on the supplied seed dataset.
- Allocation uses a bounded candidate search and is not intended for an unlimited number of fulfillment nodes.
- The frontend is a lightweight demonstration interface.
- Crash recovery and high-concurrency behavior should be evaluated using the separate harness before claiming those scenarios as verified.

## 13. Future Improvements

- Integration with a real payment provider.
- More advanced fulfillment optimization.
- Monitoring and observability for distributed transactions.
- Larger-scale concurrency and fault-injection testing.
- More detailed operational dashboards.
