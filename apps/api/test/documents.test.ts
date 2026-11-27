// The document routes against a real Postgres. Needs TEST_DATABASE_URL.

import type { AddressInfo } from "node:net";
import { DocumentDetailReply, DocumentListReply, DocumentReply } from "@lomi/contracts";
import type { PrismaClient } from "@lomi/db";
import { connectTestDatabase, emptyTables, testDatabaseConfigured } from "@lomi/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { MAX_PDF_BYTES } from "../src/documents.js";

const run = describe.skipIf(!testDatabaseConfigured);
let prisma: PrismaClient;
let base: string;
let close: () => void;
let notes: string[];
/** When set, the queue never answers, as if Redis hung. */
let queueHangs = false;

function pdf(size = 200): Blob {
  const bytes = Buffer.alloc(size, " ");
  bytes.write("%PDF-1.4\n");
  return new Blob([bytes], { type: "application/pdf" });
}

async function upload(fields: Record<string, string>, file: Blob | null = pdf()) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append("file", file, "my-invoice.pdf");
  return fetch(`${base}/documents`, { method: "POST", body: form });
}

run("document routes", () => {
  beforeAll(async () => {
    prisma = connectTestDatabase("api");
    const app = createApp({
      postgresReachable: async () => true,
      redisReachable: async () => true,
      documents: {
        prisma,
        enqueue: (versionId) => {
          notes.push(versionId);
          return queueHangs ? new Promise(() => {}) : Promise.resolve();
        },
        knownTypes: ["invoice", "lease", "market_report"],
        log: () => {},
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
    queueHangs = false;
  });

  it("POST /documents saves the document and version 1 as queued, answers 201, then adds the note", async () => {
    const res = await upload({ type: "invoice" });
    expect(res.status).toBe(201);
    const doc = DocumentReply.parse(await res.json());
    expect(doc).toMatchObject({ title: "my-invoice", type: "invoice", currentVersion: 1, status: "queued" });
    const [version] = await prisma.documentVersion.findMany({ where: { documentId: doc.id } });
    expect(version).toMatchObject({ status: "queued", versionNumber: 1 });
    expect(version.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(notes).toEqual([version.id]);
  });

  it("answers at once even when the queue never answers", async () => {
    queueHangs = true;
    const started = Date.now();
    const res = await upload({ type: "lease", title: "Lease" });
    expect(res.status).toBe(201);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("refuses a type that is not in expected-fields.json", async () => {
    const res = await upload({ type: "receipt" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/invoice, lease, market_report/);
  });

  it("refuses a file that is not a PDF", async () => {
    const res = await upload({ type: "invoice" }, new Blob(["hello"], { type: "application/pdf" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not a PDF/);
  });

  it("refuses an upload without a file", async () => {
    const res = await upload({ type: "invoice" }, null);
    expect(res.status).toBe(400);
  });

  it("accepts a PDF of exactly 10 MB and refuses one byte more", async () => {
    expect((await upload({ type: "invoice" }, pdf(MAX_PDF_BYTES))).status).toBe(201);
    const res = await upload({ type: "invoice" }, pdf(MAX_PDF_BYTES + 1));
    expect(res.status).toBe(413);
    expect((await res.json()).error).toBe("The PDF is larger than 10 MB.");
  });

  it("GET /documents lists documents without values; GET /documents/:id has the values", async () => {
    const doc = DocumentReply.parse(await (await upload({ type: "invoice" })).json());
    const version = await prisma.documentVersion.findFirstOrThrow({ where: { documentId: doc.id } });
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: "extracted" } });
    await prisma.extractedValue.createMany({
      data: [
        { versionId: version.id, field: "invoice_number", fieldType: "string", value: "INV-1", quote: "Invoice Number: INV-1" },
        { versionId: version.id, field: "due_date", fieldType: "date", gapKind: "not_found", gapReason: "Not printed." },
      ],
    });

    const list = DocumentListReply.parse(await (await fetch(`${base}/documents`)).json());
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("values");
    expect(list[0].progress).toEqual({ pending: 2, approved: 0, corrected: 0, carriedOver: 0, total: 2 });

    const detail = DocumentDetailReply.parse(await (await fetch(`${base}/documents/${doc.id}`)).json());
    expect(detail.status).toBe("extracted");
    expect(detail.values.map((v) => [v.field, v.value, v.gapKind, v.state])).toEqual([
      ["invoice_number", "INV-1", null, "pending"],
      ["due_date", null, "not_found", "pending"],
    ]);
    expect((await fetch(`${base}/documents/nope`)).status).toBe(404);
  });

  it("POST /documents/:id/retry puts a failed version back once, and is a no-op otherwise", async () => {
    const doc = DocumentReply.parse(await (await upload({ type: "invoice" })).json());
    notes = [];

    // Not failed: no-op.
    let res = await fetch(`${base}/documents/${doc.id}/retry`, { method: "POST" });
    expect(DocumentReply.parse(await res.json()).status).toBe("queued");
    expect(notes).toEqual([]);

    const version = await prisma.documentVersion.findFirstOrThrow({ where: { documentId: doc.id } });
    await prisma.documentVersion.update({
      where: { id: version.id },
      data: { status: "failed", failureReason: "boom", tryCount: 3 },
    });
    const [a, b] = await Promise.all([
      fetch(`${base}/documents/${doc.id}/retry`, { method: "POST" }),
      fetch(`${base}/documents/${doc.id}/retry`, { method: "POST" }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(notes).toEqual([version.id]);
    expect(await prisma.documentVersion.findUniqueOrThrow({ where: { id: version.id } })).toMatchObject({
      status: "queued",
      tryCount: 0,
      failureReason: null,
    });
    res = await fetch(`${base}/documents/nope/retry`, { method: "POST" });
    expect(res.status).toBe(404);
  });

  it("GET /documents/:id/versions/:n/runs lists every Claude call, oldest first", async () => {
    const doc = DocumentReply.parse(await (await upload({ type: "invoice" })).json());
    const runsOf = (n: string | number) => fetch(`${base}/documents/${doc.id}/versions/${n}/runs`);

    // No call yet.
    expect(await (await runsOf(1)).json()).toEqual([]);

    const version = await prisma.documentVersion.findFirstOrThrow({ where: { documentId: doc.id } });
    const common = { versionId: version.id, model: "claude-opus-5-5", prompt: "the prompt" };
    await prisma.llmTry.create({
      data: { ...common, claimId: "a", startedAt: new Date("2026-11-27T10:00:00Z"), error: "The Anthropic API key was rejected." },
    });
    await prisma.llmTry.create({
      data: {
        ...common,
        claimId: "b",
        startedAt: new Date("2026-11-27T10:05:00Z"),
        finishedAt: new Date("2026-11-27T10:05:04Z"),
        rawReply: "{}",
        stopReason: "end_turn",
        inputTokens: 900,
        outputTokens: 200,
        durationMs: 4000,
        firstPieceMs: 1200,
      },
    });

    const runs = await (await runsOf(1)).json();
    expect(runs).toEqual([
      expect.objectContaining({ startedAt: "2026-11-27T10:00:00.000Z", error: "The Anthropic API key was rejected.", rawReply: null }),
      expect.objectContaining({
        model: "claude-opus-5-5",
        prompt: "the prompt",
        rawReply: "{}",
        stopReason: "end_turn",
        error: null,
        inputTokens: 900,
        outputTokens: 200,
        durationMs: 4000,
        firstPieceMs: 1200,
        finishedAt: "2026-11-27T10:05:04.000Z",
      }),
    ]);

    expect((await runsOf(2)).status).toBe(404);
    expect((await fetch(`${base}/documents/nope/versions/1/runs`)).status).toBe(404);
    expect((await runsOf(0)).status).toBe(400);
  });
});
