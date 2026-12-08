
const {
    checkoutReservation
} = require("../services/checkout.service");

async function checkout(req, res) {
    try {
        const idempotencyKey = req.get("Idempotency-Key");

        if (!idempotencyKey) {
            return res.status(400).json({
                success: false,
                message: "Idempotency-Key header is required"
            });
        }

        const { reservationId } = req.body;

        if (!reservationId) {
            return res.status(400).json({
                success: false,
                message: "reservationId is required"
            });
        }

        const result = await checkoutReservation(
            idempotencyKey,
            reservationId
        );

        return res.status(200).json({
            success: true,
            ...result
        });

    } catch (error) {
        console.error("Checkout error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || "Checkout failed"
        });
    }
}

module.exports = { checkout };
