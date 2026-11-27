import type { DocumentStatus, DocumentType, FieldType, PriorValue, Review, Value, VersionStatus } from "@lomi/contracts";
import { standardForm } from "@lomi/extraction";

// Plain words for what the API sends.

export const typeLabel: Record<DocumentType, string> = {
  invoice: "Invoice",
  lease: "Lease",
  market_report: "Market report",
};

export const statusLabel: Record<DocumentStatus | VersionStatus, string> = {
  queued: "Waiting to extract",
  extracting: "Extracting",
  extracted: "Extracted",
  failed: "Failed",
  superseded: "Replaced by a newer version",
};

const fieldNames: Record<string, string> = {
  average_rent_1br: "Average rent, 1 bedroom",
  year_over_year_rent_growth: "Rent growth, year over year",
  term_months: "Term (months)",
};

/** "total_amount" → "Total amount". */
export function fieldLabel(field: string): string {
  const name = fieldNames[field] ?? field.replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Values travel as text. Show money and percent the way people write them; leave the rest as sent. */
export function showValue(value: string, type: FieldType): string {
  const n = Number(value);
  if (value.trim() === "" || Number.isNaN(n)) return value;
  if (type === "money") return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  if (type === "percent") return `${value}%`;
  return value;
}

/** "approved", "corrected to $5,000.00", or "not reviewed". */
export function describeReview(review: Review | null, type: FieldType): string {
  if (!review) return "not reviewed";
  if (review.decision === "approved") return "approved";
  return `corrected to ${showValue(review.correctedValue ?? "", type)}`;
}

/** One line for an earlier version's value. */
export function describePrior(prior: PriorValue, type: FieldType): string {
  const value = prior.value === null ? "no value" : showValue(prior.value, type);
  return `${value} (${describeReview(prior.review, type)})`;
}

/** Equal after standard form (B4); text ignores capitals (S5). A gap (null) equals only another gap. */
export function sameValue(type: FieldType, a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  const sa = standardForm(type, a) ?? a;
  const sb = standardForm(type, b) ?? b;
  return type === "string" ? sa.toLowerCase() === sb.toLowerCase() : sa === sb;
}

/**
 * The earlier version this value differs from, or null if it matches them.
 * The API fills `previous` on every value that has an earlier version, changed or not,
 * so the page decides "changed" itself.
 */
export function changedSince(v: Value): number | null {
  if (v.previous && !sameValue(v.fieldType, v.value, v.previous.value)) return v.previous.version;
  if (v.lastReviewed && !sameValue(v.fieldType, v.value, v.lastReviewed.value)) return v.lastReviewed.version;
  return null;
}

export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Where a quote sits in the document text, matching any run of spaces or line breaks
 * as one (the same leniency as the quote check, B3). Null if it is not there.
 */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const match = new RegExp(pattern).exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

export type Range = { start: number; end: number };

/**
 * Every place a search text appears in the document text. Capitals are ignored, and any run
 * of spaces or line breaks counts as one, as in `findQuote`.
 */
export function findAll(text: string, query: string): Range[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  return [...text.matchAll(new RegExp(pattern, "gi"))].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
}

export type Piece = { text: string; quote: boolean; hit: boolean };

/** Cut the document text into pieces, each marked as part of the chosen quote, of a search match, both or neither. */
export function pieces(text: string, quote: Range | null, hits: Range[]): Piece[] {
  const ranges = quote ? [quote, ...hits] : hits;
  const cuts = [...new Set([0, text.length, ...ranges.flatMap((r) => [r.start, r.end])])].sort((a, b) => a - b);
  const inside = (r: Range, a: number, b: number) => a >= r.start && b <= r.end;
  const out: Piece[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    out.push({ text: text.slice(a, b), quote: quote !== null && inside(quote, a, b), hit: hits.some((h) => inside(h, a, b)) });
  }
  return out;
}
