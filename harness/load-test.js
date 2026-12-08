
const BASE_URL = process.env.BASE_URL || "http://localhost:3000/api";

const CONCURRENT_REQUESTS = 50;
const SKU = "HARNESS-PHONE";
const QUANTITY = 1;

async function createReservation(index) {
    const reservationKey = `load-reserve-${Date.now()}-${index}`;

    try {
        const response = await fetch(`${BASE_URL}/reservations`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": reservationKey
            },
            body: JSON.stringify({
                items: [{ sku: SKU, quantity: QUANTITY }]
            })
        });

        const data = await response.json();

        if (!response.ok) {
            return {
                success: false,
                stage: "reservation",
                status: response.status,
                body: data
            };
        }

        return {
            success: true,
            reservationId: data.reservation.id,
            index
        };
    } catch (error) {
        return {
            success: false,
            stage: "reservation",
            error: error.message
        };
    }
}

async function checkout(reservationId, index) {
    try {
        const response = await fetch(`${BASE_URL}/checkout`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": `load-checkout-${Date.now()}-${index}`
            },
            body: JSON.stringify({ reservationId })
        });

        const data = await response.json();

        return {
            success: response.ok,
            httpStatus: response.status,
            status: data.status || data.message || "UNKNOWN",
            body: data
        };
    } catch (error) {
        return {
            success: false,
            error: error.message
        };
    }
}

async function runLoadTest() {
    console.log(`Starting ${CONCURRENT_REQUESTS} concurrent reservation requests...`);

    const start = Date.now();

    const reservations = await Promise.all(
        Array.from(
            { length: CONCURRENT_REQUESTS },
            (_, index) => createReservation(index)
        )
    );

    const successful = reservations.filter(item => item.success);
    const failed = reservations.length - successful.length;

    console.log(`Reservations successful: ${successful.length}`);
    console.log(`Reservations unsuccessful: ${failed}`);

    console.log("Starting checkout requests...");

    const checkouts = await Promise.all(
        successful.map(item => checkout(item.reservationId, item.index))
    );

    console.log("\nFirst 5 checkout responses:");

    checkouts.slice(0, 5).forEach((item, index) => {
        console.log(`\nCheckout ${index + 1}:`);
        console.log(JSON.stringify(item, null, 2));
    });

    const completed = checkouts.filter(
        item => item.status === "COMPLETED"
    ).length;

    const unknown = checkouts.filter(
        item => item.status === "PAYMENT_UNKNOWN"
    ).length;

    const unsuccessful = checkouts.length - completed - unknown;

    console.log("\n========== LOAD TEST RESULTS ==========");
    console.log(`Checkouts completed: ${completed}`);
    console.log(`Payment unknown: ${unknown}`);
    console.log(`Other checkout outcomes: ${unsuccessful}`);
    console.log(`Total time: ${Date.now() - start} ms`);
}

runLoadTest();
