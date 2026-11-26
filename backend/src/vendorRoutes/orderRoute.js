import express from "express";
import { createOrder } from "../vendorControllers/orderController.js";

const router = express.Router();

router.post("/", createOrder);

export default router;
