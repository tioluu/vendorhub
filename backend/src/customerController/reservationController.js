import prisma from "../../lib/prisma.js";

const MAX_PRISMA_INT = 2 ** 31 - 1;

export async function reserve(req, res, next) {
  const { productId, quantity, email } = req.body ?? {};
  const validCount = (value) =>
    Number.isInteger(value) && value > 0 && value <= MAX_PRISMA_INT;

  if (!validCount(productId) || !validCount(quantity) ||
      typeof email !== "string" || !email.trim()) {
    return res.status(400).json({ message: "Provide a product ID, positive quantity and email." });
  }

  try {
    const seconds = Number(process.env.HOLD_SECONDS);
    if (!Number.isInteger(seconds) || seconds <= 0) {
      throw new Error("HOLD_SECONDS must be a positive integer.");
    }

    const reservation = await prisma.$transaction(async (tx) => {
      const changed = await tx.$executeRaw`
        UPDATE "Product" SET "reserved" = "reserved" + ${quantity}
        WHERE "id" = ${productId} AND "stock" - "reserved" >= ${quantity}
      `;
      if (changed === 0) {
        throw Object.assign(new Error("Insufficient available stock."), { status: 409 });
      }

      return tx.reservation.create({
        data: {
          productId, quantity, email: email.trim(),
          expiresAt: new Date(Date.now() + seconds * 1000),
        },
      });
    });
    return res.status(201).json(reservation);
  } catch (error) {
    return next(error);
  }
}

export async function payReservation(req, res, next) {
  const id = Number(req.params.id);

  try {
    const reservation = await prisma.reservation.findUnique({
      where: { id },
      include: { product: true },
    });

    if (!reservation) {
      return res.status(404).json({ message: "Reservation not found." });
    }

    if (reservation.status !== "HELD" || reservation.expiresAt < new Date()) {
      return res.status(410).json({ message: "Reservation has expired or already been processed." });
    }

    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          email: reservation.email,
          status: "PAID",
          storeId: reservation.product.storeId,
          total: reservation.product.price * reservation.quantity,
          items: {
            create: {
              productId: reservation.productId,
              name: reservation.product.name,
              price: reservation.product.price,
              quantity: reservation.quantity,
            },
          },
        },
        include: { items: true },
      });

      await tx.reservation.update({
        where: { id: reservation.id },
        data: {
          status: "PAID",
          orderId: newOrder.id,
        },
      });

      await tx.product.update({
        where: { id: reservation.productId },
        data: {
          stock: { decrement: reservation.quantity },
          reserved: { decrement: reservation.quantity },
        },
      });

      return newOrder;
    });

    return res.status(201).json(order);
  } catch (error) {
    return next(error);
  }
}
