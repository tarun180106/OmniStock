CREATE TABLE IF NOT EXISTS reservations (
    id UUID PRIMARY KEY,
    idempotency_key VARCHAR(150) UNIQUE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'HELD'
        CHECK (status IN ('HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reservation_items (
    id BIGSERIAL PRIMARY KEY,
    reservation_id UUID NOT NULL REFERENCES reservations(id),
    product_id BIGINT NOT NULL REFERENCES products(id),
    node_id BIGINT NOT NULL REFERENCES fulfillment_nodes(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_reservations_expiry
ON reservations(status, expires_at);

CREATE INDEX IF NOT EXISTS idx_reservation_items_reservation
ON reservation_items(reservation_id);