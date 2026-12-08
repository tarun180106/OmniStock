
const express = require("express");
const router = express.Router();
const { pool } = require("../config/db");

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                p.id AS product_id,
                p.sku,
                p.name AS product_name,
                p.price_paise,
                n.id AS node_id,
                n.node_code,
                n.node_name,
                n.node_type,
                i.total_stock,
                i.reserved_stock,
                i.sold_stock,
                i.safety_stock,
                (
                    i.total_stock
                    - i.reserved_stock
                    - i.sold_stock
                    - i.safety_stock
                ) AS available_stock
            FROM inventory i
            JOIN products p ON p.id = i.product_id
            JOIN fulfillment_nodes n ON n.id = i.node_id
            ORDER BY p.name, n.distance_km, n.node_name
        `);

        res.status(200).json({
            success: true,
            count: result.rows.length,
            inventory: result.rows
        });

    } catch (error) {
        console.error("Inventory fetch error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to fetch inventory"
        });
    }
});

module.exports = router;
