const request = require("supertest");
const { randomUUID } = require("crypto");

const app = require("../src/app");
const { pool } = require("../src/config/db");
const { expireReservations } = require("../src/workers/reservation-expiry.worker");

const testId = randomUUID().replace(/-/g, "").slice(0, 12);
const testSku = `TEST-OMNI-${testId}`;
const testNodeCode = `TEST-NODE-${testId}`;
const keyPrefix = `TEST-OMNI-${testId}`;

let productId;
let nodeId;

describe("Reservation API integration tests", () => {
    beforeAll(async () => {
        const product = await pool.query(`
            INSERT INTO products (sku, name, price_paise)
            VALUES ($1, 'OmniStock Test Product', 10000)
            RETURNING id
        `, [testSku]);

        productId = product.rows[0].id;

        const node = await pool.query(`
            INSERT INTO fulfillment_nodes
                (node_code, node_name, node_type, distance_km)
            VALUES ($1, 'OmniStock Test Node', 'WAREHOUSE', 1)
            RETURNING id
        `, [testNodeCode]);

        nodeId = node.rows[0].id;

        await pool.query(`
            INSERT INTO inventory
                (product_id, node_id, total_stock,
                 reserved_stock, sold_stock, safety_stock)
            VALUES ($1, $2, 20, 0, 0, 2)
        `, [productId, nodeId]);
    });

    afterAll(async () => {
        const reservations = await pool.query(`
            SELECT id FROM reservations
            WHERE idempotency_key LIKE $1
        `, [`${keyPrefix}-%`]);

        const reservationIds = reservations.rows.map(row => row.id);

        if (reservationIds.length > 0) {
            await pool.query(`
                DELETE FROM reservation_items
                WHERE reservation_id = ANY($1::uuid[])
            `, [reservationIds]);

            await pool.query(`
                DELETE FROM reservations
                WHERE id = ANY($1::uuid[])
            `, [reservationIds]);
        }

        if (productId && nodeId) {
            await pool.query(`
                DELETE FROM inventory
                WHERE product_id = $1 AND node_id = $2
            `, [productId, nodeId]);
        }

        if (productId) {
            await pool.query("DELETE FROM products WHERE id = $1", [productId]);
        }

        if (nodeId) {
            await pool.query("DELETE FROM fulfillment_nodes WHERE id = $1", [nodeId]);
        }

        await pool.end();
    });

    test("creates a reservation and reserves inventory", async () => {
        const response = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", `${keyPrefix}-CREATE`)
            .send({ items: [{ sku: testSku, quantity: 3 }] });

        expect(response.status).toBe(201);
        expect(response.body.success).toBe(true);
        expect(response.body.reservation.status).toBe("HELD");

        const inventory = await pool.query(`
            SELECT reserved_stock FROM inventory
            WHERE product_id = $1 AND node_id = $2
        `, [productId, nodeId]);

        expect(inventory.rows[0].reserved_stock).toBe(3);
    });

    test("replays the same idempotency key without reserving twice", async () => {
        const key = `${keyPrefix}-REPLAY`;

        const first = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", key)
            .send({ items: [{ sku: testSku, quantity: 2 }] });

        const second = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", key)
            .send({ items: [{ sku: testSku, quantity: 2 }] });

        expect(first.status).toBe(201);
        expect(second.status).toBe(200);
        expect(second.body.replayed).toBe(true);

        const inventory = await pool.query(`
            SELECT reserved_stock FROM inventory
            WHERE product_id = $1 AND node_id = $2
        `, [productId, nodeId]);

        expect(inventory.rows[0].reserved_stock).toBe(5);
    });

    test("rejects insufficient stock without partial reservation", async () => {
        const response = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", `${keyPrefix}-INSUFFICIENT`)
            .send({ items: [{ sku: testSku, quantity: 100 }] });

        expect(response.status).toBe(409);
        expect(response.body.success).toBe(false);

        const inventory = await pool.query(`
            SELECT reserved_stock FROM inventory
            WHERE product_id = $1 AND node_id = $2
        `, [productId, nodeId]);

        expect(inventory.rows[0].reserved_stock).toBe(5);
    });

    test("confirms a reservation and moves stock to sold", async () => {
        const created = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", `${keyPrefix}-CONFIRM`)
            .send({ items: [{ sku: testSku, quantity: 2 }] });

        const id = created.body.reservation.id;

        const confirmed = await request(app)
            .post(`/api/reservations/${id}/confirm`);

        expect(confirmed.status).toBe(200);
        expect(confirmed.body.reservation.status).toBe("CONFIRMED");

        const inventory = await pool.query(`
            SELECT reserved_stock, sold_stock FROM inventory
            WHERE product_id = $1 AND node_id = $2
        `, [productId, nodeId]);

        expect(inventory.rows[0].reserved_stock).toBe(5);
        expect(inventory.rows[0].sold_stock).toBe(2);
    });

    test("releases a reservation and restores available stock", async () => {
        const created = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", `${keyPrefix}-RELEASE`)
            .send({ items: [{ sku: testSku, quantity: 2 }] });

        const id = created.body.reservation.id;

        const released = await request(app)
            .post(`/api/reservations/${id}/release`);

        expect(released.status).toBe(200);
        expect(released.body.reservation.status).toBe("RELEASED");

        const inventory = await pool.query(`
            SELECT reserved_stock, sold_stock FROM inventory
            WHERE product_id = $1 AND node_id = $2
        `, [productId, nodeId]);

        expect(inventory.rows[0].reserved_stock).toBe(5);
        expect(inventory.rows[0].sold_stock).toBe(2);
    });

    test("expiry worker releases stock from expired reservations", async () => {
        const created = await request(app)
            .post("/api/reservations")
            .set("Idempotency-Key", `${keyPrefix}-EXPIRY`)
            .send({ items: [{ sku: testSku, quantity: 2 }] });

        const id = created.body.reservation.id;

        await pool.query(`
            UPDATE reservations
            SET expires_at = NOW() - INTERVAL '1 minute'
            WHERE id = $1
        `, [id]);

        const expiredCount = await expireReservations();

        expect(expiredCount).toBeGreaterThanOrEqual(1);

        const reservation = await pool.query(
            "SELECT status FROM reservations WHERE id = $1",
            [id]
        );

        expect(reservation.rows[0].status).toBe("EXPIRED");

        const inventory = await pool.query(`
            SELECT reserved_stock, sold_stock FROM inventory
            WHERE product_id = $1 AND node_id = $2
        `, [productId, nodeId]);

        expect(inventory.rows[0].reserved_stock).toBe(5);
        expect(inventory.rows[0].sold_stock).toBe(2);
    });
});