# OmniStock – System Design

## 1. Problem and Design Goals

OmniStock is an omnichannel inventory reservation and checkout engine. It manages inventory distributed across warehouses and retail stores while preventing overselling and protecting safety stock.

The primary design goals are:

- Prevent two concurrent requests from reserving the same available inventory.
- Automatically release reservations after five minutes.
- Make reservation and checkout requests idempotent.
- Handle payment declines and unknown payment outcomes.
- Allocate orders using the fewest fulfillment nodes first, followed by minimum distance.
- Persist checkout progress so interrupted workflows can be recovered.

## 2. Architecture

The application uses a Node.js and Express backend, PostgreSQL for persistent state, and Nginx as a reverse proxy.

```text
                  Client / Frontend
                         |
                         v
                    Nginx Proxy
                         |
              +----------+----------+
              |                     |
              v                     v
         API Replica 1         API Replica 2
              |                     |
              +----------+----------+
                         |
                         v
                    PostgreSQL
                         |
          +--------------+--------------+
          |              |              |
       Inventory     Reservations    Checkout Sagas
                                      |
                                Payment Attempts
                                      |
                                    Orders
```

Both API replicas use the same PostgreSQL database. Background workers in the API processes handle reservation expiry and checkout recovery.

### Main components

- **Reservation service:** Validates cart lines, selects fulfillment nodes and reserves stock.
- **Reservation expiry worker:** Releases inventory belonging to expired holds.
- **Checkout service:** Coordinates payment, reservation finalization, order creation and compensation.
- **Payment service:** Simulates payment success, decline and timeout outcomes.
- **Checkout recovery worker:** Periodically checks unfinished checkout workflows.
- **PostgreSQL:** Stores inventory, reservations, payment attempts, saga state and orders.
- **Nginx:** Distributes incoming requests across API replicas.

## 3. Data Model

The main database entities are:

| Entity | Purpose |
|---|---|
| `products` | Product information and unique SKU |
| `fulfillment_nodes` | Warehouses and stores with distance information |
| `inventory` | Total, reserved, sold and safety stock for each product-node pair |
| `reservations` | Reservation status, idempotency key and expiry |
| `reservation_items` | Product quantities assigned to fulfillment nodes |
| `checkout_sagas` | Persistent checkout status and current processing step |
| `payment_attempts` | Payment amount, provider reference and payment status |
| `orders` | Confirmed customer orders |

The inventory table maintains the following invariant for every product and fulfillment node:

**Reserved stock + Sold stock + Safety stock must never exceed total stock.**

Available stock is calculated as:

`Available = Total - Reserved - Sold - Safety`

Database constraints and conditional updates protect this invariant.

## 4. Consistency Model and Concurrency

PostgreSQL is the source of truth for inventory and checkout state.

### Inventory reservation

Reservation creation runs inside a database transaction. Candidate inventory rows are locked using row-level locking (`FOR UPDATE`). The service calculates availability after accounting for reserved, sold and safety stock, then updates reserved quantities before committing.

This prevents concurrent transactions from reserving the same stock.

The design uses row-level locks on relevant inventory records rather than a single global inventory lock.

### Idempotency

Reservation and checkout requests require an `Idempotency-Key`.

Unique database constraints prevent duplicate records for the same key. Repeated requests with the same key return the previously stored result. Reusing a key with different request data is rejected.

### Checkout coordination

Checkout progress is persisted in `checkout_sagas`. PostgreSQL advisory locks are used to coordinate processing of an individual checkout across API replicas.

## 5. Allocation Strategy

The allocation objective is lexicographic:

1. Minimize the number of fulfillment nodes used.
2. Among allocations using the same number of nodes, minimize total quantity-weighted distance.

Safety stock is excluded when calculating available inventory.

The implementation uses bounded subset enumeration rather than a simple greedy selection. Candidate nodes are considered in subsets, starting with the smallest subset size. For each feasible subset, quantities are assigned while respecting available capacity and distance.

The search is capped at 15 candidate nodes to bound computational cost. This is an intentional trade-off between allocation quality and execution time.

## 6. Checkout Saga and Failure Handling

Checkout is represented as a persistent saga. Its status and current step are stored in PostgreSQL so processing can be inspected and resumed.

The mock payment service supports three outcomes:

- **Success:** Continue checkout processing.
- **Decline:** Release the reservation through a compensation operation.
- **Timeout:** Record an unknown payment state instead of treating it as success or failure. The recovery process reconciles the payment outcome.

| Failure scenario | Handling |
|---|---|
| Reservation expires | Background expiry worker releases reserved stock |
| Duplicate reservation request | Return the existing reservation |
| Payment declined | Compensate by releasing the reservation |
| Payment times out | Persist unknown state and reconcile |
| Duplicate checkout request | Return the existing checkout result |
| API replica terminates | Persisted saga state is available to the recovery process |

The expiry worker must not release reservations that are still associated with active or unknown checkout workflows.

## 7. Deliberate Scope Exclusions and Trade-offs

The following items are intentionally outside the current implementation:

- Real payment gateway integration; payment is simulated.
- Production authentication, authorization and customer management.
- Unlimited fulfillment-node allocation; candidate search is bounded.
- Advanced hot-SKU sharding or dedicated per-SKU queues.
- Production monitoring, distributed tracing and alerting.
- A production-grade cloud deployment.

The current implementation prioritizes transactional correctness, idempotency, bounded allocation and persistent checkout state over production-scale infrastructure.

## 8. Verification and Remaining Work

The current project has passing automated tests and has been manually exercised for reservation creation, checkout success, payment decline compensation, payment timeout reconciliation and checkout replay.

Two API replicas have been started behind Nginx, and API availability was checked after terminating one replica.

However, a crash during an in-progress checkout has not yet been demonstrated. Large-scale concurrent load testing, invariant checking and comparison against a greedy allocation baseline also remain to be completed.

These are important validation steps before claiming full compliance with the assessment's Level 2 requirements.
