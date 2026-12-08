const express = require("express");

const reservationController = require("../controllers/reservation.controller");
const lifecycleController = require("../controllers/reservation-lifecycle.controller");

const router = express.Router();
router.get("/", reservationController.list);
router.post("/", reservationController.create);

router.post("/:id/confirm", lifecycleController.confirm);
router.post("/:id/release", lifecycleController.release);

module.exports = router;