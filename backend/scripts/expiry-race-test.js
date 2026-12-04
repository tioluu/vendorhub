// Expiry race test for stock reservations.
// Run from the backend folder, with the server running:
//   node scripts/expiry-race-test.js
// Each round: reset the data, 50 buyers reserve at once, half the winners pay straight away,
// the other half pay around the moment their own hold expires, then wait for the cleanup job
// and check that every unit is accounted for exactly once.
// Reads the same .env as the server: HOLD_SECONDS, CLEANUP_INTERVAL_MS, EXPIRY_MODE, PORT.
// Options (environment variables): BUYERS=50  ROUNDS=5  PAY_WINDOW_MS=100  P99_LIMIT_MS=200  BASE_URL=http://localhost:3001
import "dotenv/config";
import prisma from "../lib/prisma.js";
import { seed } from "./seed-reservations.js";

const BUYERS = Number(process.env.BUYERS ?? 50);
const ROUNDS = Number(process.env.ROUNDS ?? 5);
const PAY_WINDOW_MS = Number(process.env.PAY_WINDOW_MS ?? 100);
const P99_LIMIT_MS = Number(process.env.P99_LIMIT_MS ?? 200);
const HOLD_SECONDS = Number(process.env.HOLD_SECONDS ?? 600);
const CLEANUP_INTERVAL_MS = Number(process.env.CLEANUP_INTERVAL_MS ?? 1000);
const EXPIRY_MODE = process.env.EXPIRY_MODE ?? "job";
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${process.env.PORT ?? 3001}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(path, body) {
  const started = performance.now();
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json, ms: performance.now() - started };
  } catch (err) {
    return { status: "network-error", json: {}, ms: performance.now() - started };
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

async function runRound(round) {
  const info = await seed({ quiet: true });
  const latencies = [];
  const counts = {};
  const count = (r) => {
    latencies.push(r.ms);
    counts[r.status] = (counts[r.status] ?? 0) + 1;
  };

  // 1. Every buyer tries to reserve 1 unit at the same moment.
  const reserves = await Promise.all(
    Array.from({ length: BUYERS }, (_, i) =>
      post("/api/reservations", { productId: info.productA, quantity: 1, email: `buyer${i + 1}@test.com` })
    )
  );
  reserves.forEach(count);
  const holds = reserves.filter((r) => r.status === 201).map((r) => r.json);

  // 2. Half the winners pay now; the rest pay around their own expiry time,
  //    spread from PAY_WINDOW_MS before it to PAY_WINDOW_MS after it.
  const late = holds.filter((_, i) => i % 2 === 1);
  const pays = await Promise.all(
    holds.map(async (hold, i) => {
      if (i % 2 === 0) return post(`/api/reservations/${hold.id}/pay`, { email: hold.email });
      const n = late.indexOf(hold);
      const offset = late.length > 1 ? -PAY_WINDOW_MS + (2 * PAY_WINDOW_MS * n) / (late.length - 1) : 0;
      await sleep(Math.max(0, new Date(hold.expiresAt).getTime() + offset - Date.now()));
      return post(`/api/reservations/${hold.id}/pay`, { email: hold.email });
    })
  );
  pays.forEach(count);

  // 3. Let every hold expire and the cleanup job run at least twice.
  await sleep(HOLD_SECONDS * 1000 + CLEANUP_INTERVAL_MS * 2 + 1000);

  // 4. Read what the database says happened.
  const product = await prisma.product.findUnique({ where: { id: info.productA } });
  const sold = await prisma.orderItem.aggregate({ where: { productId: info.productA }, _sum: { quantity: true } });
  const unitsSold = sold._sum.quantity ?? 0;
  const paidHolds = await prisma.reservation.count({ where: { productId: info.productA, status: "PAID" } });
  const releasedAfterSale = await prisma.reservation.count({
    where: { productId: info.productA, status: "RELEASED", orderId: { not: null } },
  });
  const active = await prisma.reservation.aggregate({
    where: { productId: info.productA, status: "HELD", expiresAt: { gt: new Date() } },
    _sum: { quantity: true },
  });
  const activeHeld = active._sum.quantity ?? 0;

  const checks = [
    ["never oversold (sold <= stock)", unitsSold <= info.stock],
    ["sold + left = starting stock", unitsSold + product.stock === info.stock],
    ["every sold unit has a PAID hold", unitsSold === paidHolds],
    ["no hold released after it was paid", releasedAfterSale === 0],
    ["exactly 10 holds granted", holds.length === info.stock],
    ["no 500s or dropped requests", Object.keys(counts).every((s) => s === "201" || s === "409" || s === "410")],
  ];
  if (EXPIRY_MODE === "job") {
    checks.push(["reserved never negative", product.reserved >= 0]);
    checks.push([`reserved = active holds (${activeHeld})`, product.reserved === activeHeld]);
  }

  const failed = checks.filter(([, ok]) => !ok).map(([label]) => label);
  console.log(
    `Round ${round}: holds ${holds.length}, paid ${pays.filter((p) => p.status === 201).length}, ` +
      `expired before paying ${pays.filter((p) => p.status === 410).length} | ` +
      `units sold ${unitsSold}, stock left ${product.stock}` +
      (EXPIRY_MODE === "job" ? `, reserved ${product.reserved}` : "") +
      ` | ${failed.length ? "FAIL: " + failed.join("; ") : "ok"}`
  );
  return { checks, latencies, counts };
}

async function main() {
  console.log(
    `Mode: ${EXPIRY_MODE} | ${BUYERS} buyers, ${ROUNDS} rounds | hold ${HOLD_SECONDS}s, ` +
      `cleanup every ${CLEANUP_INTERVAL_MS} ms | late payers within ±${PAY_WINDOW_MS} ms of expiry\n`
  );
  if (HOLD_SECONDS > 30) console.log("Warning: HOLD_SECONDS is above 30, so each round will be slow. Use HOLD_SECONDS=2 for tests.\n");

  const results = [];
  for (let round = 1; round <= ROUNDS; round++) results.push(await runRound(round));

  const latencies = results.flatMap((r) => r.latencies);
  const counts = {};
  for (const r of results) for (const [s, n] of Object.entries(r.counts)) counts[s] = (counts[s] ?? 0) + n;
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);

  console.log("\nResponses:", counts);
  console.log(`p95 latency: ${p95.toFixed(0)} ms | p99 latency: ${p99.toFixed(0)} ms (limit ${P99_LIMIT_MS} ms, ${latencies.length} requests)`);

  console.log("");
  const labels = results[0].checks.map(([label]) => label);
  const summary = labels.map((label, i) => {
    const failedRounds = results.filter((r) => !r.checks[i][1]).length;
    return [`${label.replace(/\s\(\d+\)$/, "")}${failedRounds ? ` (failed in ${failedRounds} of ${ROUNDS} rounds)` : ""}`, failedRounds === 0];
  });
  summary.push([`p99 within ${P99_LIMIT_MS} ms`, p99 <= P99_LIMIT_MS]);
  for (const [label, ok] of summary) console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  const allPass = summary.every(([, ok]) => ok);
  console.log(`\n${allPass ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED"}`);
  process.exitCode = allPass ? 0 : 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
