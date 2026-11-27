import { describe, expect, it } from "vitest";
import { normalizeSpacing, quoteInText } from "../src/quote.js";

describe("normalizeSpacing", () => {
  it("turns any run of spaces or line breaks into one space", () => {
    expect(normalizeSpacing("a  b\nc\r\n\td")).toBe("a b c d");
  });

  it("leaves other characters alone", () => {
    expect(normalizeSpacing("Total Due: $5,230.29")).toBe("Total Due: $5,230.29");
  });
});

describe("quoteInText", () => {
  const invoice = "Invoice Number: INV-2025-0042\nTotal Due: $5,230.29\n";

  it("finds a quote that is in the text", () => {
    expect(quoteInText("Total Due: $5,230.29", invoice)).toBe(true);
  });

  it("fails an empty quote", () => {
    expect(quoteInText("", invoice)).toBe(false);
  });

  it("fails a quote that is only spaces or line breaks", () => {
    expect(quoteInText(" \n\t ", invoice)).toBe(false);
  });

  it("fails a quote with one digit changed", () => {
    expect(quoteInText("Total Due: $5,320.29", invoice)).toBe(false);
  });

  it("fails a quote whose capitals differ", () => {
    expect(quoteInText("total due: $5,230.29", invoice)).toBe(false);
  });

  it("passes the lease term that breaks across two lines", () => {
    const lease = "The term of this lease is twenty-four (24)\nmonths, beginning on the start date.";
    expect(quoteInText("twenty-four (24) months", lease)).toBe(true);
  });

  it("passes when the quote has extra spacing the text does not", () => {
    expect(quoteInText("Total  Due:\n$5,230.29", invoice)).toBe(true);
  });

  it("ignores spaces at the ends of the quote", () => {
    expect(quoteInText("  Total Due: $5,230.29\n", invoice)).toBe(true);
  });
});
