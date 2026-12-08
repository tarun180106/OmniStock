CREATE TABLE IF NOT EXISTS products (
    id BIGSERIAL PRIMARY KEY,
    sku VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    price_paise BIGINT NOT NULL CHECK (price_paise >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fulfillment_nodes (
    id BIGSERIAL PRIMARY KEY,
    node_code VARCHAR(100) NOT NULL UNIQUE,
    node_name VARCHAR(255) NOT NULL,
    node_type VARCHAR(30) NOT NULL
        CHECK (node_type IN ('WAREHOUSE', 'STORE')),
    distance_km NUMERIC(10,2) NOT NULL DEFAULT 0
        CHECK (distance_km >= 0)
);

CREATE TABLE IF NOT EXISTS inventory (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id),
    node_id BIGINT NOT NULL REFERENCES fulfillment_nodes(id),
    total_stock INTEGER NOT NULL CHECK (total_stock >= 0),
    reserved_stock INTEGER NOT NULL DEFAULT 0,
    sold_stock INTEGER NOT NULL DEFAULT 0,
    safety_stock INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE(product_id, node_id),

    CHECK (reserved_stock >= 0),
    CHECK (sold_stock >= 0),
    CHECK (safety_stock >= 0),

    CHECK (
        reserved_stock + sold_stock + safety_stock
        <= total_stock
    )
);

CREATE INDEX IF NOT EXISTS idx_inventory_product
ON inventory(product_id);

CREATE INDEX IF NOT EXISTS idx_inventory_node
ON inventory(node_id);
