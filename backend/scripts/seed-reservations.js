// Seeds (or resets) the reservation test data.
// Run from the backend folder:  node scripts/seed-reservations.js
// Safe to run again before every test: it removes old holds and orders and puts stock back.
// The expiry test also imports seed() to reset between rounds.
import "dotenv/config";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import prisma from "../lib/prisma.js";

const STOCK = Number(process.env.FLASH_STOCK ?? 10);

export async function seed({ quiet = false } = {}) {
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

  // Remove holds and orders from earlier runs so every test starts clean.
  await prisma.reservation.deleteMany({ where: { product: { storeId: store.id } } });
  await prisma.orderItem.deleteMany({ where: { order: { storeId: store.id } } });
  await prisma.order.deleteMany({ where: { storeId: store.id } });

  const product = await prisma.product.upsert({
    where: { storeId_name: { storeId: store.id, name: "Limited Sneaker" } },
    update: { stock: STOCK, reserved: 0, trackInventory: true, status: "PUBLISHED" },
    create: {
      name: "Limited Sneaker",
      price: 4500000, // kobo
      stock: STOCK,
      reserved: 0,
      trackInventory: true,
      status: "PUBLISHED",
      storeId: store.id,
    },
  });

  const info = { storeId: store.id, productA: product.id, stock: STOCK };
  fs.writeFileSync(new URL("./flashsale.json", import.meta.url), JSON.stringify(info, null, 2));

  if (!quiet) console.log(`Seeded store ${store.id}: product ${product.id}, stock ${STOCK}, reserved 0, no holds or orders`);
  return info;
}

// Run directly: node scripts/seed-reservations.js
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
