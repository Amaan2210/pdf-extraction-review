// Does a value fit its field type? Used on a reviewer's correction before it
// is saved, and on each value Claude extracts.
//
// Builds on the standard form (B4): a value that cannot be put in standard
// form does not fit. Money also allows at most 2 decimals, and a number must
// be whole. A slash date that could be read two ways does not fit either,
// and the reason names both readings.

import type { FieldType } from "./fields.js";
import { dateReadings, standardForm } from "./standard.js";

const REASONS: Record<FieldType, string> = {
  string: "The value is empty.",
  date: "Not a valid date. Write it like 2025-10-14 or October 14, 2025.",
  money: "Not a valid amount. Write it like 5320.29 or $5,320.29, with at most 2 decimals.",
  percent: "Not a valid percentage. Write it like 4.2 or 4.2%.",
  number: "Not a valid whole number. Write it like 24.",
};

/** Null when the value fits its type; otherwise the reason, in plain words. */
export function checkValue(type: FieldType, value: string): string | null {
  if (type === "date") {
    const readings = dateReadings(value);
    if (readings.length > 1) {
      return `The date could be ${readings.map(longDate).join(" or ")}. Write it as YYYY-MM-DD.`;
    }
  }
  const standard = standardForm(type, value);
  if (standard === null) return REASONS[type];
  if (type === "money" && /\.\d{3,}$/.test(standard)) return REASONS.money;
  if (type === "number" && !/^-?\d+$/.test(standard)) return REASONS.number;
  return null;
}

/**
 * Null, unless the quote holds a slash date that reads two ways and Claude's
 * date is one of them. Claude then picked a reading the document does not
 * settle, for example "03/04/2025" returned as 2025-04-03. The reason names
 * both readings.
 */
export function ambiguousInQuote(value: string, quote: string): string | null {
  const chosen = standardForm("date", value);
  if (chosen === null) return null;
  for (const [slash] of quote.matchAll(/(?<!\d)\d{1,2}\/\d{1,2}\/\d{4}(?!\d)/g)) {
    const readings = dateReadings(slash);
    if (readings.length > 1 && readings.includes(chosen)) {
      return `The document says "${slash}", which could be ${readings.map(longDate).join(" or ")}. Type the right date.`;
    }
  }
  return null;
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2025-04-03" → "3 April 2025" */
function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTH_NAMES[m - 1]} ${y}`;
}
