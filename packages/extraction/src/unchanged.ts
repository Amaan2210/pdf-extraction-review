// The "unchanged" rule (design notes B4). No database, no network.
//
// Compare what the LLM extracted in each version, never a reviewer's
// correction (R4). A value is unchanged when its standard form is equal and
// the earlier quote is still in the new text (B3 rule). When in doubt, it is
// changed: a wrong "changed" costs one click, a wrong "unchanged" hides a change.

import type { FieldType } from "./fields.js";
import { findQuote } from "./quote.js";
import { standardForm } from "./standard.js";
import type { GapKind } from "./values.js";

/** What the LLM extracted for one field in one version. */
export type Extracted = {
  value: string | null;
  quote: string | null;
  gapKind: GapKind | null;
  /** Money only. Missing counts as null. */
  currency?: string | null;
};

/** An earlier value, with its review decision if it has one. */
export type Earlier = Extracted & {
  versionNumber: number;
  review: { decision: "approved" | "corrected" } | null;
};

/**
 * Which earlier value to compare against, per field: the most recent one
 * that has a review, else the most recent one. Null when there is none.
 * `earlier` holds the field's values from earlier extracted versions, in any order.
 */
export function pickComparison<T extends Earlier>(earlier: T[]): T | null {
  const newestFirst = [...earlier].sort((a, b) => b.versionNumber - a.versionNumber);
  return newestFirst.find((e) => e.review !== null) ?? newestFirst[0] ?? null;
}

/** Equal after standard form. Strings ignore capitals (S5). Unreadable → not equal. */
export function sameValue(type: FieldType, a: string, b: string): boolean {
  const x = standardForm(type, a);
  const y = standardForm(type, b);
  if (x === null || y === null) return false;
  return type === "string" ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/**
 * Is the new value unchanged from the earlier one?
 * - `not_found` then `not_found` → unchanged.
 * - Any other gap, on either side (`quote_not_found`, `invalid_value`), or a
 *   gap and a value → changed.
 * - Two values → equal after standard form, the same currency, and the
 *   earlier quote is found in the new text (spacing forgiven, capitals not).
 */
export function isUnchanged(type: FieldType, before: Extracted, after: Extracted, afterText: string): boolean {
  if (before.gapKind !== null || after.gapKind !== null) {
    return before.gapKind === "not_found" && after.gapKind === "not_found";
  }
  if (before.value === null || after.value === null || before.quote === null) return false;
  if ((before.currency ?? null) !== (after.currency ?? null)) return false;
  return sameValue(type, before.value, after.value) && findQuote(before.quote, afterText) !== null;
}

/**
 * Does the earlier review carry over to the new value?
 * Only when the values are unchanged and the earlier one had a review.
 * Exception (S3): a value typed into a gap has no quote, so it is no evidence;
 * a gap after it stays pending.
 */
export function carriesOver(type: FieldType, before: Earlier, after: Extracted, afterText: string): boolean {
  if (before.review === null) return false;
  if (before.gapKind !== null && before.review.decision === "corrected") return false;
  return isUnchanged(type, before, after, afterText);
}
