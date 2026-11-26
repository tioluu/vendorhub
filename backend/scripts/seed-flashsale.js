// Seeds (or resets) the flash-sale test data.
// Run from the backend folder:  node scripts/seed-flashsale.js
// Safe to run again before every test: it puts stock back and removes old test orders.
import "dotenv/config";
import fs from "node:fs";
import prisma from "../lib/prisma.js";

const STOCK = Number(process.env.FLASH_STOCK ?? 10);

async function main() {
  const vendor = await prisma.vendor.upsert({
    where: { email: "flashsale-vendor@test.com" },
    update: {},
    create: {
      fullName: "Flash Sale Vendor",
      email: "flashsale-vendor@test.com",
      passwordHash: "not-used-for-login",
    },
  });

  const store = await prisma.store.upsert({
    where: { vendorId: vendor.id },
    update: {},
    create: { name: "Flash Sale Store", vendorId: vendor.id, status: "PUBLISHED" },
  });

  // Remove orders from earlier runs so every test starts clean.
  await prisma.orderItem.deleteMany({ where: { order: { storeId: store.id } } });
  await prisma.order.deleteMany({ where: { storeId: store.id } });

  const productA = await prisma.product.upsert({
    where: { storeId_name: { storeId: store.id, name: "Limited Sneaker" } },
    update: { stock: STOCK, trackInventory: true, status: "PUBLISHED" },
    create: {
      name: "Limited Sneaker",
      price: 4500000, // kobo
      stock: STOCK,
      trackInventory: true,
      status: "PUBLISHED",
      storeId: store.id,
    },
  });

  const productB = await prisma.product.upsert({
    where: { storeId_name: { storeId: store.id, name: "Limited Cap" } },
    update: { stock: STOCK, trackInventory: true, status: "PUBLISHED" },
    create: {
      name: "Limited Cap",
      price: 1200000, // kobo
      stock: STOCK,
      trackInventory: true,
      status: "PUBLISHED",
      storeId: store.id,
    },
  });

  const info = { storeId: store.id, productA: productA.id, productB: productB.id, stock: STOCK };
  fs.writeFileSync(new URL("./flashsale.json", import.meta.url), JSON.stringify(info, null, 2));

  console.log(`Seeded store ${store.id}: product A=${productA.id}, product B=${productB.id}, stock=${STOCK} each`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
