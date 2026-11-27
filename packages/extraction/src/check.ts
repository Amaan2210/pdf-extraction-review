// Does a value fit its field type? Used on a reviewer's correction before it
// is saved, by the API and the review page alike.
//
// Builds on the standard form (B4): a value that cannot be put in standard
// form does not fit. Money also allows at most 2 decimals, and a number must
// be whole.

import type { FieldType } from "./fields.js";
import { standardForm } from "./standard.js";

const REASONS: Record<FieldType, string> = {
  string: "The value is empty.",
  date: "Not a valid date. Write it like 2025-10-14 or October 14, 2025.",
  money: "Not a valid amount. Write it like 5320.29 or $5,320.29, with at most 2 decimals.",
  percent: "Not a valid percentage. Write it like 4.2 or 4.2%.",
  number: "Not a valid whole number. Write it like 24.",
};

/** Null when the value fits its type; otherwise the reason, in plain words. */
export function checkValue(type: FieldType, value: string): string | null {
  const standard = standardForm(type, value);
  if (standard === null) return REASONS[type];
  if (type === "money" && /\.\d{3,}$/.test(standard)) return REASONS.money;
  if (type === "number" && !/^-?\d+$/.test(standard)) return REASONS.number;
  return null;
}
