// The "unchanged" rule (B4), with no database.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildValues,
  carriesOver,
  fieldsFor,
  isUnchanged,
  parseReply,
  pickComparison,
  type Earlier,
  type ExpectedFields,
  type Extracted,
} from "../src/index.js";
import { INVOICE_V1_TEXT, INVOICE_V2_TEXT } from "./invoice-texts.js";

const expected = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/expected-fields.json", import.meta.url)), "utf8"),
) as ExpectedFields;
const invoiceFields = fieldsFor(expected, "invoice");

const val = (value: string, quote: string): Extracted => ({ value, quote, gapKind: null });
const gap = (gapKind: Extracted["gapKind"], quote: string | null = null): Extracted => ({ value: null, quote, gapKind });
const earlier = (e: Extracted, versionNumber = 1, review: Earlier["review"] = null): Earlier => ({ ...e, versionNumber, review });

describe("isUnchanged", () => {
  const text = "Invoice Number: INV-1\nTotal Due: $5,230.29\n";

  it("same value and the old quote is still there → unchanged", () => {
    expect(isUnchanged("string", val("INV-1", "Invoice Number: INV-1"), val("INV-1", "INV-1"), text)).toBe(true);
  });
  it("value differs → changed", () => {
    expect(isUnchanged("string", val("INV-2", "Invoice Number: INV-1"), val("INV-1", "Invoice Number: INV-1"), text)).toBe(false);
  });
  it("old quote gone → changed", () => {
    expect(isUnchanged("string", val("INV-1", "Invoice No: INV-1"), val("INV-1", "Invoice Number: INV-1"), text)).toBe(false);
  });
  it('"$5,230.29" equals "5230.29"', () => {
    expect(isUnchanged("money", val("$5,230.29", "Total Due: $5,230.29"), val("5230.29", "Total Due: $5,230.29"), text)).toBe(true);
  });
  it("text moved to a different place, with new line breaks → still unchanged", () => {
    const moved = "A new first line\n\nTotal\nDue: $5,230.29\nInvoice Number: INV-1";
    expect(isUnchanged("money", val("5230.29", "Total Due: $5,230.29"), val("5230.29", "Total Due: $5,230.29"), moved)).toBe(true);
  });
  it("capitals differ only in Claude's answer → unchanged (S5)", () => {
    const t = "MERIDIAN OFFICE SUPPLIES LLC\n";
    const before = val("MERIDIAN OFFICE SUPPLIES LLC", "MERIDIAN OFFICE SUPPLIES LLC");
    expect(isUnchanged("string", before, val("Meridian Office Supplies LLC", "MERIDIAN OFFICE SUPPLIES LLC"), t)).toBe(true);
  });
  it("capitals changed in the document itself → changed, because the old quote is gone", () => {
    const before = val("INV-2025-0847", "Invoice Number: INV-2025-0847");
    const t = "Invoice Number: inv-2025-0847\n";
    expect(isUnchanged("string", before, val("inv-2025-0847", "Invoice Number: inv-2025-0847"), t)).toBe(false);
  });
  it("gap and gap (not_found) → unchanged", () => {
    expect(isUnchanged("money", gap("not_found"), gap("not_found"), text)).toBe(true);
  });
  it("a quote_not_found or invalid_value gap is never unchanged", () => {
    expect(isUnchanged("money", gap("not_found"), gap("quote_not_found"), text)).toBe(false);
    expect(isUnchanged("money", gap("quote_not_found"), gap("quote_not_found"), text)).toBe(false);
    // invalid_value keeps its quote, and the quote is in the text: still changed.
    const q = "Total Due: $5,230.29";
    expect(isUnchanged("money", gap("invalid_value", q), gap("invalid_value", q), text)).toBe(false);
    expect(isUnchanged("money", val("5230.29", q), gap("invalid_value", q), text)).toBe(false);
  });
  it("gap and value → changed", () => {
    expect(isUnchanged("money", gap("not_found"), val("5230.29", "Total Due: $5,230.29"), text)).toBe(false);
    expect(isUnchanged("money", val("5230.29", "Total Due: $5,230.29"), gap("not_found"), text)).toBe(false);
  });
});

describe("pickComparison", () => {
  it("the most recent earlier value with a review, else the most recent", () => {
    const v1 = earlier(val("a", "a"), 1, { decision: "approved" });
    const v2 = earlier(val("b", "b"), 2);
    expect(pickComparison([v1, v2])).toBe(v1);
    expect(pickComparison([earlier(val("a", "a"), 1), v2])).toEqual(v2);
    expect(pickComparison([])).toBeNull();
  });
});

describe("carriesOver", () => {
  const text = "Some text\n";
  it("unchanged, never reviewed → does not carry (stays pending)", () => {
    expect(carriesOver("string", earlier(gap("not_found")), gap("not_found"), text)).toBe(false);
  });
  it('"confirmed missing" on not_found carries to not_found, not to quote_not_found', () => {
    const confirmed = earlier(gap("not_found"), 1, { decision: "approved" });
    expect(carriesOver("money", confirmed, gap("not_found"), text)).toBe(true);
    expect(carriesOver("money", confirmed, gap("quote_not_found"), text)).toBe(false);
  });
  it("a value typed into a not_found gap does not carry to the next not_found gap (S3)", () => {
    const typed = earlier(gap("not_found"), 1, { decision: "corrected" });
    expect(carriesOver("money", typed, gap("not_found"), text)).toBe(false);
  });
});

describe("the real invoice pair, with fixed LLM answers", () => {
  const v1Answers = {
    invoice_number: { status: "found", value: "INV-2025-0847", quote: "Invoice Number: INV-2025-0847" },
    issue_date: { status: "found", value: "2025-09-14", quote: "Issue Date: 2025-09-14" },
    due_date: { status: "found", value: "2025-10-14", quote: "Due Date: 2025-10-14" },
    vendor_name: { status: "found", value: "MERIDIAN OFFICE SUPPLIES LLC", quote: "MERIDIAN OFFICE SUPPLIES LLC" },
    total_amount: { status: "found", value: "5230.29", quote: "Total Due: $5,230.29" },
  };
  const v2Answers = {
    ...v1Answers,
    due_date: { status: "found", value: "2025-11-13", quote: "Due Date: 2025-11-13" },
    total_amount: { status: "found", value: "6126.45", quote: "Total Due: $6,126.45" },
  };

  /** Raw reply text through the worker's own parse path and quote check. */
  function extract(answers: unknown, text: string) {
    const parsed = parseReply(JSON.stringify(answers), invoiceFields);
    if (!parsed.ok) throw new Error(parsed.error);
    return buildValues(invoiceFields, parsed.answers, text);
  }

  function changedFields(v2: unknown): string[] {
    const before = extract(v1Answers, INVOICE_V1_TEXT);
    const after = extract(v2, INVOICE_V2_TEXT);
    expect(before.every((v) => v.gapKind === null)).toBe(true);
    expect(after.every((v) => v.gapKind === null)).toBe(true);
    return after
      .filter((a, i) => !isUnchanged(a.fieldType, before[i], a, INVOICE_V2_TEXT))
      .map((a) => a.field)
      .sort();
  }

  it("exactly due_date and total_amount are changed", () => {
    expect(changedFields(v2Answers)).toEqual(["due_date", "total_amount"]);
  });

  it('the LLM quotes the new "issued on 2025-09-14" sentence for the issue date: still unchanged', () => {
    const v2 = { ...v2Answers, issue_date: { status: "found", value: "2025-09-14", quote: "the version issued on 2025-09-14" } };
    expect(changedFields(v2)).toEqual(["due_date", "total_amount"]);
  });

  it('v1 says "MERIDIAN OFFICE SUPPLIES LLC", v2 says "Meridian Office Supplies LLC": still exactly two changed', () => {
    const v2 = { ...v2Answers, vendor_name: { status: "found", value: "Meridian Office Supplies LLC", quote: "MERIDIAN OFFICE SUPPLIES LLC" } };
    expect(changedFields(v2)).toEqual(["due_date", "total_amount"]);
  });

  it("an invoice number whose capitals changed in the document itself is changed", () => {
    const lowered = INVOICE_V2_TEXT.replace("INV-2025-0847", "inv-2025-0847");
    const before = extract(v1Answers, INVOICE_V1_TEXT);
    const after = extract(
      { ...v2Answers, invoice_number: { status: "found", value: "inv-2025-0847", quote: "Invoice Number: inv-2025-0847" } },
      lowered,
    );
    const changed = after.filter((a, i) => !isUnchanged(a.fieldType, before[i], a, lowered)).map((a) => a.field);
    expect(changed.sort()).toEqual(["due_date", "invoice_number", "total_amount"]);
  });
});
