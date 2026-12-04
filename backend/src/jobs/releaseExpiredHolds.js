import prisma from "../../lib/prisma.js";

const CLEANUP_INTERVAL_MS = Number(process.env.CLEANUP_INTERVAL_MS ?? 1000);
const CLEANUP_JOBS = Number(process.env.CLEANUP_JOBS ?? 1);

export async function releaseExpiredHolds() {
  const expiredHolds = await prisma.reservation.findMany({
    where: {
      status: "HELD",
      expiresAt: {
        lt: new Date(),
      },
    },
  });

  for (const hold of expiredHolds) {
    await prisma.reservation.update({
      where: { id: hold.id },
      data: { status: "RELEASED" },
    });

    await prisma.product.update({
      where: { id: hold.productId },
      data: {
        reserved: {
          decrement: hold.quantity,
        },
      },
    });
  }
}

export function startCleanupJobs() {
  for (let i = 0; i < CLEANUP_JOBS; i++) {
    setInterval(() => {
      releaseExpiredHolds().catch((error) => console.error(error));
    }, CLEANUP_INTERVAL_MS);
  }
}
