const { pool } = require("../config/db");

class LifecycleError extends Error {
    constructor(message, statusCode = 409) {
        super(message);
        this.statusCode = statusCode;
    }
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

async function releaseHeldStock(client, reservationId) {
    const itemsResult = await client.query(`
        SELECT product_id, node_id, quantity
        FROM reservation_items
        WHERE reservation_id = $1
        ORDER BY product_id, node_id
    `, [reservationId]);

    for (const item of itemsResult.rows) {
        const result = await client.query(`
            UPDATE inventory
            SET reserved_stock = reserved_stock - $1,
                updated_at = NOW()
            WHERE product_id = $2
              AND node_id = $3
              AND reserved_stock >= $1
            RETURNING id
        `, [item.quantity, item.product_id, item.node_id]);

        if (result.rowCount !== 1) {
            throw new Error(
                "Inventory reservation invariant violated while releasing stock"
            );
        }
    }
}

async function confirmReservation(reservationId) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const locked = await client.query(`
            SELECT id, status, expires_at
            FROM reservations
            WHERE id = $1
            FOR UPDATE
        `, [reservationId]);

        if (locked.rowCount === 0) {
            throw new LifecycleError("Reservation not found", 404);
        }

        const reservation = locked.rows[0];

        if (reservation.status === "CONFIRMED") {
            const existing = await getReservation(client, reservationId);
            await client.query("COMMIT");
            return { reservation: existing, replayed: true };
        }

        if (reservation.status !== "HELD") {
            throw new LifecycleError(
                `Cannot confirm a reservation with status ${reservation.status}`
            );
        }

        if (new Date(reservation.expires_at) <= new Date()) {
            await releaseHeldStock(client, reservationId);

            await client.query(`
                UPDATE reservations
                SET status = 'EXPIRED'
                WHERE id = $1
            `, [reservationId]);

            const expiredReservation = await getReservation(
                client,
                reservationId
            );

            await client.query("COMMIT");

            return {
                reservation: expiredReservation,
                expired: true,
                replayed: false
            };
        }

        const itemsResult = await client.query(`
            SELECT product_id, node_id, quantity
            FROM reservation_items
            WHERE reservation_id = $1
            ORDER BY product_id, node_id
        `, [reservationId]);

        for (const item of itemsResult.rows) {
            const result = await client.query(`
                UPDATE inventory
                SET reserved_stock = reserved_stock - $1,
                    sold_stock = sold_stock + $1,
                    updated_at = NOW()
                WHERE product_id = $2
                  AND node_id = $3
                  AND reserved_stock >= $1
                RETURNING id
            `, [item.quantity, item.product_id, item.node_id]);

            if (result.rowCount !== 1) {
                throw new Error(
                    "Inventory reservation invariant violated while confirming stock"
                );
            }
        }

        await client.query(`
            UPDATE reservations
            SET status = 'CONFIRMED'
            WHERE id = $1
        `, [reservationId]);

        const confirmedReservation = await getReservation(
            client,
            reservationId
        );

        await client.query("COMMIT");

        return {
            reservation: confirmedReservation,
            replayed: false
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function releaseReservation(reservationId) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const locked = await client.query(`
            SELECT id, status, expires_at
            FROM reservations
            WHERE id = $1
            FOR UPDATE
        `, [reservationId]);

        if (locked.rowCount === 0) {
            throw new LifecycleError("Reservation not found", 404);
        }

        const reservation = locked.rows[0];

        if (reservation.status === "RELEASED") {
            const existing = await getReservation(client, reservationId);
            await client.query("COMMIT");
            return { reservation: existing, replayed: true };
        }

        if (reservation.status === "EXPIRED") {
            const existing = await getReservation(client, reservationId);
            await client.query("COMMIT");
            return { reservation: existing, replayed: true };
        }

        if (reservation.status !== "HELD") {
            throw new LifecycleError(
                `Cannot release a reservation with status ${reservation.status}`
            );
        }

        const expired = new Date(reservation.expires_at) <= new Date();

        await releaseHeldStock(client, reservationId);

        const newStatus = expired ? "EXPIRED" : "RELEASED";

        await client.query(`
            UPDATE reservations
            SET status = $1
            WHERE id = $2
        `, [newStatus, reservationId]);

        const updatedReservation = await getReservation(
            client,
            reservationId
        );

        await client.query("COMMIT");

        return {
            reservation: updatedReservation,
            replayed: false
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    confirmReservation,
    releaseReservation,
    LifecycleError
};
