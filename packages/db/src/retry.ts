// Retry (design notes B2): one guarded update `failed` → `queued` on the
// document's newest version, with the try count back to 0. Anything else is
// a no-op. Used by POST /documents/:id/retry; the caller then adds the note.
//
// It takes the document lock first (T1), like an upload, a review and the
// worker's final save. Without it, an upload could land between reading the
// newest version and writing it: an older failed version would go back to
// `queued` beside the new one, and be extracted although nobody can review it.

import type { PrismaClient } from "@prisma/client";

/** Returns the version id that was put back to `queued`, or null when nothing changed. */
export async function requeueFailedVersion(prisma: PrismaClient, documentId: string): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.document.updateMany({ where: { id: documentId }, data: { touchedAt: new Date() } });
    if (locked.count === 0) return null;
    // Read after the lock, so a new version uploaded just before is seen here.
    const newest = await tx.documentVersion.findFirst({
      where: { documentId },
      orderBy: { versionNumber: "desc" },
      select: { id: true },
    });
    if (!newest) return null;
    // The where-clause re-checks `failed` as it writes, so two quick retries
    // change the row once.
    const { count } = await tx.documentVersion.updateMany({
      where: { id: newest.id, status: "failed" },
      data: { status: "queued", tryCount: 0, failureReason: null, claimId: null, leaseExpiresAt: null },
    });
    return count === 1 ? newest.id : null;
  });
}
