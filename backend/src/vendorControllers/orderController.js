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

    // 1. Fetch products and check stock
    for (const item of items) {
      const product = await prisma.product.findUnique({
        where: { id: item.productId },
      });

      if (!product) {
        return res.status(404).json({
          message: "Product not found",
        });
      }

      if (product.stock < item.quantity) {
        return res.status(409).json({
          message: "Out of stock",
        });
      }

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
    const order = await prisma.order.create({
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

    // 3. Decrement product stock
    for (const item of items) {
      await prisma.product.update({
        where: { id: item.productId },
        data: {
          stock: {
            decrement: item.quantity,
          },
        },
      });
    }

    // 4. Return the created order
    return res.status(201).json(order);
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Failed to create order",
    });
  }
};

export { createOrder };