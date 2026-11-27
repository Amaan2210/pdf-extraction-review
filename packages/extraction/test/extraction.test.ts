import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildPrompt,
  buildReplySchema,
  buildValues,
  fieldsFor,
  findQuote,
  parseReply,
  standardForm,
  type ExpectedFields,
} from "../src/index.js";

const expected = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/expected-fields.json", import.meta.url)), "utf8"),
) as ExpectedFields;
const invoiceFields = fieldsFor(expected, "invoice");

const invoiceText = `MERIDIAN OFFICE SUPPLIES LLC
482 Commerce Way, Suite 210
INVOICE
Invoice Number: INV-2025-0847
Issue Date: 2025-09-14
Due Date: 2025-10-14
Total Due: $5,230.29
`;

const goodReply = {
  invoice_number: { status: "found", value: "INV-2025-0847", quote: "Invoice Number: INV-2025-0847" },
  issue_date: { status: "found", value: "2025-09-14", quote: "Issue Date: 2025-09-14" },
  due_date: { status: "found", value: "2025-10-14", quote: "Due Date: 2025-10-14" },
  vendor_name: { status: "found", value: "MERIDIAN OFFICE SUPPLIES LLC", quote: "MERIDIAN OFFICE SUPPLIES LLC" },
  total_amount: { status: "found", value: "5230.29", quote: "Total Due: $5,230.29" },
};

/** Raw reply text through the worker's own parse path, then the quote check. */
function extract(reply: unknown, text = invoiceText) {
  const parsed = parseReply(JSON.stringify(reply), invoiceFields);
  if (!parsed.ok) throw new Error(parsed.error);
  return Object.fromEntries(buildValues(invoiceFields, parsed.answers, text).map((v) => [v.field, v]));
}

describe("findQuote", () => {
  it("returns the passage with the text's own line breaks", () => {
    const lease = "The initial term of this Lease shall be twenty-four (24)\nmonths, commencing on March 1, 2025";
    expect(findQuote("twenty-four (24) months", lease)).toBe("twenty-four (24)\nmonths");
  });

  it("returns null for a quote that is not there", () => {
    expect(findQuote("Total Due: $9,999.00", invoiceText)).toBeNull();
  });

  it("returns null for an empty quote", () => {
    expect(findQuote("", invoiceText)).toBeNull();
    expect(findQuote(" \n ", invoiceText)).toBeNull();
  });
});

describe("the quote check on a whole reply", () => {
  it("keeps every value whose quote is in the text", () => {
    const values = extract(goodReply);
    expect(values.total_amount).toMatchObject({ value: "5230.29", quote: "Total Due: $5,230.29", gapKind: null });
  });

  it("turns a made-up quote into a gap, and drops the value", () => {
    const values = extract({
      ...goodReply,
      total_amount: { status: "found", value: "5320.29", quote: "Total Due: $5,320.29" },
    });
    expect(values.total_amount).toMatchObject({ value: null, quote: null, gapKind: "quote_not_found" });
    expect(values.total_amount.gapReason).toMatch(/not found word for word/);
  });

  it("passes a real quote that is split across lines", () => {
    const text = invoiceText.replace("Due Date: 2025-10-14", "Due Date:\n2025-10-14");
    const values = extract(goodReply, text);
    expect(values.due_date).toMatchObject({ value: "2025-10-14", quote: "Due Date:\n2025-10-14", gapKind: null });
  });

  it("turns an empty quote into a quote_not_found gap", () => {
    const values = extract({ ...goodReply, due_date: { status: "found", value: "2025-10-14", quote: "" } });
    expect(values.due_date).toMatchObject({ value: null, gapKind: "quote_not_found" });
  });

  it("keeps Claude's reason for a field that is not in the document", () => {
    const values = extract({ ...goodReply, due_date: { status: "not_found", reason: "No due date is printed." } });
    expect(values.due_date).toMatchObject({ value: null, gapKind: "not_found", gapReason: "No due date is printed." });
  });
});

describe("parseReply", () => {
  it("throws away a reply that is missing a field", () => {
    const rest: Record<string, unknown> = { ...goodReply };
    delete rest.total_amount;
    const parsed = parseReply(JSON.stringify(rest), invoiceFields);
    expect(parsed).toEqual({ ok: false, error: expect.stringContaining("missing total_amount") });
  });

  it("throws away a reply with an unknown field", () => {
    const parsed = parseReply(JSON.stringify({ ...goodReply, po_number: { status: "not_found", reason: "x" } }), invoiceFields);
    expect(parsed).toEqual({ ok: false, error: expect.stringContaining("unknown po_number") });
  });

  it("throws away text that is not JSON", () => {
    expect(parseReply('{"invoice_number": ', invoiceFields).ok).toBe(false);
  });

  it("throws away an answer with the wrong shape", () => {
    const parsed = parseReply(JSON.stringify({ ...goodReply, due_date: { status: "found", value: "x" } }), invoiceFields);
    expect(parsed).toEqual({ ok: false, error: expect.stringContaining("due_date") });
  });

  it("keeps the last copy of a repeated key, so each field still has one answer (S4)", () => {
    const raw = JSON.stringify(goodReply).replace(
      '"total_amount"',
      '"total_amount":{"status":"not_found","reason":"first copy"},"total_amount"',
    );
    const parsed = parseReply(raw, invoiceFields);
    expect(parsed.ok && parsed.answers.total_amount.status).toBe("found");
  });
});

describe("buildReplySchema", () => {
  it("requires every field of the type and allows no other key", () => {
    const schema = buildReplySchema(invoiceFields) as { required: string[]; additionalProperties: boolean };
    expect(schema.required).toEqual(invoiceFields.map((f) => f.field));
    expect(schema.additionalProperties).toBe(false);
  });
});

describe("buildPrompt", () => {
  it("lists every field and includes the text", () => {
    const { user } = buildPrompt("invoice", invoiceFields, invoiceText);
    for (const f of invoiceFields) expect(user).toContain(`- ${f.field}:`);
    expect(user).toContain("Total Due: $5,230.29");
  });
});

describe("standardForm", () => {
  it.each([
    ["date", "2025-09-14", "2025-09-14"],
    ["date", "March 1, 2025", "2025-03-01"],
    ["date", "1 Sept 2025", "2025-09-01"],
    ["date", "February 30, 2025", null],
    ["money", "$5,230.29", "5230.29"],
    ["money", "2,350.00", "2350"],
    ["money", "about two grand", null],
    ["percent", "4.2%", "4.2"],
    ["number", "24", "24"],
    ["string", "  Dana   Okafor ", "Dana Okafor"],
  ] as const)("%s %j → %j", (type, value, want) => {
    expect(standardForm(type, value)).toBe(want);
  });
});
