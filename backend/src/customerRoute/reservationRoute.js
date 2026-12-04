import { Router } from "express";
import { reserve, payReservation } from "../customerController/reservationController.js";

const router = Router();
router.post("/", reserve);
router.post("/:id/pay", payReservation);

export default router;
