
const { randomUUID, createHash } = require("crypto");
const { pool } = require("../config/db");

function hashNumber(value, suffix) {
    const hash = createHash("sha256")
        .update(value + suffix)
        .digest("hex");

    return parseInt(hash.substring(0, 8), 16) % 100;
}

function getFinalOutcome(paymentId) {
    return hashNumber(paymentId, "result") < 15
        ? "DECLINED"
        : "SUCCEEDED";
}

function shouldTimeout(paymentId) {
    return hashNumber(paymentId, "timeout") < 5;
}

async function requestPayment(checkoutId, amountPaise) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const paymentId = randomUUID();

        await client.query(`
            INSERT INTO payment_attempts (
                id, checkout_id, provider_reference,
                status, amount_paise
            )
            VALUES ($1, $2, $3, 'PENDING', $4)
            ON CONFLICT (checkout_id) DO NOTHING
        `, [paymentId, checkoutId, paymentId, amountPaise]);

        const result = await client.query(`
            SELECT *
            FROM payment_attempts
            WHERE checkout_id = $1
            FOR UPDATE
        `, [checkoutId]);

        let payment = result.rows[0];

        if (payment.status === "PENDING") {
            const outcome = shouldTimeout(payment.id)
                ? "UNKNOWN"
                : getFinalOutcome(payment.id);

            const updated = await client.query(`
                UPDATE payment_attempts
                SET status = $1, updated_at = NOW()
                WHERE id = $2
                RETURNING *
            `, [outcome, payment.id]);

            payment = updated.rows[0];
        }

        await client.query("COMMIT");
        return payment;

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function reconcilePayment(paymentId) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(`
            SELECT *
            FROM payment_attempts
            WHERE id = $1
            FOR UPDATE
        `, [paymentId]);

        if (result.rowCount === 0) {
            throw new Error("Payment attempt not found");
        }

        let payment = result.rows[0];

        if (payment.status === "UNKNOWN") {
            const updated = await client.query(`
                UPDATE payment_attempts
                SET status = $1, updated_at = NOW()
                WHERE id = $2
                RETURNING *
            `, [getFinalOutcome(payment.id), payment.id]);

            payment = updated.rows[0];
        }

        await client.query("COMMIT");
        return payment;

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    requestPayment,
    reconcilePayment
};
