import "dotenv/config";
import express from "express";
import { errorHandler, notFound } from "./middleware/errorHandlerMiddleware.js";
import authRoutes from "./vendorRoutes/authRoute.js";
import homeRoutes from "./vendorRoutes/homeRoute.js";
import storeRoutes from "./vendorRoutes/storeRoute.js";
import productRoutes from "./vendorRoutes/productRoute.js";
import orderRoutes from "./vendorRoutes/orderRoute.js";
import userRoutes from "./vendorRoutes/userRoute.js";
import categoryRoutes from "./vendorRoutes/categoryRoute.js";
import cartRoutes from "./customerRoute/cartRoute.js";
import reservationRoutes from "./customerRoute/reservationRoute.js";
import { startCleanupJobs } from "./jobs/releaseExpiredHolds.js";

const app = express();

app.use(express.json());
app.use("/api", homeRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/users", userRoutes);
app.use("/api/stores", storeRoutes);
app.use("/api/products", productRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/reservations", reservationRoutes);
app.use("/uploads", express.static("uploads"));
app.use(notFound);
app.use(errorHandler);

const port = process.env.PORT || 3001;

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
  startCleanupJobs();
});
