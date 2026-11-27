// The checker (design notes B1): at worker start-up and every 10 seconds.
// It reads the truth from Postgres and never trusts Redis.
//
// 1. `extracting` with an expired lease: that worker died. Back to `queued`
//    if it has had fewer than 3 tries, otherwise `failed`.
// 2. `queued`: make sure a note exists. A second note for the same version
//    is ignored by Redis (job id = version id).
//
// Each expiry change is ONE conditional update whose own where-clause checks
// status, lease and try count at the moment it writes (S1). It never reads
// rows first and then updates them by id: a worker could finish in between.

import type { PrismaClient } from "@lomi/db";
import { MAX_TRIES } from "./config.js";

export const GAVE_UP_REASON = `The worker stopped ${MAX_TRIES} times while extracting this version.`;

export type CheckerResult = { requeued: number; gaveUp: number; noted: number };

export async function runChecker(
  prisma: PrismaClient,
  enqueue: (versionId: string) => Promise<void>,
  log: (line: string) => void,
): Promise<CheckerResult> {
  const now = new Date();
  const expired = { status: "extracting" as const, leaseExpiresAt: { lt: now } };

  const requeued = await prisma.documentVersion.updateMany({
    where: { ...expired, tryCount: { lt: MAX_TRIES } },
    data: { status: "queued", claimId: null, leaseExpiresAt: null },
  });
  const gaveUp = await prisma.documentVersion.updateMany({
    where: { ...expired, tryCount: { gte: MAX_TRIES } },
    data: { status: "failed", failureReason: GAVE_UP_REASON, claimId: null, leaseExpiresAt: null },
  });

  const queued = await prisma.documentVersion.findMany({ where: { status: "queued" }, select: { id: true } });
  let noted = 0;
  for (const { id } of queued) {
    try {
      await enqueue(id);
      noted++;
    } catch (error) {
      log(`checker: could not add a note for ${id}: ${(error as Error).message}`);
    }
  }

  if (requeued.count || gaveUp.count) {
    log(`checker: ${requeued.count} expired claim(s) put back to queued, ${gaveUp.count} marked failed`);
  }
  return { requeued: requeued.count, gaveUp: gaveUp.count, noted };
}
