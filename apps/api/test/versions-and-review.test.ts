// New versions, reviews and carry-over, against a real Postgres (B4, B5, B6, T1, T4).
// Needs TEST_DATABASE_URL.
//
// The worker's real final save is imported from apps/worker, so carry-over is
// tested exactly as the worker runs it, with fixed LLM answers in place of Claude.

import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { DocumentDetailReply, DocumentListReply, ReviewReply, VersionDetailReply, VersionListReply, type Value } from "@lomi/contracts";
import type { PrismaClient } from "@lomi/db";
import { connectTestDatabase, emptyTables, testDatabaseConfigured } from "@lomi/db/testing";
import { buildValues, fieldsFor, parseReply, type ExpectedFields } from "@lomi/extraction";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { claimVersion, failVersion, saveExtractionResult, saveText } from "../../worker/src/versions.js";
import { INVOICE_V1_TEXT, INVOICE_V2_TEXT } from "../../../packages/extraction/test/invoice-texts.js";
import { createApp } from "../src/app.js";

const expected = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../fixtures/expected-fields.json", import.meta.url)), "utf8"),
) as ExpectedFields;
const invoiceFields = fieldsFor(expected, "invoice");

type Answer = { status: "found"; value: string; quote: string } | { status: "not_found"; reason: string };
type Answers = Record<string, Answer>;

const V1: Answers = {
  invoice_number: { status: "found", value: "INV-2025-0847", quote: "Invoice Number: INV-2025-0847" },
  issue_date: { status: "found", value: "2025-09-14", quote: "Issue Date: 2025-09-14" },
  due_date: { status: "found", value: "2025-10-14", quote: "Due Date: 2025-10-14" },
  vendor_name: { status: "found", value: "MERIDIAN OFFICE SUPPLIES LLC", quote: "MERIDIAN OFFICE SUPPLIES LLC" },
  total_amount: { status: "found", value: "5230.29", quote: "Total Due: $5,230.29" },
};
const V2: Answers = {
  ...V1,
  due_date: { status: "found", value: "2025-11-13", quote: "Due Date: 2025-11-13" },
  total_amount: { status: "found", value: "6126.45", quote: "Total Due: $6,126.45" },
};
const NOT_FOUND: Answer = { status: "not_found", reason: "Not in the document." };

const run = describe.skipIf(!testDatabaseConfigured);
let prisma: PrismaClient;
let base: string;
let close: () => void;
let notes: string[];
/** When set, the review route waits on it after its checks and before its transaction. */
let reviewGate: Promise<void> | null = null;
let reviewReachedGate: () => void = () => {};
/** When set, the review route runs it inside its transaction: after the lock and the check, before the write. */
let insideReview: (() => Promise<void>) | null = null;

/** A small fake PDF. Different `content` gives a different file hash. */
function pdf(content: string): Blob {
  return new Blob([`%PDF-1.4\n${content}`], { type: "application/pdf" });
}

run("versions, reviews and carry-over", () => {
  beforeAll(async () => {
    prisma = connectTestDatabase("api_versions");
    const app = createApp({
      postgresReachable: async () => true,
      redisReachable: async () => true,
      documents: {
        prisma,
        enqueue: async (versionId) => void notes.push(versionId),
        knownTypes: ["invoice", "lease", "market_report"],
        log: () => {},
      },
      reviews: {
        prisma,
        beforeSave: async () => {
          if (!reviewGate) return;
          reviewReachedGate();
          await reviewGate;
        },
        beforeWrite: async () => insideReview?.(),
      },
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(async () => {
    close?.();
    await prisma?.$disconnect();
  });
  beforeEach(async () => {
    await emptyTables(prisma);
    notes = [];
    reviewGate = null;
    insideReview = null;
  });

  // ---------- helpers ----------

  async function createInvoice(): Promise<string> {
    const form = new FormData();
    form.append("type", "invoice");
    form.append("file", pdf("v1"), "invoice.pdf");
    const res = await fetch(`${base}/documents`, { method: "POST", body: form });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  }

  function uploadVersion(docId: string, content: string) {
    const form = new FormData();
    form.append("file", pdf(content), "invoice.v2.pdf");
    return fetch(`${base}/documents/${docId}/versions`, { method: "POST", body: form });
  }

  async function versionId(docId: string, n: number): Promise<string> {
    const v = await prisma.documentVersion.findUniqueOrThrow({
      where: { documentId_versionNumber: { documentId: docId, versionNumber: n } },
    });
    return v.id;
  }

  /** Run the worker's real claim, text save and final save, with fixed answers. */
  async function extract(docId: string, n: number, answers: Answers, text: string) {
    const id = await versionId(docId, n);
    const claim = await claimVersion(prisma, id, 30_000);
    if (!claim) throw new Error(`version ${n} was not queued`);
    await saveText(prisma, claim, text);
    const parsed = parseReply(JSON.stringify(answers), invoiceFields);
    if (!parsed.ok) throw new Error(parsed.error);
    await saveExtractionResult(prisma, claim, docId, buildValues(invoiceFields, parsed.answers, text));
  }

  async function detail(docId: string) {
    const res = await fetch(`${base}/documents/${docId}`);
    return DocumentDetailReply.parse(await res.json());
  }

  async function byField(docId: string): Promise<Record<string, Value>> {
    return Object.fromEntries((await detail(docId)).values.map((v) => [v.field, v]));
  }

  function review(valueId: string, body: unknown) {
    return fetch(`${base}/values/${valueId}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  const approve = (valueId: string) => review(valueId, { decision: "approve" });

  /** v1 extracted and reviewed like hand check 1: vendor corrected with a note, the rest approved. */
  async function reviewedV1(): Promise<string> {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const values = await byField(docId);
    expect((await review(values.vendor_name.id, { decision: "correct", value: "Meridian Office Supplies, LLC", note: "Legal name on the contract" })).status).toBe(200);
    for (const field of ["invoice_number", "issue_date", "due_date", "total_amount"]) {
      expect((await approve(values[field].id)).status).toBe(200);
    }
    return docId;
  }

  // ---------- the invoice pair ----------

  it("invoice v2: exactly due_date and total_amount pending, with the old value and its approval; 3 carried over", async () => {
    const docId = await reviewedV1();
    expect((await uploadVersion(docId, "v2")).status).toBe(201);
    await extract(docId, 2, V2, INVOICE_V2_TEXT);

    const doc = await detail(docId);
    expect(doc.currentVersion).toBe(2);
    expect(doc.progress).toEqual({ pending: 2, approved: 0, corrected: 0, carriedOver: 3, total: 5 });
    const v = Object.fromEntries(doc.values.map((x) => [x.field, x]));
    expect(v.due_date).toMatchObject({ state: "pending", value: "2025-11-13", review: null });
    expect(v.due_date.previous).toMatchObject({ version: 1, value: "2025-10-14", review: { decision: "approved" } });
    expect(v.total_amount.previous).toMatchObject({ version: 1, value: "5230.29", review: { decision: "approved" } });
    expect(v.due_date.lastReviewed).toBeNull();
    // The correction carried over as a correction, with its note.
    expect(v.vendor_name).toMatchObject({
      state: "carried_over",
      valueInEffect: "Meridian Office Supplies, LLC",
      review: { decision: "corrected", note: "Legal name on the contract", carriedOver: true, carriedFromVersion: 1 },
    });
    expect(v.invoice_number.state).toBe("carried_over");
    expect(v.issue_date.state).toBe("carried_over");
  });

  it("changing a carried-over correction: 2 pending, 2 carried over, 1 corrected, on the list, the detail and progress (T4)", async () => {
    const docId = await reviewedV1();
    await uploadVersion(docId, "v2");
    await extract(docId, 2, V2, INVOICE_V2_TEXT);
    const vendor = (await byField(docId)).vendor_name;

    const res = await review(vendor.id, { decision: "correct", value: "Meridian Office Supplies L.L.C.", note: "Checked again" });
    expect(res.status).toBe(200);
    const reply = ReviewReply.parse(await res.json());
    // The source version stays as history after an explicit review.
    expect(reply).toMatchObject({ state: "corrected", review: { carriedOver: false, carriedFromVersion: 1 } });

    const want = { pending: 2, approved: 0, corrected: 1, carriedOver: 2, total: 5 };
    expect((await detail(docId)).progress).toEqual(want);
    const list = DocumentListReply.parse(await (await fetch(`${base}/documents`)).json());
    expect(list.find((d) => d.id === docId)?.progress).toEqual(want);
    expect(await (await fetch(`${base}/documents/${docId}/progress`)).json()).toEqual(want);
  });

  it("a value never reviewed in v1 and unchanged in v2 stays pending", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    await uploadVersion(docId, "v2");
    await extract(docId, 2, V2, INVOICE_V2_TEXT);
    const v = await byField(docId);
    expect(v.invoice_number).toMatchObject({ state: "pending", review: null });
    expect(v.invoice_number.previous).toMatchObject({ version: 1, value: "INV-2025-0847", review: null });
  });

  it("version 1, its values and its reviews stay readable, with version 1's own text", async () => {
    const docId = await reviewedV1();
    await uploadVersion(docId, "v2");
    await extract(docId, 2, V2, INVOICE_V2_TEXT);

    const old = VersionDetailReply.parse(await (await fetch(`${base}/documents/${docId}/versions/1`)).json());
    expect(old.text).toBe(INVOICE_V1_TEXT);
    expect(old.status).toBe("extracted");
    const due = old.values.find((x) => x.field === "due_date")!;
    expect(due).toMatchObject({ value: "2025-10-14", quote: "Due Date: 2025-10-14", state: "approved" });
    expect(old.text).toContain(due.quote!);
    const list = VersionListReply.parse(await (await fetch(`${base}/documents/${docId}/versions`)).json());
    expect(list.map((x) => [x.version, x.status])).toEqual([[1, "extracted"], [2, "extracted"]]);
    expect((await fetch(`${base}/documents/${docId}/versions/3`)).status).toBe(404);
  });

  // ---------- reviews ----------

  it("a review on an older version is refused with 409", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const old = (await byField(docId)).due_date;
    await uploadVersion(docId, "v2");
    // Refused while v2 is still queued, and after it is extracted.
    expect((await approve(old.id)).status).toBe(409);
    await extract(docId, 2, V2, INVOICE_V2_TEXT);
    const res = await approve(old.id);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/newer version/);
    expect(await prisma.review.count({ where: { valueId: old.id } })).toBe(0);
  });

  it("a correction is checked against its field type; a wrong one is refused with the reason", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const v = await byField(docId);
    const bad = await review(v.due_date.id, { decision: "correct", value: "next Tuesday" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/Not a valid date/);
    expect((await review(v.total_amount.id, { decision: "correct", value: "5,320.299" })).status).toBe(400);
    expect((await review(v.vendor_name.id, { decision: "correct", value: "  " })).status).toBe(400);
    // Money is saved in standard form.
    const ok = ReviewReply.parse(await (await review(v.total_amount.id, { decision: "correct", value: "$5,320.29" })).json());
    expect(ok).toMatchObject({ state: "corrected", valueInEffect: "5320.29", value: "5230.29" });
    // The value row itself is never edited.
    expect((await prisma.extractedValue.findUniqueOrThrow({ where: { id: v.total_amount.id } })).value).toBe("5230.29");
  });

  it("money keeps its currency: read from the quote, and from a typed correction", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const v = await byField(docId);
    expect(v.total_amount.currency).toBe("$");
    expect(v.due_date.currency).toBeNull();
    const euro = ReviewReply.parse(await (await review(v.total_amount.id, { decision: "correct", value: "€ 4,000" })).json());
    expect(euro).toMatchObject({ valueInEffect: "4000", currency: "$", review: { correctedCurrency: "€" } });
    // No sign typed: the value's own currency is used, so nothing is stored.
    const plain = ReviewReply.parse(await (await review(v.total_amount.id, { decision: "correct", value: "4000" })).json());
    expect(plain.review?.correctedCurrency).toBeNull();
  });

  it("a review can be changed: the latest decision wins, one review per value", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const due = (await byField(docId)).due_date;
    await review(due.id, { decision: "correct", value: "2025-10-15", note: "typo" });
    const reply = ReviewReply.parse(await (await approve(due.id)).json());
    expect(reply).toMatchObject({ state: "approved", valueInEffect: "2025-10-14", review: { correctedValue: null, note: null } });
    expect(await prisma.review.count({ where: { valueId: due.id } })).toBe(1);
  });

  it("unknown value → 404; a bad body → 400", async () => {
    expect((await approve("no-such-value")).status).toBe(404);
    expect((await review("x", { decision: "maybe" })).status).toBe(400);
  });

  // ---------- gaps ----------

  it("a value typed into a not_found gap in v1, and not_found again in v2: pending, with the typed value beside it", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, { ...V1, due_date: NOT_FOUND }, INVOICE_V1_TEXT);
    const gap = (await byField(docId)).due_date;
    expect(gap.gapKind).toBe("not_found");
    expect((await review(gap.id, { decision: "correct", value: "2025-10-14" })).status).toBe(200);

    await uploadVersion(docId, "v2");
    await extract(docId, 2, { ...V2, due_date: NOT_FOUND }, INVOICE_V2_TEXT);
    const due = (await byField(docId)).due_date;
    expect(due).toMatchObject({ state: "pending", gapKind: "not_found", review: null });
    expect(due.previous).toMatchObject({ version: 1, value: null, review: { decision: "corrected", correctedValue: "2025-10-14" } });
  });

  it('"confirmed missing" carries to a not_found gap, not to a quote_not_found gap', async () => {
    const docId = await createInvoice();
    await extract(docId, 1, { ...V1, due_date: NOT_FOUND, total_amount: NOT_FOUND }, INVOICE_V1_TEXT);
    const v1 = await byField(docId);
    await approve(v1.due_date.id);
    await approve(v1.total_amount.id);

    await uploadVersion(docId, "v2");
    const madeUp: Answer = { status: "found", value: "6126.45", quote: "Total: 6126.45 dollars" };
    await extract(docId, 2, { ...V2, due_date: NOT_FOUND, total_amount: madeUp }, INVOICE_V2_TEXT);
    const v2 = await byField(docId);
    expect(v2.due_date).toMatchObject({ state: "carried_over", gapKind: "not_found", review: { decision: "approved" } });
    expect(v2.total_amount).toMatchObject({ state: "pending", gapKind: "quote_not_found" });
  });

  it("v1 approved, v2 changed and left pending, v3 changed again: previous is v2, lastReviewed is v1", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    await approve((await byField(docId)).due_date.id);
    await uploadVersion(docId, "v2");
    await extract(docId, 2, V2, INVOICE_V2_TEXT);
    await uploadVersion(docId, "v3");
    const v3Text = INVOICE_V2_TEXT.replace("Due Date: 2025-11-13", "Due Date: 2025-12-13");
    await extract(docId, 3, { ...V2, due_date: { status: "found", value: "2025-12-13", quote: "Due Date: 2025-12-13" } }, v3Text);

    const due = (await byField(docId)).due_date;
    expect(due.state).toBe("pending");
    expect(due.previous).toMatchObject({ version: 2, value: "2025-11-13", review: null });
    expect(due.lastReviewed).toMatchObject({ version: 1, value: "2025-10-14", review: { decision: "approved" } });
  });

  // ---------- uploads (B6) ----------

  it("the same file again → 200, no new version", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    expect((await uploadVersion(docId, "v2")).status).toBe(201);
    const again = await uploadVersion(docId, "v2");
    expect(again.status).toBe(200);
    expect(((await again.json()) as { currentVersion: number }).currentVersion).toBe(2);
    expect(await prisma.documentVersion.count({ where: { documentId: docId } })).toBe(2);
    expect((await uploadVersion("no-such-doc", "x")).status).toBe(404);
  });

  it("two uploads of different files at the same moment: two versions with different numbers, no error", async () => {
    const docId = await createInvoice();
    const replies = await Promise.all([uploadVersion(docId, "a"), uploadVersion(docId, "b")]);
    expect(replies.map((r) => r.status)).toEqual([201, 201]);
    const versions = await prisma.documentVersion.findMany({ where: { documentId: docId }, orderBy: { versionNumber: "asc" } });
    expect(versions.map((v) => [v.versionNumber, v.status])).toEqual([[1, "superseded"], [2, "superseded"], [3, "queued"]]);
  });

  it("a worker holding v1 when v2 is uploaded: its later write (success or failed) changes nothing; v1 stays superseded", async () => {
    const docId = await createInvoice();
    const v1 = await versionId(docId, 1);
    const claim = (await claimVersion(prisma, v1, 30_000))!;
    await uploadVersion(docId, "v2");
    expect((await prisma.documentVersion.findUniqueOrThrow({ where: { id: v1 } })).status).toBe("superseded");

    const parsed = parseReply(JSON.stringify(V1), invoiceFields);
    if (!parsed.ok) throw new Error(parsed.error);
    await expect(saveExtractionResult(prisma, claim, docId, buildValues(invoiceFields, parsed.answers, INVOICE_V1_TEXT))).rejects.toThrow(/lost the claim/);
    expect(await failVersion(prisma, claim, "too late")).toBe(false);
    const after = await prisma.documentVersion.findUniqueOrThrow({ where: { id: v1 } });
    expect(after).toMatchObject({ status: "superseded", failureReason: null });
    expect(await prisma.extractedValue.count({ where: { versionId: v1 } })).toBe(0);
    // v2 goes on as normal.
    await extract(docId, 2, V2, INVOICE_V2_TEXT);
    expect((await detail(docId)).status).toBe("extracted");
  });

  it("a retry racing an upload never puts an older failed version back in the queue", async () => {
    for (let round = 0; round < 20; round++) {
      await emptyTables(prisma);
      const docId = await createInvoice();
      const claim = (await claimVersion(prisma, await versionId(docId, 1), 30_000))!;
      await failVersion(prisma, claim, "Claude was unreachable.");
      const [retry, upload] = await Promise.all([
        fetch(`${base}/documents/${docId}/retry`, { method: "POST" }),
        uploadVersion(docId, `v2-${round}`),
      ]);
      expect([retry.status, upload.status]).toEqual([200, 201]);
      const versions = await prisma.documentVersion.findMany({ where: { documentId: docId }, orderBy: { versionNumber: "asc" } });
      // Retry first: v1 queued, then the upload supersedes it. Upload first: the retry does nothing.
      expect(["superseded", "failed"]).toContain(versions[0].status);
      expect(versions[1].status).toBe("queued");
    }
  }, 60_000);

  // ---------- reviews racing uploads (T1) ----------

  it("forced order: the v1 correction starts, v2 uploads and saves, then the correction commits → refused, or carried over", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const vendor = (await byField(docId)).vendor_name;

    let release!: () => void;
    reviewGate = new Promise((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (reviewReachedGate = resolve));
    const correction = review(vendor.id, { decision: "correct", value: "Meridian Office Supplies, LLC" });
    await reached; // the correction has passed its checks and waits before its transaction

    expect((await uploadVersion(docId, "v2")).status).toBe(201);
    await extract(docId, 2, V2, INVOICE_V2_TEXT);
    release();
    const res = await correction;

    const v2Vendor = (await byField(docId)).vendor_name;
    if (res.status === 200) {
      expect(v2Vendor).toMatchObject({ state: "carried_over", valueInEffect: "Meridian Office Supplies, LLC" });
    } else {
      expect(res.status).toBe(409);
      expect(await prisma.review.count({ where: { valueId: vendor.id } })).toBe(0);
      expect(v2Vendor.state).toBe("pending");
    }
  });

  it("the document lock: an upload that arrives while a review is being written waits for it, so the review is carried over", async () => {
    const docId = await createInvoice();
    await extract(docId, 1, V1, INVOICE_V1_TEXT);
    const vendor = (await byField(docId)).vendor_name;

    // The review holds the lock and has seen that v1 is the newest. Now the
    // upload and the v2 save start. Without the lock they would finish here,
    // and the review would then be written to v1 and be missing from v2.
    let v2: Promise<void> | undefined;
    let v2Done = false;
    insideReview = async () => {
      v2 = (async () => {
        expect((await uploadVersion(docId, "v2")).status).toBe(201);
        await extract(docId, 2, V2, INVOICE_V2_TEXT);
        v2Done = true;
      })();
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(v2Done).toBe(false);
    };
    const res = await review(vendor.id, { decision: "correct", value: "Meridian Office Supplies, LLC" });
    expect(res.status).toBe(200);
    await v2;

    expect((await byField(docId)).vendor_name).toMatchObject({
      state: "carried_over",
      valueInEffect: "Meridian Office Supplies, LLC",
    });
  });

  it("bad requests get a 4xx, not a 500", async () => {
    const docId = await createInvoice();
    const json = { "content-type": "application/json" };
    const notJson = await fetch(`${base}/values/x/review`, { method: "POST", headers: json, body: "{bad" });
    expect(notJson.status).toBe(400);
    const tooLarge = await fetch(`${base}/values/x/review`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ decision: "correct", value: "a".repeat(150_000) }),
    });
    expect(tooLarge.status).toBe(413);
    const cutOff = await fetch(`${base}/documents/${docId}/versions`, {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: '--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n%PDF',
    });
    expect(cutOff.status).toBe(400);
    expect((await fetch(`${base}/documents/${docId}/versions/99999999999/runs`)).status).toBe(404);
    expect((await fetch(`${base}/documents/${docId}/versions/99999999999`)).status).toBe(404);
    expect((await uploadVersion(docId, "v2")).status).toBe(201); // the server is still fine
  });

  it("approvals racing uploads never land on a version that is no longer the newest, and are never lost", async () => {
    for (let round = 0; round < 10; round++) {
      await emptyTables(prisma);
      const docId = await createInvoice();
      await extract(docId, 1, V1, INVOICE_V1_TEXT);
      const vendor = (await byField(docId)).vendor_name;
      const [approval, upload] = await Promise.all([approve(vendor.id), uploadVersion(docId, `v2-${round}`)]);
      expect(upload.status).toBe(201);
      await extract(docId, 2, V2, INVOICE_V2_TEXT);
      const v2Vendor = (await byField(docId)).vendor_name;
      if (approval.status === 200) {
        expect(v2Vendor.state).toBe("carried_over");
      } else {
        expect(approval.status).toBe(409);
        expect(v2Vendor.state).toBe("pending");
        expect(await prisma.review.count({ where: { valueId: vendor.id } })).toBe(0);
      }
    }
  }, 60_000);
});
