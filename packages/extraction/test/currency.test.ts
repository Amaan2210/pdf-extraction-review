// The currency of an amount is read from its quote, as the document writes it.
import { describe, expect, it } from "vitest";
import { buildValues, currencyOf, isUnchanged, parseReply, standardForm, type FieldSpec } from "../src/index.js";

describe("currencyOf: the currency as the document writes it", () => {
  it("reads the sign or code in the quote", () => {
    expect(currencyOf("Total Due: $5,230.29", "")).toBe("$");
    expect(currencyOf("Total: € 4.224,50", "")).toBe("€");
    expect(currencyOf("Rent: £1,200 per month", "")).toBe("£");
    expect(currencyOf("Total 4,224.50 EUR", "")).toBe("EUR");
    expect(currencyOf("Total C$1,200.00", "")).toBe("C$");
    expect(currencyOf("Total US$1,200.00", "")).toBe("US$");
  });

  it("falls back to the one currency the whole document uses", () => {
    expect(currencyOf("Total: 4,224.50", "All amounts in EUR.\nTotal: 4,224.50")).toBe("EUR");
  });

  it("says nothing when it cannot tell", () => {
    expect(currencyOf("Total: 4,224.50", "Net: 4,000.00")).toBeNull();
    expect(currencyOf("Total: 4,224.50", "Paid $100 and €200")).toBeNull();
    expect(currencyOf("€100 or $110", "")).toBeNull();
  });

  it("does not read a sign out of the middle of a word", () => {
    expect(currencyOf("OUR$ 5", "")).toBe("$");
    expect(currencyOf("SEKTION 5", "")).toBeNull();
  });
});

describe("money in standard form keeps only the number", () => {
  it("drops any sign or code before or after the amount", () => {
    expect(standardForm("money", "$5,230.29")).toBe("5230.29");
    expect(standardForm("money", "€ 4,224.50")).toBe("4224.5");
    expect(standardForm("money", "4,224.50 EUR")).toBe("4224.5");
    expect(standardForm("money", "£1,200")).toBe("1200");
    expect(standardForm("money", "USD 10")).toBe("10");
  });
});

describe("buildValues saves the currency with each amount", () => {
  const fields: FieldSpec[] = [
    { field: "total_amount", type: "money" },
    { field: "invoice_number", type: "string" },
  ];
  const text = "Invoice no. NL-2025-0193\nTotal: € 4.224,50";
  const raw = JSON.stringify({
    total_amount: { status: "found", value: "4224.50", quote: "Total: € 4.224,50" },
    invoice_number: { status: "found", value: "NL-2025-0193", quote: "Invoice no. NL-2025-0193" },
  });

  it("gives money its currency and other fields none", () => {
    const parsed = parseReply(raw, fields);
    if (!parsed.ok) throw new Error(parsed.error);
    const [total, number] = buildValues(fields, parsed.answers, text);
    expect(total).toMatchObject({ value: "4224.5", currency: "€" });
    expect(number.currency).toBeNull();
  });
});

describe("a change of currency is a change", () => {
  it("is not unchanged when only the currency differs", () => {
    const text = "Amounts in EUR. Total: 100.00";
    const before = { value: "100", quote: "Total: 100.00", gapKind: null, currency: "$" };
    const after = { value: "100", quote: "Total: 100.00", gapKind: null, currency: "EUR" };
    expect(isUnchanged("money", before, after, text)).toBe(false);
    expect(isUnchanged("money", before, { ...after, currency: "$" }, text)).toBe(true);
  });
});
