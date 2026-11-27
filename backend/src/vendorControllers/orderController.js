import prisma from "../../lib/prisma.js";

const createOrder = async (req, res) => {
  try {
    const { items, email } = req.body;

    if (!Array.isArray(items) || !items.length || !email) {
      return res.status(400).json({
        message: "Items and email are required",
      });
    }

    const orderItems = [];
    let total = 0;
    let storeId;
    const order = await prisma.$transaction(async (tx) => {
      const sorted = [...items].sort((a, b) => a.productId - b.productId)
    // 1. Fetch products and check stock
    for (const item of sorted) {
      const product = await tx.product.findUnique({
        where: { id: item.productId },
      });

      if (!product) {
        throw Object.assign(new Error("Product not found"), {status: 404});
      }

      const updated = await tx.product.updateMany({
        where: {id: item.productId, stock: {gte: item.quantity}},
        data: {stock: {decrement: item.quantity}},
      })
      if (updated.count === 0) throw Object.assign(new Error ("Out of stock"), {status: 409});
      if (storeId === undefined) {
        storeId = product.storeId;
      }

      total += product.price * item.quantity;

      orderItems.push({
        productId: product.id,
        quantity: item.quantity,
        price: product.price,
        name: product.name,
      });
    }

    // 2. Create order and its order items
    return tx.order.create({
      data: {
        email,
        total,
        storeId,
        items: {
          create: orderItems,
        },
      },
      include: {
        items: true,
      },
    });
  });

    // 3. Return the created order
    return res.status(201).json(order);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error(error);

    return res.status(500).json({
      message: "Failed to create order",
    });
  }
};

export { createOrder };