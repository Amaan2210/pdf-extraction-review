// Turn Claude's checked answers into the values to save (design notes B3).

import type { FieldSpec, FieldType } from "./fields.js";
import { findQuote } from "./quote.js";
import type { Answer } from "./reply.js";
import { ambiguousInQuote, checkValue } from "./check.js";
import { standardForm } from "./standard.js";
import { currencyOf } from "./currency.js";

export type GapKind = "not_found" | "quote_not_found" | "invalid_value";

/**
 * One row for the values table. A gap has value null. Its quote is null too,
 * except for an `invalid_value` gap, which keeps the checked passage so the
 * reviewer can see what the document says.
 */
export type ValueToSave = {
  field: string;
  fieldType: FieldType;
  value: string | null;
  quote: string | null;
  gapKind: GapKind | null;
  gapReason: string | null;
  /** Money only: the currency as the document writes it ("$", "€", "EUR"). Null when it does not say. */
  currency: string | null;
};

export const QUOTE_NOT_FOUND_REASON = "The quote Claude gave was not found word for word in the document.";

/**
 * For each field:
 * - Claude says it is not in the document → gap `not_found`, with Claude's reason.
 * - Claude's quote is not in the text (or is empty) → gap `quote_not_found`.
 *   The value is thrown away, never kept.
 * - Claude's value does not fit the field type (checkValue), for example a
 *   date of "next Tuesday" → gap `invalid_value`. The reason quotes Claude's value.
 * - A date whose quote reads two ways ("03/04/2025"), even when Claude gave
 *   one reading of it → gap `invalid_value`, naming both readings.
 * - Otherwise → the value in standard form, and the quote as it stands in the text.
 *   Money also gets its currency, read from the quote (currency.ts).
 */
export function buildValues(fields: FieldSpec[], answers: Record<string, Answer>, text: string): ValueToSave[] {
  return fields.map(({ field, type }) => {
    const answer = answers[field];
    const base = { field, fieldType: type, value: null, quote: null, currency: null };
    if (answer.status === "not_found") {
      return { ...base, gapKind: "not_found", gapReason: answer.reason.trim() || "Not found in the document." };
    }
    const passage = findQuote(answer.quote, text);
    if (passage === null) {
      return { ...base, gapKind: "quote_not_found", gapReason: QUOTE_NOT_FOUND_REASON };
    }
    const problem = checkValue(type, answer.value);
    if (problem !== null) {
      const reason = `Claude gave "${answer.value.trim()}", which does not fit a ${type} field. ${problem}`;
      return { ...base, quote: passage, gapKind: "invalid_value", gapReason: reason };
    }
    const twoWays = type === "date" ? ambiguousInQuote(answer.value, passage) : null;
    if (twoWays !== null) {
      return { ...base, quote: passage, gapKind: "invalid_value", gapReason: twoWays };
    }
    const value = standardForm(type, answer.value) ?? answer.value.trim();
    const currency = type === "money" ? currencyOf(passage, text) : null;
    return { ...base, value, quote: passage, gapKind: null, gapReason: null, currency };
  });
}
