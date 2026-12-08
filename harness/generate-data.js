
const { Pool } = require("pg");

const pool = new Pool({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || "omnistock",
    user: process.env.DB_USER || "postgres",
    password: process.env.DB_PASSWORD || "omni_local_2026"
});

async function generateData() {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const products = [
            ["HARNESS-PHONE", "Harness Test Phone", 5000000],
            ["HARNESS-LAPTOP", "Harness Test Laptop", 7500000],
            ["HARNESS-HEADPHONE", "Harness Test Headphones", 2500000]
        ];

        for (const product of products) {
            await client.query(
                `INSERT INTO products (sku, name, price_paise)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (sku) DO NOTHING`,
                product
            );
        }

        const nodes = [
            ["HARNESS-BLR", "Harness Bangalore Warehouse", "WAREHOUSE", 5],
            ["HARNESS-CHN", "Harness Chennai Warehouse", "WAREHOUSE", 350],
            ["HARNESS-STORE", "Harness Bangalore Store", "STORE", 2]
        ];

        for (const node of nodes) {
            await client.query(
                `INSERT INTO fulfillment_nodes
                 (node_code, node_name, node_type, distance_km)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (node_code) DO NOTHING`,
                node
            );
        }

        const inventory = [
            ["HARNESS-PHONE", "HARNESS-BLR", 100, 10],
            ["HARNESS-PHONE", "HARNESS-CHN", 100, 10],
            ["HARNESS-PHONE", "HARNESS-STORE", 50, 5],
            ["HARNESS-LAPTOP", "HARNESS-BLR", 100, 10],
            ["HARNESS-LAPTOP", "HARNESS-CHN", 100, 10],
            ["HARNESS-HEADPHONE", "HARNESS-BLR", 100, 10],
            ["HARNESS-HEADPHONE", "HARNESS-STORE", 50, 5]
        ];

        for (const item of inventory) {
            await client.query(
                `INSERT INTO inventory
                 (product_id, node_id, total_stock, reserved_stock,
                  sold_stock, safety_stock)
                 SELECT p.id, n.id, $3, 0, 0, $4
                 FROM products p, fulfillment_nodes n
                 WHERE p.sku = $1 AND n.node_code = $2
                 ON CONFLICT (product_id, node_id) DO NOTHING`,
                item
            );
        }

        await client.query("COMMIT");
        console.log("Harness test data created successfully.");
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Data generation failed:", error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}

generateData();
