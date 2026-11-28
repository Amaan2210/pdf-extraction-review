// Standard form by field type (design notes B4):
//   date → ISO (YYYY-MM-DD), money → decimal number, percent → number,
//   number → number, string → trimmed with runs of spaces made one space.
//
// Returns null when the value cannot be put in standard form, for example
// a "date" of "next Tuesday".

import { CURRENCY_MARK } from "./currency.js";
import type { FieldType } from "./fields.js";

const LEADING_MARK = new RegExp(`^${CURRENCY_MARK}\\s*`);
const TRAILING_MARK = new RegExp(`\\s*${CURRENCY_MARK}$`);

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

export function standardForm(type: FieldType, value: string): string | null {
  const v = value.replace(/\s+/g, " ").trim();
  if (v === "") return null;
  switch (type) {
    case "string":
      return v;
    case "date":
      return standardDate(v);
    case "money":
      // The currency is kept apart (currency.ts), so "€ 4,224.50" and "4,224.50 EUR" are both 4224.5.
      return standardNumber(v.replace(LEADING_MARK, "").replace(TRAILING_MARK, ""));
    case "percent":
      return standardNumber(v.replace(/\s*%$/, ""));
    case "number":
      return standardNumber(v);
  }
}

/** "5,230.29" → "5230.29", "2,350.00" → "2350". Anything else → null. */
function standardNumber(v: string): string | null {
  const plain = v.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(plain)) return null;
  return String(Number(plain));
}

/** A date in standard form, or null when there is no reading or more than one. */
function standardDate(v: string): string | null {
  const readings = dateReadings(v);
  return readings.length === 1 ? readings[0] : null;
}

/**
 * Every date the text could mean, as YYYY-MM-DD.
 * - "2025-09-14", "March 1, 2025", "1 March 2025" → one reading.
 * - Slash dates: "14/10/2025" and "10/14/2025" → one reading (14 cannot be a
 *   month). "03/04/2025" → two readings, 3 April and 4 March. We never guess
 *   between them.
 * - Anything else, or an impossible date such as February 30 → none.
 */
export function dateReadings(text: string): string[] {
  const v = text.replace(/\s+/g, " ").trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (match) return isoDates([[Number(match[1]), Number(match[2]), Number(match[3])]]);
  if ((match = /^([A-Za-z]+)\.? (\d{1,2}),? (\d{4})$/.exec(v))) {
    return isoDates([[Number(match[3]), monthNumber(match[1]), Number(match[2])]]);
  }
  if ((match = /^(\d{1,2}) ([A-Za-z]+)\.?,? (\d{4})$/.exec(v))) {
    return isoDates([[Number(match[3]), monthNumber(match[2]), Number(match[1])]]);
  }
  if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v))) {
    const [a, b, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return isoDates([
      [y, b, a], // day first: 14/10/2025
      [y, a, b], // month first: 10/14/2025
    ]);
  }
  return [];
}

/** Keep the real dates, as YYYY-MM-DD, without repeats ("05/05/2025" reads one way). */
function isoDates(candidates: [number, number, number][]): string[] {
  const out = new Set<string>();
  for (const [y, m, d] of candidates) {
    const date = new Date(Date.UTC(y, m - 1, d));
    if (m < 1 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) continue;
    out.add(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return [...out];
}

function monthNumber(name: string): number {
  const n = name.toLowerCase();
  // Full names and three-letter short forms ("Sep", "Sept").
  const index = MONTHS.findIndex((full) => full === n || (n.length >= 3 && full.startsWith(n)));
  return index + 1; // 0 when not a month, which standardDate rejects
}
