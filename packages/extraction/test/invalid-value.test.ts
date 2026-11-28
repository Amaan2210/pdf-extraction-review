// Claude's value must fit its field type, or it becomes an `invalid_value` gap.
// Fed through parseReply, the same path the worker uses (S4).
import { describe, expect, it } from "vitest";
import { buildValues, parseReply, type FieldSpec } from "../src/index.js";

const fields: FieldSpec[] = [
  { field: "due_date", type: "date" },
  { field: "total_amount", type: "money" },
];
const text = "Due Date: next Tuesday\nDue Date (old): 03/04/2025\nTotal Due: $5,230.29\nPaid on 14/10/2025";

function extract(dueDate: { value: string; quote: string }) {
  const raw = JSON.stringify({
    due_date: { status: "found", ...dueDate },
    total_amount: { status: "found", value: "5230.29", quote: "Total Due: $5,230.29" },
  });
  const parsed = parseReply(raw, fields);
  if (!parsed.ok) throw new Error(parsed.error);
  return Object.fromEntries(buildValues(fields, parsed.answers, text).map((v) => [v.field, v]));
}

describe("Claude's value must fit its field type", () => {
  it("turns a date of 'next Tuesday' into an invalid_value gap that keeps the quote", () => {
    const values = extract({ value: "next Tuesday", quote: "Due Date: next Tuesday" });
    expect(values.due_date).toMatchObject({ value: null, quote: "Due Date: next Tuesday", gapKind: "invalid_value" });
    expect(values.due_date.gapReason).toContain('Claude gave "next Tuesday"');
    expect(values.total_amount).toMatchObject({ value: "5230.29", gapKind: null });
  });

  it("names both readings of an ambiguous slash date", () => {
    const values = extract({ value: "03/04/2025", quote: "Due Date (old): 03/04/2025" });
    expect(values.due_date.gapKind).toBe("invalid_value");
    expect(values.due_date.gapReason).toContain("3 April 2025 or 4 March 2025");
  });

  it("refuses a date Claude converted from an ambiguous slash date in its quote", () => {
    const values = extract({ value: "2025-04-03", quote: "Due Date (old): 03/04/2025" });
    expect(values.due_date).toMatchObject({ value: null, quote: "Due Date (old): 03/04/2025", gapKind: "invalid_value" });
    expect(values.due_date.gapReason).toContain('"03/04/2025", which could be 3 April 2025 or 4 March 2025');
  });

  it("refuses the other reading too", () => {
    const values = extract({ value: "March 4, 2025", quote: "Due Date (old): 03/04/2025" });
    expect(values.due_date.gapKind).toBe("invalid_value");
  });

  it("keeps a converted date whose quote reads only one way", () => {
    const values = extract({ value: "2025-10-14", quote: "Paid on 14/10/2025" });
    expect(values.due_date).toMatchObject({ value: "2025-10-14", gapKind: null });
  });

  it("keeps a slash date that reads only one way, in standard form", () => {
    const values = extract({ value: "14/10/2025", quote: "Paid on 14/10/2025" });
    expect(values.due_date).toMatchObject({ value: "2025-10-14", gapKind: null });
  });

  it("still reports a failed quote first, before the type check", () => {
    const values = extract({ value: "next Tuesday", quote: "Due Date: next Wednesday" });
    expect(values.due_date.gapKind).toBe("quote_not_found");
  });
});
