import { DocumentDetailReply, DocumentListReply, ReviewReply, VersionDetailReply, VersionListReply } from "@lomi/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { resetSample, sample } from "../src/data/sample";
import { OutOfDateError } from "../src/data/source";
import { findQuote } from "../src/format";

describe("sample data", () => {
  beforeEach(resetSample);

  it("every reply matches the shared contracts", async () => {
    const list = DocumentListReply.parse(await sample.listDocuments());
    for (const doc of list) {
      DocumentDetailReply.parse(await sample.getDocument(doc.id));
      const versions = VersionListReply.parse(await sample.listVersions(doc.id));
      for (const v of versions) VersionDetailReply.parse(await sample.getVersion(doc.id, v.version));
    }
  });

  it("covers every state the page shows", async () => {
    const list = await sample.listDocuments();
    expect(new Set(list.map((d) => d.status))).toEqual(new Set(["extracted", "failed", "extracting"]));
    const values = (await Promise.all(list.map((d) => sample.getDocument(d.id)))).flatMap((d) => d.values);
    expect(new Set(values.map((v) => v.state))).toEqual(new Set(["pending", "approved", "corrected", "carried_over"]));
    expect(new Set(values.map((v) => v.gapKind))).toEqual(new Set([null, "not_found", "quote_not_found", "invalid_value"]));
    expect(values.some((v) => v.previous)).toBe(true);
    expect(values.some((v) => v.lastReviewed)).toBe(true);
  });

  it("every quote is in its version's text", async () => {
    for (const doc of await sample.listDocuments()) {
      for (const { version } of await sample.listVersions(doc.id)) {
        const v = await sample.getVersion(doc.id, version);
        for (const value of v.values) if (value.quote) expect(findQuote(v.text!, value.quote), value.id).not.toBeNull();
      }
    }
  });

  it("correcting a carried-over invoice value gives 2 pending, 2 carried over, 1 corrected", async () => {
    const before = await sample.getDocument("doc-invoice-001");
    expect(before.progress).toEqual({ pending: 2, approved: 0, corrected: 0, carriedOver: 3, total: 5 });

    const vendor = before.values.find((v) => v.field === "vendor_name")!;
    ReviewReply.parse(await sample.review(vendor.id, { decision: "correct", value: "Meridian Office Supplies, LLC" }));

    const after = await sample.getDocument("doc-invoice-001");
    expect(after.progress).toEqual({ pending: 2, approved: 0, corrected: 1, carriedOver: 2, total: 5 });
  });

  it("a review carried twice (v1 → v2 → v3) names the version it was copied from, like the API", async () => {
    const lease = await sample.getDocument("doc-lease-001");
    const carriedOver = lease.values.filter((v) => v.state === "carried_over");
    expect(carriedOver.length).toBeGreaterThan(0);
    for (const v of carriedOver) expect(v.review?.carriedFromVersion).toBe(2);
  });

  it("a correction that does not fit its field type is refused with the reason", async () => {
    const doc = await sample.getDocument("doc-invoice-001");
    const total = doc.values.find((v) => v.field === "total_amount")!;
    await expect(sample.review(total.id, { decision: "correct", value: "about six thousand" })).rejects.toThrow(
      "Not a valid amount",
    );
  });

  it("a review on an old version is refused as out of date", async () => {
    const old = await sample.getVersion("doc-invoice-001", 1);
    await expect(sample.review(old.values[0].id, { decision: "approve" })).rejects.toBeInstanceOf(OutOfDateError);
  });
});
