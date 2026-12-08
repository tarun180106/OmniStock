
const express = require("express");
const router = express.Router();
const { pool } = require("../config/db");

router.get("/stats", async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                (SELECT COUNT(*) FROM products) AS total_products,

                COALESCE((
                    SELECT SUM(
                        total_stock - reserved_stock - sold_stock - safety_stock
                    )
                    FROM inventory
                ), 0) AS available_stock,

                (
                    SELECT COUNT(*)
                    FROM reservations
                    WHERE status = 'HELD'
                      AND expires_at > NOW()
                ) AS active_reservations,

                (
                    SELECT COUNT(*)
                    FROM reservations
                    WHERE status = 'CONFIRMED'
                ) AS confirmed_reservations
        `);

        res.status(200).json({
            success: true,
            stats: result.rows[0]
        });

    } catch (error) {
        console.error("Dashboard stats error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to fetch dashboard statistics"
        });
    }
});

module.exports = router;
