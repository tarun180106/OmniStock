const { pool } = require("../config/db");

async function expireReservations() {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const expired = await client.query(`
    SELECT r.id
    FROM reservations r
    WHERE r.status = 'HELD'
      AND r.expires_at <= NOW()
      AND NOT EXISTS (
          SELECT 1
          FROM checkout_sagas cs
          WHERE cs.reservation_id = r.id
            AND cs.status IN (
                'PENDING',
                'PROCESSING',
                'PAYMENT_UNKNOWN',
                'COMPENSATING'
            )
      )
    ORDER BY r.expires_at
    LIMIT 50
    FOR UPDATE OF r SKIP LOCKED
`);

        for (const reservation of expired.rows) {
            const items = await client.query(`
                SELECT product_id, node_id, quantity
                FROM reservation_items
                WHERE reservation_id = $1
                ORDER BY product_id, node_id
            `, [reservation.id]);

            for (const item of items.rows) {
                const result = await client.query(`
                    UPDATE inventory
                    SET reserved_stock = reserved_stock - $1,
                        updated_at = NOW()
                    WHERE product_id = $2
                      AND node_id = $3
                      AND reserved_stock >= $1
                    RETURNING id
                `, [
                    item.quantity,
                    item.product_id,
                    item.node_id
                ]);

                if (result.rowCount !== 1) {
                    throw new Error(
                        "Inventory invariant violated during expiry"
                    );
                }
            }

            await client.query(`
                UPDATE reservations
                SET status = 'EXPIRED'
                WHERE id = $1
            `, [reservation.id]);
        }

        await client.query("COMMIT");

        if (expired.rowCount > 0) {
            console.log(
                `Expired ${expired.rowCount} reservation(s)`
            );
        }

        return expired.rowCount;

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Reservation expiry worker failed:", error);
        throw error;
    } finally {
        client.release();
    }
}

module.exports = { expireReservations };
