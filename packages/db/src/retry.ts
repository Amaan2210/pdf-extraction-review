// Retry (design notes B2): one guarded update `failed` → `queued` on the
// document's newest version, with the try count back to 0. Anything else is
// a no-op. Used by POST /documents/:id/retry; the caller then adds the note.

import type { PrismaClient } from "@prisma/client";

/** Returns the version id that was put back to `queued`, or null when nothing changed. */
export async function requeueFailedVersion(prisma: PrismaClient, documentId: string): Promise<string | null> {
  const newest = await prisma.documentVersion.findFirst({
    where: { documentId },
    orderBy: { versionNumber: "desc" },
    select: { id: true },
  });
  if (!newest) return null;
  // The where-clause re-checks `failed` as it writes, so two quick retries
  // change the row once.
  const { count } = await prisma.documentVersion.updateMany({
    where: { id: newest.id, status: "failed" },
    data: { status: "queued", tryCount: 0, failureReason: null, claimId: null, leaseExpiresAt: null },
  });
  return count === 1 ? newest.id : null;
}
