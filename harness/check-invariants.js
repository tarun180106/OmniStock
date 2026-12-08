
const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || "omnistock",
    user: process.env.DB_USER || "postgres",
    password: process.env.DB_PASSWORD || "omni_local_2026"
});

async function checkInvariants() {
    try {
        const result = await pool.query(`
            SELECT
                p.sku,
                n.node_code,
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
            ORDER BY p.sku, n.node_code
        `);

        let failed = 0;

        console.log("\n========== INVENTORY INVARIANT CHECK ==========\n");

        for (const row of result.rows) {
            const total = Number(row.total_stock);
            const reserved = Number(row.reserved_stock);
            const sold = Number(row.sold_stock);
            const safety = Number(row.safety_stock);
            const available = Number(row.available_stock);

            const valid =
                total === reserved + sold + safety + available &&
                reserved >= 0 &&
                sold >= 0 &&
                available >= 0 &&
                safety >= 0;

            if (!valid) {
                failed++;
            }

            console.log(
                `${row.sku} | ${row.node_code} | ` +
                `Available: ${available} | ` +
                `Reserved: ${reserved} | ` +
                `Sold: ${sold} | ` +
                `Safety: ${safety} | ` +
                `${valid ? "PASS" : "FAIL"}`
            );
        }

        console.log("\n==============================================");
        console.log(`Inventory records checked: ${result.rowCount}`);
        console.log(`Failed records: ${failed}`);

        if (failed === 0) {
            console.log("RESULT: ALL INVENTORY INVARIANTS PASSED");
        } else {
            console.error("RESULT: INVENTORY INVARIANT VIOLATION FOUND");
            process.exitCode = 1;
        }

    } catch (error) {
        console.error("Invariant check failed:", error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

checkInvariants();
