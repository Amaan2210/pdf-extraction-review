// The worker's writes to a version (design notes B1, T1).
//
// Only the claim starts from `queued`. Every later write requires
// status `extracting` AND this worker's claim id. Zero rows changed means
// this worker lost the job: it stops and writes nothing more.

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@lomi/db";
import type { ValueToSave } from "@lomi/extraction";

/** This worker no longer owns the version. Stop, write nothing. */
export class LostClaimError extends Error {
  constructor(versionId: string) {
    super(`lost the claim on version ${versionId}`);
  }
}

export type Claim = { versionId: string; claimId: string; claimedAt: number };

const mine = (claim: Claim) => ({ id: claim.versionId, status: "extracting" as const, claimId: claim.claimId });

/**
 * One guarded update, only from `queued`: set `extracting`, a fresh claim id,
 * a lease, and add one to the try count. Null when no row changed (someone
 * else has it, or it is already done).
 */
export async function claimVersion(prisma: PrismaClient, versionId: string, leaseMs: number): Promise<Claim | null> {
  const claim = { versionId, claimId: randomUUID(), claimedAt: Date.now() };
  const { count } = await prisma.documentVersion.updateMany({
    where: { id: versionId, status: "queued" },
    data: {
      status: "extracting",
      claimId: claim.claimId,
      leaseExpiresAt: new Date(claim.claimedAt + leaseMs),
      tryCount: { increment: 1 },
      failureReason: null,
    },
  });
  return count === 1 ? claim : null;
}

/** Push "alive until" forward. False when the claim is no longer ours. */
export async function renewLease(prisma: PrismaClient, claim: Claim, leaseMs: number): Promise<boolean> {
  const { count } = await prisma.documentVersion.updateMany({
    where: mine(claim),
    data: { leaseExpiresAt: new Date(Date.now() + leaseMs) },
  });
  return count === 1;
}

/** Save the parsed text on the version (C6). */
export async function saveText(prisma: PrismaClient, claim: Claim, text: string): Promise<void> {
  const { count } = await prisma.documentVersion.updateMany({ where: mine(claim), data: { text } });
  if (count !== 1) throw new LostClaimError(claim.versionId);
}

/**
 * The final save: the values and status `extracted`, all or nothing.
 *
 * 1. Take the document lock (T1): touch the document row, so a review or a
 *    new-version upload for this document waits until we are done.
 * 2. The guarded finish. If it changes no row, throw: the whole save is
 *    rolled back and nothing is written.
 * 3. Write the values.
 *
 * Thread 4 adds carry-over of earlier reviews here, after step 2.
 */
export async function saveExtractionResult(
  prisma: PrismaClient,
  claim: Claim,
  documentId: string,
  values: ValueToSave[],
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.document.update({ where: { id: documentId }, data: { touchedAt: new Date() } });

    const { count } = await tx.documentVersion.updateMany({
      where: mine(claim),
      data: { status: "extracted", leaseExpiresAt: null, failureReason: null },
    });
    if (count !== 1) throw new LostClaimError(claim.versionId);

    await tx.extractedValue.createMany({
      data: values.map((v) => ({ ...v, versionId: claim.versionId })),
    });
  });
}

/** Finish the try as `failed` with the reason. False when the claim was no longer ours. */
export async function failVersion(prisma: PrismaClient, claim: Claim, reason: string): Promise<boolean> {
  const { count } = await prisma.documentVersion.updateMany({
    where: mine(claim),
    data: { status: "failed", failureReason: reason, leaseExpiresAt: null },
  });
  return count === 1;
}
