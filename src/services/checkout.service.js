
const { randomUUID } = require("crypto");
const { pool } = require("../config/db");
const {
    requestPayment,
    reconcilePayment
} = require("./payment.service");
const {
    releaseReservation
} = require("./reservation-lifecycle.service");

class CheckoutError extends Error {
    constructor(message, statusCode = 409) {
        super(message);
        this.statusCode = statusCode;
    }
}

async function createCheckout(idempotencyKey, reservationId) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const reservationResult = await client.query(`
            SELECT id, status, expires_at
            FROM reservations
            WHERE id = $1
            FOR UPDATE
        `, [reservationId]);

        if (reservationResult.rowCount === 0) {
            throw new CheckoutError("Reservation not found", 404);
        }

        const reservation = reservationResult.rows[0];

        const existing = await client.query(`
            SELECT *
            FROM checkout_sagas
            WHERE idempotency_key = $1
        `, [idempotencyKey]);

        if (existing.rowCount > 0) {
            if (existing.rows[0].reservation_id !== reservationId) {
                throw new CheckoutError(
                    "Idempotency key used for another reservation"
                );
            }

            await client.query("COMMIT");

            return {
                checkout: existing.rows[0],
                replayed: true
            };
        }

        const previous = await client.query(`
            SELECT id
            FROM checkout_sagas
            WHERE reservation_id = $1
        `, [reservationId]);

        if (previous.rowCount > 0) {
            throw new CheckoutError(
                "This reservation already has a checkout"
            );
        }

        if (reservation.status !== "HELD") {
            throw new CheckoutError(
                `Reservation is ${reservation.status}, not HELD`
            );
        }

        if (new Date(reservation.expires_at) <= new Date()) {
            throw new CheckoutError("Reservation has expired");
        }

        const amountResult = await client.query(`
            SELECT COALESCE(
                SUM(ri.quantity * p.price_paise), 0
            ) AS total
            FROM reservation_items ri
            JOIN products p ON p.id = ri.product_id
            WHERE ri.reservation_id = $1
        `, [reservationId]);

        const amountPaise = amountResult.rows[0].total;

        if (BigInt(amountPaise) <= 0n) {
            throw new CheckoutError("Invalid checkout amount");
        }

        const checkoutId = randomUUID();

        const inserted = await client.query(`
            INSERT INTO checkout_sagas (
                id, reservation_id, idempotency_key,
                status, current_step
            )
            VALUES ($1, $2, $3, 'PROCESSING', 'PAYMENT_REQUESTED')
            RETURNING *
        `, [checkoutId, reservationId, idempotencyKey]);

        await client.query("COMMIT");

        return {
            checkout: inserted.rows[0],
            amountPaise,
            replayed: false
        };

    } catch (error) {
        await client.query("ROLLBACK");

        if (error.code === "23505") {
            throw new CheckoutError(
                "This reservation or idempotency key already has a checkout"
            );
        }

        throw error;
    } finally {
        client.release();
    }
}

async function finalizeCheckout(checkoutId) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const sagaResult = await client.query(`
            SELECT *
            FROM checkout_sagas
            WHERE id = $1
            FOR UPDATE
        `, [checkoutId]);

        if (sagaResult.rowCount === 0) {
            throw new CheckoutError("Checkout not found", 404);
        }

        const saga = sagaResult.rows[0];

        if (saga.status === "COMPLETED") {
            const order = await client.query(
                "SELECT * FROM orders WHERE checkout_id = $1",
                [checkoutId]
            );

            await client.query("COMMIT");
            return order.rows[0];
        }

        const payment = await client.query(`
            SELECT status
            FROM payment_attempts
            WHERE checkout_id = $1
            FOR UPDATE
        `, [checkoutId]);

        if (
            payment.rowCount === 0 ||
            payment.rows[0].status !== "SUCCEEDED"
        ) {
            throw new CheckoutError(
                "Cannot finalize without successful payment"
            );
        }

        const reservationResult = await client.query(`
            SELECT *
            FROM reservations
            WHERE id = $1
            FOR UPDATE
        `, [saga.reservation_id]);

        const reservation = reservationResult.rows[0];

        if (
            reservation.status !== "HELD" ||
            new Date(reservation.expires_at) <= new Date()
        ) {
            throw new CheckoutError(
                "Reservation is no longer available"
            );
        }

        const items = await client.query(`
            SELECT product_id, node_id, quantity
            FROM reservation_items
            WHERE reservation_id = $1
            ORDER BY product_id, node_id
        `, [saga.reservation_id]);

        for (const item of items.rows) {
            const updated = await client.query(`
                UPDATE inventory
                SET reserved_stock = reserved_stock - $1,
                    sold_stock = sold_stock + $1,
                    updated_at = NOW()
                WHERE product_id = $2
                  AND node_id = $3
                  AND reserved_stock >= $1
                RETURNING id
            `, [
                item.quantity,
                item.product_id,
                item.node_id
            ]);

            if (updated.rowCount !== 1) {
                throw new Error(
                    "Inventory invariant violated during checkout"
                );
            }
        }

        await client.query(`
            UPDATE reservations
            SET status = 'CONFIRMED'
            WHERE id = $1
        `, [saga.reservation_id]);

        const amount = await client.query(`
            SELECT amount_paise
            FROM payment_attempts
            WHERE checkout_id = $1
        `, [checkoutId]);

        const orderId = randomUUID();

        const order = await client.query(`
            INSERT INTO orders (
                id, checkout_id, reservation_id,
                status, total_amount_paise
            )
            VALUES ($1, $2, $3, 'CONFIRMED', $4)
            RETURNING *
        `, [
            orderId,
            checkoutId,
            saga.reservation_id,
            amount.rows[0].amount_paise
        ]);

        await client.query(`
            UPDATE checkout_sagas
            SET status = 'COMPLETED',
                current_step = 'COMPLETED',
                updated_at = NOW()
            WHERE id = $1
        `, [checkoutId]);

        await client.query("COMMIT");
        return order.rows[0];

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function compensateCheckout(checkoutId, reservationId) {
    await pool.query(`
        UPDATE checkout_sagas
        SET status = 'COMPENSATING',
            current_step = 'COMPENSATION_REQUIRED',
            updated_at = NOW()
        WHERE id = $1
          AND status <> 'COMPLETED'
    `, [checkoutId]);

    await releaseReservation(reservationId);

    await pool.query(`
        UPDATE checkout_sagas
        SET status = 'FAILED',
            current_step = 'COMPENSATED',
            last_error = 'Payment declined',
            updated_at = NOW()
        WHERE id = $1
    `, [checkoutId]);
}

async function processCheckoutUnlocked(checkoutId, reconcileUnknown = false) {
    const sagaResult = await pool.query(`
        SELECT *
        FROM checkout_sagas
        WHERE id = $1
    `, [checkoutId]);

    if (sagaResult.rowCount === 0) {
        throw new CheckoutError("Checkout not found", 404);
    }

    const saga = sagaResult.rows[0];

    if (saga.status === "COMPLETED") {
        const order = await pool.query(
            "SELECT * FROM orders WHERE checkout_id = $1",
            [checkoutId]
        );

        return {
            status: "COMPLETED",
            order: order.rows[0]
        };
    }

    if (saga.status === "FAILED") {
        return { status: "FAILED" };
    }

    const amountResult = await pool.query(`
        SELECT COALESCE(SUM(ri.quantity * p.price_paise), 0) AS total
        FROM reservation_items ri
        JOIN products p ON p.id = ri.product_id
        WHERE ri.reservation_id = $1
    `, [saga.reservation_id]);

    let paymentResult = await pool.query(`
        SELECT *
        FROM payment_attempts
        WHERE checkout_id = $1
    `, [checkoutId]);

    let payment;

    if (paymentResult.rowCount === 0) {
        payment = await requestPayment(
            checkoutId,
            amountResult.rows[0].total
        );
    } else {
        payment = paymentResult.rows[0];

        if (payment.status === "UNKNOWN" && reconcileUnknown) {
            payment = await reconcilePayment(payment.id);
        }
    }

    if (payment.status === "UNKNOWN") {
        await pool.query(`
            UPDATE checkout_sagas
            SET status = 'PAYMENT_UNKNOWN',
                current_step = 'PAYMENT_REQUESTED',
                updated_at = NOW()
            WHERE id = $1
              AND status <> 'COMPLETED'
        `, [checkoutId]);

        return { status: "PAYMENT_UNKNOWN" };
    }

    if (payment.status === "DECLINED") {
        await compensateCheckout(
            checkoutId,
            saga.reservation_id
        );

        return { status: "FAILED", reason: "PAYMENT_DECLINED" };
    }

    if (payment.status === "SUCCEEDED") {
        await pool.query(`
            UPDATE checkout_sagas
            SET status = 'PROCESSING',
                current_step = 'PAYMENT_CONFIRMED',
                updated_at = NOW()
            WHERE id = $1
              AND status <> 'COMPLETED'
        `, [checkoutId]);

        const order = await finalizeCheckout(checkoutId);

        return {
            status: "COMPLETED",
            order
        };
    }

    throw new CheckoutError("Unexpected payment state");
}
async function processCheckout(checkoutId, reconcileUnknown = false) {
    const client = await pool.connect();

    let lockAcquired = false;

    try {
        const result = await client.query(
            `SELECT pg_try_advisory_lock(
                hashtextextended($1, 0)
            ) AS locked`,
            [checkoutId]
        );

        lockAcquired = result.rows[0].locked;

        if (!lockAcquired) {
            return {
                status: "IN_PROGRESS"
            };
        }

        return await processCheckoutUnlocked(
            checkoutId,
            reconcileUnknown
        );

    } finally {
        if (lockAcquired) {
            await client.query(
                `SELECT pg_advisory_unlock(
                    hashtextextended($1, 0)
                )`,
                [checkoutId]
            );
        }

        client.release();
    }
}

async function checkoutReservation(idempotencyKey, reservationId) {
    const created = await createCheckout(
        idempotencyKey,
        reservationId
    );

    const result = await processCheckout(
        created.checkout.id,
        created.replayed
    );

    return {
        ...result,
        checkoutId: created.checkout.id,
        replayed: created.replayed
    };
}

async function recoverCheckoutSagas() {
    const result = await pool.query(`
        SELECT id
        FROM checkout_sagas
        WHERE status IN (
            'PROCESSING',
            'PAYMENT_UNKNOWN',
            'COMPENSATING'
        )
        ORDER BY updated_at
        LIMIT 50
    `);

    for (const saga of result.rows) {
        try {
            await processCheckout(saga.id, true);
        } catch (error) {
            console.error(
                "Checkout recovery failed:",
                saga.id,
                error.message
            );
        }
    }

    return result.rowCount;
}

module.exports = {
    checkoutReservation,
    recoverCheckoutSagas,
    CheckoutError
};
