
const { randomUUID, createHash } = require("crypto");
const { pool } = require("../config/db");

function getHashNumber(value, suffix) {
    const hash = createHash("sha256")
        .update(value + suffix)
        .digest("hex");

    return parseInt(hash.substring(0, 8), 16) % 100;
}

// The actual provider result: 15% decline, 85% success.
function getFinalPaymentOutcome(paymentId) {
    return getHashNumber(paymentId, "result") < 15
        ? "DECLINED"
        : "SUCCEEDED";
}

// Simulate a timeout independently of the actual payment result.
function shouldTimeout(paymentId) {
    return getHashNumber(paymentId, "timeout") < 5;
}

async function requestPayment(checkoutId, amountPaise) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        let result = await client.query(`
            SELECT *
            FROM payment_attempts
            WHERE checkout_id = $1
            ORDER BY created_at
            LIMIT 1
            FOR UPDATE
        `, [checkoutId]);

        let payment;

        if (result.rowCount > 0) {
            payment = result.rows[0];
        } else {
            const paymentId = randomUUID();

            result = await client.query(`
                INSERT INTO payment_attempts (
                    id,
                    checkout_id,
                    provider_reference,
                    status,
                    amount_paise
                )
                VALUES ($1, $2, $3, 'PENDING', $4)
                RETURNING *
            `, [paymentId, checkoutId, paymentId, amountPaise]);

            payment = result.rows[0];
        }

        if (payment.status === "PENDING") {
            const outcome = shouldTimeout(payment.id)
                ? "UNKNOWN"
                : getFinalPaymentOutcome(payment.id);

            result = await client.query(`
                UPDATE payment_attempts
                SET status = $1,
                    updated_at = NOW()
                WHERE id = $2
                RETURNING *
            `, [outcome, payment.id]);

            payment = result.rows[0];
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
            const outcome = getFinalPaymentOutcome(payment.id);

            const updated = await client.query(`
                UPDATE payment_attempts
                SET status = $1,
                    updated_at = NOW()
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

module.exports = {
    requestPayment,
    reconcilePayment
};
