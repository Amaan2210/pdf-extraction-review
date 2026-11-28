import { describe, expect, it } from "vitest";
import { countChanges, diffText, type DiffPiece } from "../src/diff";
import { invoiceV1, invoiceV2 } from "../src/data/sample-texts";

const newSide = (p: DiffPiece[]) => p.filter((x) => x.kind !== "removed").map((x) => x.text).join("");
const oldSide = (p: DiffPiece[]) => p.filter((x) => x.kind !== "added").map((x) => x.text).join("");

describe("diffText: what changed between two versions", () => {
  it("gives back the new text, word for word", () => {
    expect(newSide(diffText(invoiceV1, invoiceV2))).toBe(invoiceV2);
  });

  it("finds the invoice's changes: heading, due date, terms, chair count and amount, subtotal, tax, total, new note", () => {
    const pieces = diffText(invoiceV1, invoiceV2);
    expect(countChanges(pieces)).toBe(9);
    const removed = pieces.filter((p) => p.kind === "removed").map((p) => p.text.trim());
    const added = pieces.filter((p) => p.kind === "added").map((p) => p.text.trim());
    expect(removed).toContain("2025-10-14");
    expect(added).toContain("2025-11-13");
    expect(added).toContain("(REVISED)");
    expect(added.some((t) => t.startsWith("This revised invoice supersedes"))).toBe(true);
  });

  it("marks only the changed word inside a line", () => {
    const pieces = diffText("Payment Terms: Net 30\n", "Payment Terms: Net 60\n");
    expect(pieces).toEqual([
      { text: "Payment Terms: Net ", kind: "same" },
      { text: "30", kind: "removed" },
      { text: "60", kind: "added" },
      { text: "\n", kind: "same" },
    ]);
    expect(oldSide(pieces)).toBe("Payment Terms: Net 30\n");
  });

  it("shows nothing when the texts are the same", () => {
    const pieces = diffText(invoiceV2, invoiceV2);
    expect(countChanges(pieces)).toBe(0);
    expect(newSide(pieces)).toBe(invoiceV2);
  });

  it("handles an empty old text", () => {
    expect(diffText("", "New text")).toEqual([{ text: "New text", kind: "added" }]);
  });
});
