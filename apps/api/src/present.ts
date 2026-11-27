// Turn database rows into the shapes in @lomi/contracts.
//
// Thread 4 fills in `previous` and `lastReviewed` (B4). Until then they are null.

import type { Document as DocumentReply, Progress, Review as ReviewReply, Value } from "@lomi/contracts";
import type { Prisma } from "@lomi/db";

/** What every document reply needs from the database. */
export const documentInclude = {
  versions: {
    orderBy: { versionNumber: "desc" },
    take: 1,
    select: {
      versionNumber: true,
      status: true,
      failureReason: true,
      values: {
        orderBy: { createdAt: "asc" },
        include: {
          review: { include: { carriedFrom: { select: { value: { select: { version: { select: { versionNumber: true } } } } } } } },
        },
      },
    },
  },
} satisfies Prisma.DocumentInclude;

type DocumentRow = Prisma.DocumentGetPayload<{ include: typeof documentInclude }>;
type ValueRow = DocumentRow["versions"][number]["values"][number];

function present(row: ValueRow): Value {
  const review = row.review;
  const reviewReply: ReviewReply | null = review && {
    decision: review.decision,
    correctedValue: review.correctedValue,
    note: review.note,
    carriedOver: review.carriedFromReviewId !== null,
    carriedFromVersion: review.carriedFrom?.value.version.versionNumber ?? null,
    reviewedAt: review.reviewedAt.toISOString(),
  };
  return {
    id: row.id,
    field: row.field,
    fieldType: row.fieldType as Value["fieldType"],
    value: row.value,
    quote: row.quote,
    gapKind: row.gapKind,
    gapReason: row.gapReason,
    state: !review ? "pending" : review.carriedFromReviewId ? "carried_over" : review.decision,
    // The value in effect: the correction if there is one, else the extracted value (B5).
    valueInEffect: review?.decision === "corrected" ? review.correctedValue : row.value,
    review: reviewReply,
    previous: null,
    lastReviewed: null,
  };
}

function progressOf(values: Value[]): Progress {
  const count = (state: Value["state"]) => values.filter((v) => v.state === state).length;
  return {
    pending: count("pending"),
    approved: count("approved"),
    corrected: count("corrected"),
    carriedOver: count("carried_over"),
    total: values.length,
  };
}

/** A document reply. Its status is its newest version's status (D5). */
export function presentDocument(row: DocumentRow, withValues: boolean): DocumentReply {
  const newest = row.versions[0];
  if (!newest) throw new Error(`document ${row.id} has no version`);
  // The newest version is never `superseded`: only an older one can be.
  const status = newest.status === "superseded" ? "failed" : newest.status;
  const values = newest.values.map(present);
  const reply: DocumentReply = {
    id: row.id,
    title: row.title,
    type: row.type as DocumentReply["type"],
    currentVersion: newest.versionNumber,
    status,
    failureReason: newest.failureReason,
    progress: progressOf(values),
  };
  if (withValues) reply.values = values;
  return reply;
}
