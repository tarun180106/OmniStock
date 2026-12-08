
-- 1. Stores the progress of every checkout.
CREATE TABLE IF NOT EXISTS checkout_sagas (
    id UUID PRIMARY KEY,
    reservation_id UUID NOT NULL UNIQUE
        REFERENCES reservations(id),
    idempotency_key VARCHAR(150) NOT NULL UNIQUE,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN (
            'PENDING',
            'PROCESSING',
            'PAYMENT_UNKNOWN',
            'COMPLETED',
            'FAILED',
            'COMPENSATING'
        )),
    current_step VARCHAR(40) NOT NULL DEFAULT 'STARTED'
        CHECK (current_step IN (
            'STARTED',
            'PAYMENT_REQUESTED',
            'PAYMENT_CONFIRMED',
            'ORDER_CREATED',
            'INVENTORY_FINALIZED',
            'COMPLETED',
            'COMPENSATION_REQUIRED',
            'COMPENSATED'
        )),
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Stores payment attempts and their outcomes.
CREATE TABLE IF NOT EXISTS payment_attempts (
    id UUID PRIMARY KEY,
    checkout_id UUID NOT NULL
        REFERENCES checkout_sagas(id),
    provider_reference VARCHAR(150) UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN (
            'PENDING',
            'SUCCEEDED',
            'DECLINED',
            'UNKNOWN',
            'REFUNDED'
        )),
    amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Stores completed customer orders.
CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY,
    checkout_id UUID NOT NULL UNIQUE
        REFERENCES checkout_sagas(id),
    reservation_id UUID NOT NULL
        REFERENCES reservations(id),
    status VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED'
        CHECK (status IN ('CONFIRMED', 'CANCELLED')),
    total_amount_paise BIGINT NOT NULL
        CHECK (total_amount_paise >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes help recovery workers find unfinished checkouts.
CREATE INDEX IF NOT EXISTS idx_checkout_sagas_recovery
ON checkout_sagas(status, updated_at);

CREATE INDEX IF NOT EXISTS idx_payment_attempts_checkout
ON payment_attempts(checkout_id);
