const { randomUUID } = require("crypto");
const { pool } = require("../config/db");

class ReservationError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.statusCode = statusCode;
    }
}

// Finds the allocation using the fewest nodes first,
// then the lowest quantity-weighted distance.
function findOptimalAllocation(stocks, requestedQuantity) {
    const candidates = stocks.map(stock => ({
        ...stock,
        available:
            stock.total_stock -
            stock.reserved_stock -
            stock.sold_stock -
            stock.safety_stock,
        distance: Number(stock.distance_km)
    })).filter(stock => stock.available > 0);

    if (candidates.length > 15) {
        throw new ReservationError(
            "Too many fulfilment nodes for exact allocation. Please narrow the candidate set.",
            422
        );
    }

    const totalAvailable = candidates.reduce(
        (sum, stock) => sum + stock.available,
        0
    );

    if (totalAvailable < requestedQuantity) {
        return null;
    }

    // Stable ordering for reproducible tie-breaking.
    candidates.sort((a, b) =>
        a.distance - b.distance ||
        Number(a.node_id) - Number(b.node_id)
    );

    let bestAllocation = null;
    let bestCost = Infinity;
    let bestNodeCount = Infinity;

    function evaluateCombination(selected) {
        const capacity = selected.reduce(
            (sum, stock) => sum + stock.available,
            0
        );

        if (capacity < requestedQuantity) {
            return;
        }

        // Within this selected set, use nearer nodes first.
        const ordered = [...selected].sort((a, b) =>
            a.distance - b.distance ||
            Number(a.node_id) - Number(b.node_id)
        );

        let remaining = requestedQuantity;
        let cost = 0;
        const allocation = [];

        for (const stock of ordered) {
            if (remaining === 0) break;

            const quantity = Math.min(
                stock.available,
                remaining
            );

            if (quantity > 0) {
                allocation.push({
                    stock,
                    quantity
                });

                cost += quantity * stock.distance;
                remaining -= quantity;
            }
        }

        if (remaining > 0) return;

        if (
            selected.length < bestNodeCount ||
            (
                selected.length === bestNodeCount &&
                cost < bestCost
            )
        ) {
            bestNodeCount = selected.length;
            bestCost = cost;
            bestAllocation = allocation;
        }
    }

    function search(startIndex, selected, targetCount) {
        if (selected.length === targetCount) {
            evaluateCombination(selected);
            return;
        }

        const needed = targetCount - selected.length;
        const lastStart = candidates.length - needed;

        for (let i = startIndex; i <= lastStart; i++) {
            selected.push(candidates[i]);
            search(i + 1, selected, targetCount);
            selected.pop();
        }
    }

    // Search smaller combinations first.
    for (let count = 1; count <= candidates.length; count++) {
        bestAllocation = null;
        bestCost = Infinity;
        bestNodeCount = Infinity;

        search(0, [], count);

        if (bestAllocation !== null) {
            return bestAllocation;
        }
    }

    return null;
}

async function getReservation(client, reservationId) {
    const result = await client.query(`
        SELECT
            r.id,
            r.idempotency_key,
            r.status,
            r.expires_at,
            r.created_at,
            COALESCE(
                json_agg(
                    json_build_object(
                        'sku', p.sku,
                        'productName', p.name,
                        'nodeCode', n.node_code,
                        'nodeName', n.node_name,
                        'quantity', ri.quantity
                    )
                ) FILTER (WHERE ri.id IS NOT NULL),
                '[]'::json
            ) AS items
        FROM reservations r
        LEFT JOIN reservation_items ri
            ON ri.reservation_id = r.id
        LEFT JOIN products p ON p.id = ri.product_id
        LEFT JOIN fulfillment_nodes n ON n.id = ri.node_id
        WHERE r.id = $1
        GROUP BY r.id
    `, [reservationId]);

    return result.rows[0];
}

async function createReservation(idempotencyKey, items) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const reservationId = randomUUID();

        const inserted = await client.query(`
            INSERT INTO reservations
                (id, idempotency_key, status, expires_at)
            VALUES
                ($1, $2, 'HELD', NOW() + INTERVAL '5 minutes')
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING id
        `, [reservationId, idempotencyKey]);

        if (inserted.rowCount === 0) {
            const existingResult = await client.query(`
                SELECT id FROM reservations
                WHERE idempotency_key = $1
            `, [idempotencyKey]);

            const existingId = existingResult.rows[0].id;
            const existing = await getReservation(client, existingId);

            const previousItems = existing.items
                .map(item => ({
                    sku: item.sku,
                    quantity: Number(item.quantity)
                }))
                .sort((a, b) => a.sku.localeCompare(b.sku));

            const requestedItems = items
                .map(item => ({
                    sku: item.sku,
                    quantity: item.quantity
                }))
                .sort((a, b) => a.sku.localeCompare(b.sku));

            if (
                JSON.stringify(previousItems) !==
                JSON.stringify(requestedItems)
            ) {
                throw new ReservationError(
                    "Idempotency key was already used with a different order",
                    409
                );
            }

            await client.query("COMMIT");
            return { reservation: existing, replayed: true };
        }

        const sortedItems = [...items].sort((a, b) =>
            a.sku.localeCompare(b.sku)
        );

        for (const item of sortedItems) {
            const productResult = await client.query(
                "SELECT id, sku FROM products WHERE sku = $1",
                [item.sku]
            );

            if (productResult.rowCount === 0) {
                throw new ReservationError(
                    `Product not found: ${item.sku}`,
                    404
                );
            }

            const productId = productResult.rows[0].id;

            // Lock all candidate inventory rows before calculating allocation.
            const stockResult = await client.query(`
                SELECT
                    i.id,
                    i.node_id,
                    i.total_stock,
                    i.reserved_stock,
                    i.sold_stock,
                    i.safety_stock,
                    n.distance_km
                FROM inventory i
                JOIN fulfillment_nodes n ON n.id = i.node_id
                WHERE i.product_id = $1
                  AND (
                    i.total_stock - i.reserved_stock
                    - i.sold_stock - i.safety_stock
                  ) > 0
                ORDER BY n.distance_km ASC, n.id ASC
                FOR UPDATE OF i
            `, [productId]);

            const allocation = findOptimalAllocation(
                stockResult.rows,
                item.quantity
            );

            if (allocation === null) {
                throw new ReservationError(
                    `Insufficient stock for ${item.sku}. Unable to fulfil the requested quantity.`,
                    409
                );
            }

            for (const entry of allocation) {
                const stock = entry.stock;
                const quantity = entry.quantity;

                const updateResult = await client.query(`
                    UPDATE inventory
                    SET reserved_stock = reserved_stock + $1,
                        updated_at = NOW()
                    WHERE id = $2
                      AND total_stock - reserved_stock
                          - sold_stock - safety_stock >= $1
                    RETURNING id
                `, [quantity, stock.id]);

                if (updateResult.rowCount !== 1) {
                    throw new ReservationError(
                        "Stock changed during reservation. Please retry.",
                        409
                    );
                }

                await client.query(`
                    INSERT INTO reservation_items
                        (reservation_id, product_id, node_id, quantity)
                    VALUES ($1, $2, $3, $4)
                `, [
                    reservationId,
                    productId,
                    stock.node_id,
                    quantity
                ]);
            }
        }

        const reservation = await getReservation(
            client,
            reservationId
        );

        await client.query("COMMIT");

        return { reservation, replayed: false };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    createReservation,
    ReservationError,
    findOptimalAllocation
};
