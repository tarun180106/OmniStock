
const express = require("express");
const router = express.Router();
const { pool } = require("../config/db");

router.get("/", async (req, res, next) => {
    try {
        const result = await pool.query(`
            SELECT id, sku, name
            FROM products
            ORDER BY name
        `);

        res.json({
            success: true,
            products: result.rows
        });
    } catch (error) {
        next(error);
    }
});

module.exports = router;
