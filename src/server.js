require("dotenv").config();

const app = require("./app");
const { testConnection, pool } = require("./config/db");
const {
    expireReservations
} = require("./workers/reservation-expiry.worker");
const {
    runCheckoutRecovery
} = require("./workers/checkout-recovery.worker");

const PORT = process.env.PORT || 3000;

async function startServer() {
    try {
        await testConnection();

        app.listen(PORT, () => {
            console.log(`OmniStock server running on port ${PORT}`);
        });

        // Check for expired reservations every 10 seconds.
        setInterval(async () => {
            try {
                await expireReservations();
            } catch (error) {
                console.error("Expiry worker error:", error.message);
            }
        }, 10000);
        // Recover unfinished checkouts every 10 seconds.
        setInterval(async () => {
        try {
            await runCheckoutRecovery();
        } catch (error) {
            console.error("Checkout recovery error:", error.message);
        }
    }, 10000);

    } catch (error) {
        console.error("Failed to start server:", error);
        await pool.end();
        process.exit(1);
    }
}

startServer();
