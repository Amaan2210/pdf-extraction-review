import { beforeEach, describe, expect, it } from "vitest";
import { filterDocs, summarize } from "../src/components/DocumentList";
import { sameTitle, titleFor } from "../src/components/UploadForm";
import { resetSample, sample } from "../src/data/sample";

describe("list page: summary and filters", () => {
  beforeEach(resetSample);

  it("counts only what the list reply already has", async () => {
    const docs = await sample.listDocuments();
    const s = summarize(docs);
    const extracted = docs.filter((d) => d.status === "extracted");
    expect(s.toReview).toBe(extracted.reduce((n, d) => n + d.progress.pending, 0));
    expect(s.toReview + s.carriedOver + s.corrected + s.approved).toBe(s.total);
    expect(s.waiting.map((d) => d.progress.pending)).toEqual([...s.waiting.map((d) => d.progress.pending)].sort((a, b) => b - a));
    expect(s.failed.every((d) => d.status === "failed")).toBe(true);
  });

  it("All keeps every document, failed first", async () => {
    const docs = await sample.listDocuments();
    const all = filterDocs(docs, 0, "", "all");
    expect(all).toHaveLength(docs.length);
    expect(all[0].status).toBe("failed");
  });

  it("tabs, type and title search narrow the list", async () => {
    const docs = await sample.listDocuments();
    expect(filterDocs(docs, 2, "", "all").every((d) => d.status === "extracting" || d.status === "queued")).toBe(true);
    expect(filterDocs(docs, 0, "", "lease").every((d) => d.type === "lease")).toBe(true);
    expect(filterDocs(docs, 0, "meridian", "all").map((d) => d.id)).toEqual(["doc-invoice-001"]);
    expect(filterDocs(docs, 0, "no such title", "all")).toEqual([]);
  });
});

describe("upload panel: same-title warning", () => {
  beforeEach(resetSample);

  it("finds a document with the same title, ignoring capitals and outer spaces", async () => {
    const docs = await sample.listDocuments();
    expect(sameTitle(docs, "  invoice — meridian office supplies ")?.id).toBe("doc-invoice-001");
    expect(sameTitle(docs, "Something new")).toBeNull();
    expect(sameTitle(docs, "")).toBeNull();
  });

  it("uses the file name when no title is typed, as the API does", () => {
    const file = new File(["x"], "Lease 2026.PDF");
    expect(titleFor("", file)).toBe("Lease 2026");
    expect(titleFor(" Typed ", file)).toBe("Typed");
  });
});
