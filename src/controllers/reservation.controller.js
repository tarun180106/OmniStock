
const {
    createReservation,
    ReservationError
} = require("../services/reservation.service");

const { pool } = require("../config/db");

async function create(req, res, next) {
    try {
        const idempotencyKey =
            req.get("Idempotency-Key") || req.body.idempotencyKey;

        const { items } = req.body;

        if (
            typeof idempotencyKey !== "string" ||
            idempotencyKey.trim().length < 1 ||
            idempotencyKey.length > 150
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid Idempotency-Key is required"
            });
        }

        if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
            return res.status(400).json({
                success: false,
                message: "Items must be a non-empty array with at most 50 entries"
            });
        }

        const seen = new Set();

        for (const item of items) {
            if (
                !item ||
                typeof item.sku !== "string" ||
                item.sku.trim().length === 0 ||
                !Number.isSafeInteger(item.quantity) ||
                item.quantity <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Each item requires a SKU and a positive integer quantity"
                });
            }

            const normalizedSku = item.sku.trim();

            if (seen.has(normalizedSku)) {
                return res.status(400).json({
                    success: false,
                    message: "Duplicate SKUs are not allowed in one request"
                });
            }

            seen.add(normalizedSku);
        }

        const result = await createReservation(
            idempotencyKey.trim(),
            items.map(item => ({
                sku: item.sku.trim(),
                quantity: item.quantity
            }))
        );

        return res.status(result.replayed ? 200 : 201).json({
            success: true,
            replayed: result.replayed,
            reservation: result.reservation
        });

    } catch (error) {
        if (error instanceof ReservationError) {
            return res.status(error.statusCode).json({
                success: false,
                message: error.message
            });
        }

        next(error);
    }
}

async function list(req, res, next) {
    try {
        const result = await pool.query(`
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
            GROUP BY r.id
            ORDER BY r.created_at DESC
            LIMIT 100
        `);

        res.status(200).json({
            success: true,
            count: result.rows.length,
            reservations: result.rows
        });

    } catch (error) {
        next(error);
    }
}

module.exports = {
    create,
    list
};
