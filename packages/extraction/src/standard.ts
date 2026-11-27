// Standard form by field type (design notes B4):
//   date → ISO (YYYY-MM-DD), money → decimal number, percent → number,
//   number → number, string → trimmed with runs of spaces made one space.
//
// Returns null when the value cannot be put in standard form, for example
// a "date" of "next Tuesday".

import type { FieldType } from "./fields.js";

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
      return standardNumber(v.replace(/^(USD|US\$|\$)\s*/i, "").replace(/\s*(USD)$/i, ""));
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

/** "2025-09-14", "March 1, 2025" or "1 March 2025" → "2025-03-01". Anything else → null. */
function standardDate(v: string): string | null {
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^([A-Za-z]+)\.? (\d{1,2}),? (\d{4})$/.exec(v))) {
    [y, m, d] = [Number(match[3]), monthNumber(match[1]), Number(match[2])];
  } else if ((match = /^(\d{1,2}) ([A-Za-z]+)\.?,? (\d{4})$/.exec(v))) {
    [y, m, d] = [Number(match[3]), monthNumber(match[2]), Number(match[1])];
  } else {
    return null;
  }
  // Reject impossible dates such as February 30.
  const date = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function monthNumber(name: string): number {
  const n = name.toLowerCase();
  // Full names and three-letter short forms ("Sep", "Sept").
  const index = MONTHS.findIndex((full) => full === n || (n.length >= 3 && full.startsWith(n)));
  return index + 1; // 0 when not a month, which standardDate rejects
}
