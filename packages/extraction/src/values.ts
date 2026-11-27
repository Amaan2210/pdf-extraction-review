// Turn Claude's checked answers into the values to save (design notes B3).

import type { FieldSpec, FieldType } from "./fields.js";
import { findQuote } from "./quote.js";
import type { Answer } from "./reply.js";
import { standardForm } from "./standard.js";

export type GapKind = "not_found" | "quote_not_found";

/** One row for the values table. A gap has value and quote null. */
export type ValueToSave = {
  field: string;
  fieldType: FieldType;
  value: string | null;
  quote: string | null;
  gapKind: GapKind | null;
  gapReason: string | null;
};

export const QUOTE_NOT_FOUND_REASON = "The quote Claude gave was not found word for word in the document.";

/**
 * For each field:
 * - Claude says it is not in the document → gap `not_found`, with Claude's reason.
 * - Claude's quote is not in the text (or is empty) → gap `quote_not_found`.
 *   The value is thrown away, never kept.
 * - Otherwise → the value in standard form, and the quote as it stands in the
 *   text. A value that cannot be put in standard form is kept as Claude wrote
 *   it, trimmed.
 */
export function buildValues(fields: FieldSpec[], answers: Record<string, Answer>, text: string): ValueToSave[] {
  return fields.map(({ field, type }) => {
    const answer = answers[field];
    const base = { field, fieldType: type, value: null, quote: null };
    if (answer.status === "not_found") {
      return { ...base, gapKind: "not_found", gapReason: answer.reason.trim() || "Not found in the document." };
    }
    const passage = findQuote(answer.quote, text);
    if (passage === null) {
      return { ...base, gapKind: "quote_not_found", gapReason: QUOTE_NOT_FOUND_REASON };
    }
    const value = standardForm(type, answer.value) ?? answer.value.trim();
    return { ...base, value, quote: passage, gapKind: null, gapReason: null };
  });
}
