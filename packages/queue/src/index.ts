// The extraction queue: the one place that says how a note is written, so
// the API (on upload and retry) and the worker's checker always write it the
// same way (B1).
//
// Redis holds only these notes. Status, tries and results are in Postgres.

import type { Queue } from "bullmq";

export const EXTRACTION_QUEUE = "extraction";

/** A note: "extract this version". */
export type ExtractionJob = { versionId: string };

/**
 * Job id = version id, so a second note for a version that already has one
 * waiting is ignored by Redis. Removed on completion and on failure, so no
 * old job can block a later note for the same version (R2).
 */
export function extractionJobOptions(versionId: string) {
  return { jobId: versionId, removeOnComplete: true, removeOnFail: true } as const;
}

export async function addExtractionJob(queue: Queue, versionId: string): Promise<void> {
  const job: ExtractionJob = { versionId };
  await queue.add("extract", job, extractionJobOptions(versionId));
}
