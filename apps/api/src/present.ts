// Turn database rows into the shapes in @lomi/contracts.
//
// Every reply loads all of a document's versions with their values and
// reviews (a handful of rows), so `previous` and `lastReviewed` (B4, R10) are
// worked out here, in memory, with the same rule the worker's save used.

import type { Document as DocumentReply, PriorValue, Progress, Review as ReviewReply, Value } from "@lomi/contracts";
import type { Prisma } from "@lomi/db";
import { pickComparison } from "@lomi/extraction";

/** What every document reply needs from the database. */
export const documentInclude = {
  versions: {
    orderBy: { versionNumber: "desc" },
    select: {
      versionNumber: true,
      status: true,
      failureReason: true,
      createdAt: true,
      values: {
        orderBy: { createdAt: "asc" },
        include: {
          review: { include: { carriedFrom: { select: { value: { select: { version: { select: { versionNumber: true } } } } } } } },
        },
      },
    },
  },
} satisfies Prisma.DocumentInclude;

export type DocumentRow = Prisma.DocumentGetPayload<{ include: typeof documentInclude }>;
type VersionRow = DocumentRow["versions"][number];
type ValueRow = VersionRow["values"][number];
type ReviewRow = NonNullable<ValueRow["review"]>;

function presentReview(review: ReviewRow | null): ReviewReply | null {
  return (
    review && {
      decision: review.decision,
      correctedValue: review.correctedValue,
      correctedCurrency: review.correctedCurrency,
      note: review.note,
      carriedOver: review.carriedOver,
      carriedFromVersion: review.carriedFrom?.value.version.versionNumber ?? null,
      reviewedAt: review.reviewedAt.toISOString(),
    }
  );
}

function presentPrior(row: ValueRow, versionNumber: number): PriorValue {
  return { version: versionNumber, value: row.value, quote: row.quote, currency: row.currency, review: presentReview(row.review) };
}

/**
 * The values of one version, each with its state, review, and the earlier
 * values shown beside it:
 * - `previous`: this field in the version just before this one that finished
 *   extracting.
 * - `lastReviewed`: the value the comparison used (the most recent earlier one
 *   with a review, else the most recent), only when it is older than `previous`.
 */
function presentValues(doc: DocumentRow, version: VersionRow): Value[] {
  const earlier = doc.versions.filter((v) => v.status === "extracted" && v.versionNumber < version.versionNumber);
  const previousVersion = earlier[0]; // versions are newest first
  return version.values.map((row) => {
    const review = row.review;
    const sameField = earlier.flatMap((v) =>
      v.values.filter((e) => e.field === row.field).map((e) => ({ ...e, versionNumber: v.versionNumber })),
    );
    const previousRow = previousVersion?.values.find((e) => e.field === row.field);
    const compared = pickComparison(sameField);
    return {
      id: row.id,
      field: row.field,
      fieldType: row.fieldType,
      value: row.value,
      quote: row.quote,
      gapKind: row.gapKind,
      gapReason: row.gapReason,
      currency: row.currency,
      state: !review ? "pending" : review.carriedOver ? "carried_over" : review.decision,
      // The value in effect: the correction if there is one, else the extracted value (B5).
      valueInEffect: review?.decision === "corrected" ? review.correctedValue : row.value,
      review: presentReview(review),
      previous: previousRow ? presentPrior(previousRow, previousVersion.versionNumber) : null,
      lastReviewed:
        compared && previousVersion && compared.versionNumber < previousVersion.versionNumber
          ? presentPrior(compared, compared.versionNumber)
          : null,
    };
  });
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
  const values = presentValues(row, newest);
  const reply: DocumentReply = {
    id: row.id,
    title: row.title,
    type: row.type,
    currentVersion: newest.versionNumber,
    status,
    failureReason: newest.failureReason,
    progress: progressOf(values),
  };
  if (withValues) reply.values = values;
  return reply;
}

/** One version's values, or null when the document has no version with this number. */
export function presentVersionValues(row: DocumentRow, versionNumber: number): Value[] | null {
  const version = row.versions.find((v) => v.versionNumber === versionNumber);
  return version ? presentValues(row, version) : null;
}
