const express = require("express");
const router = express.Router();

const { pool } = require("../config/db");

router.get("/", async (req, res) => {
    try {
        await pool.query("SELECT 1");

        res.status(200).json({
            success: true,
            message: "OmniStock API is running",
            database: "CONNECTED",
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        res.status(503).json({
            success: false,
            message: "Database unavailable"
        });
    }
});

module.exports = router;
