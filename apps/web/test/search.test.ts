import type { Value } from "@lomi/contracts";
import { describe, expect, it } from "vitest";
import { NONE, selectedValue } from "../src/components/ValueList";
import { marketReport } from "../src/data/sample-texts";
import { findAll, findQuote, pieces } from "../src/format";

describe("search in the document", () => {
  it("finds every match, ignoring capitals", () => {
    expect(findAll(marketReport, "4.2%")).toHaveLength(1);
    expect(findAll(marketReport, "shoreline market analytics")).toHaveLength(2);
    expect(findAll(marketReport, "median household income")).toHaveLength(0);
  });

  it("treats the dot in a search as a dot, not as 'any character'", () => {
    expect(findAll("4.2% and 4x2%", "4.2%")).toHaveLength(1);
  });

  it("matches across a line break, like the quote check", () => {
    expect(findAll(marketReport, "tighten through the third quarter")).toHaveLength(1);
  });

  it("an empty search matches nothing", () => {
    expect(findAll(marketReport, "   ")).toEqual([]);
  });

  it("the pieces put the text back together, with the quote and the matches marked", () => {
    const quote = findQuote(marketReport, "a year-over-year increase of 3.8%");
    const hits = findAll(marketReport, "3.8%");
    const cut = pieces(marketReport, quote, hits);
    expect(cut.map((p) => p.text).join("")).toBe(marketReport);
    expect(cut.filter((p) => p.hit).map((p) => p.text)).toEqual(["3.8%"]);
    // The match sits inside the quote, so that piece is both.
    expect(cut.find((p) => p.hit)?.quote).toBe(true);
    expect(cut.filter((p) => p.quote).map((p) => p.text).join("")).toBe("a year-over-year increase of 3.8%");
  });
});

describe("the selected value", () => {
  const value = (id: string, state: Value["state"]) => ({ id, state }) as Value;
  const values = [value("approved-one", "approved"), value("pending-one", "pending"), value("carried-one", "carried_over")];

  it("is the first one needing review when nothing was clicked", () => {
    expect(selectedValue(values, null)?.id).toBe("pending-one");
  });

  it("is the clicked one", () => {
    expect(selectedValue(values, "carried-one")?.id).toBe("carried-one");
  });

  it("falls back to the first when the clicked value is gone (a new version arrived)", () => {
    expect(selectedValue(values, "from-an-older-version")?.id).toBe("pending-one");
  });

  it("is nothing when there are no values", () => {
    expect(selectedValue([], null)).toBeNull();
  });

  it("is nothing after a press outside the cards", () => {
    expect(selectedValue(values, NONE)).toBeNull();
  });
});
