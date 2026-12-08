const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    max: 40,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000
});

pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error:", error);
});

async function testConnection() {
    const result = await pool.query(
        "SELECT NOW() AS current_time"
    );

    console.log(
        "PostgreSQL connected:",
        result.rows[0].current_time
    );
}

module.exports = {
    pool,
    testConnection
};
