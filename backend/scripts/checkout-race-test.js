// Fires many checkouts at the same moment and checks the results.
// Run from the backend folder, with the server running:
//   node scripts/checkout-race-test.js single     -> N buyers each buy 1 x product A
//   node scripts/checkout-race-test.js multi      -> two-product carts, half [A,B] and half [B,A]
// Options (environment variables): BUYERS=50  P95_LIMIT_MS=500  BASE_URL=http://localhost:3001
import "dotenv/config";
import fs from "node:fs";
import prisma from "../lib/prisma.js";

const MODE = process.argv[2] ?? "single";
const BUYERS = Number(process.env.BUYERS ?? 50);
const P95_LIMIT_MS = Number(process.env.P95_LIMIT_MS ?? 500);
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3001";
const ENDPOINT = `${BASE_URL}/api/orders`;

const seed = JSON.parse(fs.readFileSync(new URL("./flashsale.json", import.meta.url), "utf8"));

function cartFor(i) {
  if (MODE === "multi") {
    const a = { productId: seed.productA, quantity: 1 };
    const b = { productId: seed.productB, quantity: 1 };
    return i % 2 === 0 ? [a, b] : [b, a]; // opposite orders to provoke deadlocks
  }
  return [{ productId: seed.productA, quantity: 1 }];
}

async function checkout(i) {
  const started = performance.now();
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: `buyer${i + 1}@test.com`, items: cartFor(i) }),
    });
    await res.text();
    return { status: res.status, ms: performance.now() - started };
  } catch (err) {
    return { status: "network-error", ms: performance.now() - started };
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

async function main() {
  console.log(`Mode: ${MODE} | ${BUYERS} buyers at once | stock ${seed.stock} per product`);

  const results = await Promise.all(Array.from({ length: BUYERS }, (_, i) => checkout(i)));

  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const p95 = percentile(results.map((r) => r.ms), 95);

  const products = await prisma.product.findMany({
    where: { id: { in: [seed.productA, seed.productB] } },
    select: { id: true, name: true, stock: true },
  });
  const sold = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: { productId: { in: [seed.productA, seed.productB] } },
    _sum: { quantity: true },
  });
  const soldOf = (id) => sold.find((s) => s.productId === id)?._sum.quantity ?? 0;

  console.log("\nResponses:", counts);
  console.log(`p95 latency: ${p95.toFixed(0)} ms (limit ${P95_LIMIT_MS} ms)`);

  const checks = [];
  const relevant = MODE === "multi" ? products : products.filter((p) => p.id === seed.productA);
  for (const p of relevant) {
    const units = soldOf(p.id);
    console.log(`${p.name}: units sold ${units}, stock left ${p.stock}`);
    checks.push([`${p.name}: never oversold (sold <= ${seed.stock})`, units <= seed.stock]);
    checks.push([`${p.name}: stock never negative`, p.stock >= 0]);
    checks.push([`${p.name}: sold + left = ${seed.stock}`, units + p.stock === seed.stock]);
  }
  const successes = counts[201] ?? 0;
  checks.push([`Exactly ${seed.stock} checkouts succeeded`, successes === seed.stock]);
  const serverErrors = results.filter((r) => r.status === "network-error" || r.status >= 500).length;
  checks.push(["No 500s, deadlocks or dropped requests", serverErrors === 0]);
  checks.push([`p95 within ${P95_LIMIT_MS} ms`, p95 <= P95_LIMIT_MS]);

  console.log("");
  for (const [label, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  const allPass = checks.every(([, ok]) => ok);
  console.log(`\n${allPass ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED"}`);
  process.exitCode = allPass ? 0 : 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
