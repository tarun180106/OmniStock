const {
    confirmReservation,
    releaseReservation,
    LifecycleError
} = require("../services/reservation-lifecycle.service");

async function confirm(req, res, next) {
    try {
        const result = await confirmReservation(req.params.id);

        if (result.expired) {
            return res.status(409).json({
                success: false,
                message: "Reservation has expired. Stock has been released.",
                reservation: result.reservation
            });
        }

        return res.status(200).json({
            success: true,
            replayed: result.replayed,
            reservation: result.reservation
        });

    } catch (error) {
        if (error instanceof LifecycleError) {
            return res.status(error.statusCode).json({
                success: false,
                message: error.message
            });
        }

        next(error);
    }
}

async function release(req, res, next) {
    try {
        const result = await releaseReservation(req.params.id);

        return res.status(200).json({
            success: true,
            replayed: result.replayed,
            reservation: result.reservation
        });

    } catch (error) {
        if (error instanceof LifecycleError) {
            return res.status(error.statusCode).json({
                success: false,
                message: error.message
            });
        }

        next(error);
    }
}

module.exports = {
    confirm,
    release
};
