// Request and reply shapes shared by the API and the review page.
// Source: "API shapes" in the design notes. Later threads must not change
// these without telling Amaan.
//
// Each shape is a zod schema (the runtime check) plus a TypeScript type
// taken from it, so the two can never disagree.

import { z } from "zod";

// ---------- Names ----------

/** Document types. Must match the keys of fixtures/expected-fields.json. */
export const DocumentType = z.enum(["invoice", "lease", "market_report"]);
export type DocumentType = z.infer<typeof DocumentType>;

/** Field types used in fixtures/expected-fields.json. */
export const FieldType = z.enum(["string", "date", "money", "number", "percent"]);
export type FieldType = z.infer<typeof FieldType>;

/** A document's status: its newest version's status. */
export const DocumentStatus = z.enum(["queued", "extracting", "extracted", "failed"]);
export type DocumentStatus = z.infer<typeof DocumentStatus>;

/** A version's status. `superseded` appears only in version history (B6). */
export const VersionStatus = z.enum(["queued", "extracting", "extracted", "failed", "superseded"]);
export type VersionStatus = z.infer<typeof VersionStatus>;

/** Where a value stands with the reviewer. */
export const ValueState = z.enum(["pending", "approved", "corrected", "carried_over"]);
export type ValueState = z.infer<typeof ValueState>;

/** Why a value is a gap (B3). Null when there is a value. */
export const GapKind = z.enum(["not_found", "quote_not_found", "invalid_value"]);
export type GapKind = z.infer<typeof GapKind>;

/** A stored review's decision. (The request uses the verbs "approve" and "correct".) */
export const ReviewDecision = z.enum(["approved", "corrected"]);
export type ReviewDecision = z.infer<typeof ReviewDecision>;

// ---------- Parts ----------

/** Dates travel as ISO 8601 strings. */
const IsoDate = z.iso.datetime();

export const Review = z.object({
  decision: ReviewDecision,
  correctedValue: z.string().nullable(),
  /** Money only: the currency typed with the correction. Null means the value's own currency. */
  correctedCurrency: z.string().nullable(),
  note: z.string().nullable(),
  carriedOver: z.boolean(),
  carriedFromVersion: z.number().int().positive().nullable(),
  reviewedAt: IsoDate,
});
export type Review = z.infer<typeof Review>;

/** An earlier version's value, shown beside a pending one (B4, R10). */
export const PriorValue = z.object({
  version: z.number().int().positive(),
  value: z.string().nullable(),
  quote: z.string().nullable(),
  currency: z.string().nullable(),
  review: Review.nullable(),
});
export type PriorValue = z.infer<typeof PriorValue>;

/**
 * One extracted value. `value` is what the LLM extracted (null for a gap);
 * `valueInEffect` is the correction if there is one, else `value` (B5).
 * Values travel as text; the standard form (B4) is only for comparing.
 */
export const Value = z.object({
  id: z.string(),
  field: z.string(),
  fieldType: FieldType,
  value: z.string().nullable(),
  quote: z.string().nullable(),
  gapKind: GapKind.nullable(),
  gapReason: z.string().nullable(),
  /** Money only: the currency as the document writes it ("$", "€", "EUR"). Null when it does not say. */
  currency: z.string().nullable(),
  state: ValueState,
  valueInEffect: z.string().nullable(),
  review: Review.nullable(),
  previous: PriorValue.nullable(),
  lastReviewed: PriorValue.nullable(),
});
export type Value = z.infer<typeof Value>;

export const Progress = z.object({
  pending: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative(),
  corrected: z.number().int().nonnegative(),
  carriedOver: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type Progress = z.infer<typeof Progress>;

/** A document. `values` (its newest version's) is present only on GET /documents/:id. */
export const Document = z.object({
  id: z.string(),
  title: z.string(),
  type: DocumentType,
  currentVersion: z.number().int().positive(),
  status: DocumentStatus,
  failureReason: z.string().nullable(),
  progress: Progress,
  values: z.array(Value).optional(),
});
export type Document = z.infer<typeof Document>;

// ---------- Requests ----------

/** Path params. */
export const IdParams = z.object({ id: z.string().min(1) });
export type IdParams = z.infer<typeof IdParams>;

export const VersionParams = z.object({
  id: z.string().min(1),
  n: z.coerce.number().int().positive(),
});
export type VersionParams = z.infer<typeof VersionParams>;

/** POST /documents: the text fields of the form. The PDF arrives as `file`. */
export const CreateDocumentForm = z.object({
  type: DocumentType,
  title: z.string().trim().min(1).optional(),
});
export type CreateDocumentForm = z.infer<typeof CreateDocumentForm>;

/** POST /documents/:id/versions has only `file`, so it has no text fields to check. */

/** POST /values/:id/review */
export const ReviewRequest = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve") }),
  z.object({
    decision: z.literal("correct"),
    value: z.string().trim().min(1),
    note: z.string().optional(),
  }),
]);
export type ReviewRequest = z.infer<typeof ReviewRequest>;

// ---------- Replies ----------

/** POST /documents → 201. POST /documents/:id/versions → 201, or 200 for the same file. POST /documents/:id/retry. */
export const DocumentReply = Document;
export type DocumentReply = Document;

/** GET /documents: list without values. */
export const DocumentListReply = z.array(Document.omit({ values: true }));
export type DocumentListReply = z.infer<typeof DocumentListReply>;

/** GET /documents/:id: the document with its newest version's values. */
export const DocumentDetailReply = Document.required({ values: true });
export type DocumentDetailReply = z.infer<typeof DocumentDetailReply>;

/** POST /values/:id/review → the value. */
export const ReviewReply = Value;
export type ReviewReply = Value;

/** GET /documents/:id/progress */
export const ProgressReply = Progress;
export type ProgressReply = Progress;

/** GET /documents/:id/versions */
export const VersionSummary = z.object({
  version: z.number().int().positive(),
  status: VersionStatus,
  createdAt: IsoDate,
});
export type VersionSummary = z.infer<typeof VersionSummary>;
export const VersionListReply = z.array(VersionSummary);
export type VersionListReply = z.infer<typeof VersionListReply>;

/** GET /documents/:id/versions/:n: that version's status, values and parsed text. */
export const VersionDetailReply = z.object({
  version: z.number().int().positive(),
  status: VersionStatus,
  values: z.array(Value),
  text: z.string().nullable(),
});
export type VersionDetailReply = z.infer<typeof VersionDetailReply>;

/**
 * GET /health. `ok` (and 200) means Postgres is reachable, so the app works.
 * `redis: false` with `ok: true` means extraction is paused until Redis is back.
 * 503 when Postgres is unreachable.
 */
export const HealthReply = z.object({
  ok: z.boolean(),
  postgres: z.boolean(),
  redis: z.boolean(),
});
export type HealthReply = z.infer<typeof HealthReply>;

/** Any 4xx or 5xx reply, for example the 409 on a review of an old version. */
export const ErrorReply = z.object({ error: z.string() });
export type ErrorReply = z.infer<typeof ErrorReply>;
