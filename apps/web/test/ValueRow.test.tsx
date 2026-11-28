import type { Review, Value } from "@lomi/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ValueRow } from "../src/components/ValueRow";

const review = (r: Partial<Review>): Review => ({
  decision: "approved",
  correctedValue: null,
  correctedCurrency: null,
  note: null,
  carriedOver: false,
  carriedFromVersion: null,
  reviewedAt: "2026-11-27T10:00:00.000Z",
  ...r,
});

const value = (v: Partial<Value>): Value => ({
  id: "v1",
  field: "total_amount",
  fieldType: "money",
  value: "5230.29",
  quote: "Total Due: $5,230.29",
  gapKind: null,
  gapReason: null,
  currency: "$",
  state: "pending",
  valueInEffect: "5230.29",
  review: null,
  previous: null,
  lastReviewed: null,
  ...v,
});

/** The row's visible text. */
const render = (v: Value, editable = true) =>
  renderToStaticMarkup(<ValueRow value={v} editable={editable} />).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("ValueRow", () => {
  it("pending: the value, its quote, and both actions", () => {
    const text = render(value({}));
    expect(text).toContain("Needs review");
    expect(text).toContain("$5,230.29");
    expect(text).toContain("Total Due: $5,230.29");
    expect(text).toContain("Approve");
    expect(text).toContain("Correct");
  });

  it("approved", () => {
    const text = render(value({ state: "approved", review: review({}) }));
    expect(text).toContain("Approved");
  });

  it("corrected: shows the LLM's value and the correction, with the note", () => {
    const text = render(
      value({
        state: "corrected",
        valueInEffect: "5300.00",
        review: review({ decision: "corrected", correctedValue: "5300.00", note: "Tax was wrong" }),
      }),
    );
    expect(text).toContain("From the LLM $5,230.29");
    expect(text).toContain("Correction $5,300.00");
    expect(text).toContain("Note: Tax was wrong");
  });

  it("carried over: says so and from which version, and can still be reviewed", () => {
    const text = render(value({ state: "carried_over", review: review({ carriedOver: true, carriedFromVersion: 1 }) }));
    expect(text).toContain("Carried over from v1 · approved");
    expect(text).not.toContain("Needs review");
    expect(text).toContain("Approve");
  });

  it("gaps: the two kinds read differently and keep their reason", () => {
    const gap = { value: null, quote: null, valueInEffect: null };
    const missing = render(value({ ...gap, gapKind: "not_found", gapReason: "No income figure." }));
    expect(missing).toContain("Not in the document");
    expect(missing).toContain("No income figure.");
    expect(missing).toContain("Confirm missing");
    expect(missing).toContain("Type in value");

    const badQuote = render(value({ ...gap, gapKind: "quote_not_found", gapReason: "Quote not in text." }));
    expect(badQuote).toContain("The quote could not be found in the document");
    expect(badQuote).toContain("Quote not in text.");

    const invalid = render(
      value({ ...gap, gapKind: "invalid_value", quote: "Due Date: 03/04/2025", gapReason: "Could be 4 March or 3 April." }),
    );
    expect(invalid).toContain("The LLM's value does not fit this field");
    expect(invalid).toContain("Could be 4 March or 3 April.");
    expect(invalid).toContain("Due Date: 03/04/2025");
    expect(invalid).toContain("Type in value");
  });

  it("gap reviewed: confirmed missing, or a typed-in value", () => {
    const gap = { value: null, quote: null, currency: null, gapKind: "not_found" as const, gapReason: "Not given." };
    expect(render(value({ ...gap, state: "approved", review: review({}) }))).toContain("Confirmed missing");
    const typed = render(
      value({ ...gap, state: "corrected", valueInEffect: "84500", review: review({ decision: "corrected", correctedValue: "84500", correctedCurrency: "$" }) }),
    );
    expect(typed).toContain("Value typed in");
    expect(typed).toContain("Typed in $84,500.00");
  });

  it("changed: shows the previous value and its review, and the last signed-off value", () => {
    const text = render(
      value({
        previous: { version: 2, value: "2450.00", quote: "rent of $2,450.00", currency: "$", review: null },
        lastReviewed: { version: 1, value: "2350.00", quote: "rent of $2,350.00", currency: "$", review: review({}) },
      }),
    );
    expect(text).toContain("Changed since v2");
    expect(text).toContain("Version 2 had $2,450.00 (not reviewed)");
    expect(text).toContain("Last signed off (v1) $2,350.00 (approved)");
  });

  it("unchanged carried-over value: no 'Changed' tag and no repeat of the earlier value", () => {
    const text = render(
      value({
        state: "carried_over",
        review: review({ carriedOver: true, carriedFromVersion: 1 }),
        previous: { version: 1, value: "$5,230.29", quote: "Total Due: $5,230.29", currency: "$", review: review({}) },
      }),
    );
    expect(text).not.toContain("Changed");
    expect(text).not.toContain("Version 1 had");
  });

  it("text that differs only in capitals is not a change", () => {
    const text = render(
      value({
        field: "vendor_name",
        fieldType: "string",
        value: "Meridian Office Supplies LLC",
        previous: { version: 1, value: "MERIDIAN OFFICE SUPPLIES LLC", quote: null, currency: null, review: null },
      }),
    );
    expect(text).not.toContain("Changed");
    expect(text).toContain("Version 1 had"); // still shown: the value needs review
  });

  it("money shows the currency the document uses", () => {
    expect(render(value({ value: "4224.5", quote: "Total: € 4.224,50", currency: "€" }))).toContain("€4,224.50");
    expect(render(value({ value: "4224.5", currency: "EUR" }))).toContain("4,224.50 EUR");
    expect(render(value({ value: "4224.5", currency: null }))).toContain("From the LLM 4,224.50 ");
  });

  it("a correction keeps the value's currency unless another was typed", () => {
    const fixed = (r: Partial<Review>) =>
      render(value({ currency: "€", state: "corrected", review: review({ decision: "corrected", correctedValue: "4000", ...r }) }));
    expect(fixed({})).toContain("Correction €4,000.00");
    expect(fixed({ correctedCurrency: "$" })).toContain("Correction $4,000.00");
  });

  it("the same amount in another currency is a change", () => {
    const text = render(value({ currency: "€", previous: { version: 1, value: "5230.29", quote: "Total Due: $5,230.29", currency: "$", review: null } }));
    expect(text).toContain("Changed since v1");
  });

  it("read-only: no actions on an old version", () => {
    const text = render(value({}), false);
    expect(text).toContain("Not reviewed");
    expect(text).not.toContain("Approve");
  });
});
