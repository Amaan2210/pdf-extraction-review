import { beforeEach, describe, expect, it } from "vitest";
import { sample, resetSample } from "../src/data/sample";
import { applyReview } from "../src/progress";

describe("applyReview", () => {
  beforeEach(resetSample);

  it("swaps in the reviewed value and counts again, matching the server", async () => {
    const before = await sample.getDocument("doc-invoice-001");
    const vendor = before.values.find((v) => v.field === "vendor_name")!;
    const updated = await sample.review(vendor.id, { decision: "correct", value: "Meridian Office Supplies, LLC" });

    const onScreen = applyReview(before, updated);
    expect(onScreen.progress).toEqual({ pending: 2, approved: 0, corrected: 1, carriedOver: 2, total: 5 });
    expect(onScreen.values.find((v) => v.id === vendor.id)?.valueInEffect).toBe("Meridian Office Supplies, LLC");
    expect(onScreen).toEqual(await sample.getDocument("doc-invoice-001"));
  });

  it("two quick reviews give the right picture whichever answer arrives first", async () => {
    const before = await sample.getDocument("doc-invoice-001");
    const [due, total] = ["due_date", "total_amount"].map((f) => before.values.find((v) => v.field === f)!);
    const dueReply = await sample.review(due.id, { decision: "approve" });
    const totalReply = await sample.review(total.id, { decision: "approve" });

    const inOrder = applyReview(applyReview(before, dueReply), totalReply);
    const outOfOrder = applyReview(applyReview(before, totalReply), dueReply);
    expect(inOrder.progress.pending).toBe(0);
    expect(outOfOrder).toEqual(inOrder);
  });
});
