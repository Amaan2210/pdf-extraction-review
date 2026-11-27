// Document routes: upload, new version, list, detail, progress, versions, runs, retry.
//
// No route calls the LLM. An upload saves to Postgres, answers, and only then
// adds the note to the queue, without waiting for it (B1, R3).

import { createHash } from "node:crypto";
import {
  CreateDocumentForm,
  IdParams,
  VersionParams,
  type ErrorReply,
  type VersionDetailReply,
  type VersionListReply,
} from "@lomi/contracts";
import { requeueFailedVersion, type PrismaClient } from "@lomi/db";
import { Router, type ErrorRequestHandler, type Response } from "express";
import multer from "multer";
import { documentInclude, presentDocument, presentVersionValues } from "./present.js";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/**
 * One Claude call, as GET /documents/:id/versions/:n/runs returns it. Kept
 * here, not in @lomi/contracts, because the page does not show runs.
 */
export type RunReply = {
  model: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  firstPieceMs: number | null;
  stopReason: string | null;
  error: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  prompt: string;
  rawReply: string | null;
};

export type DocumentDeps = {
  prisma: PrismaClient;
  /** Add the note "extract this version". Never awaited by a route. */
  enqueue: (versionId: string) => Promise<void>;
  /** The keys of fixtures/expected-fields.json. */
  knownTypes: string[];
  log: (line: string) => void;
};

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PDF_BYTES, files: 1 } });

export function fail(res: Response, status: number, error: string) {
  const body: ErrorReply = { error };
  res.status(status).json(body);
}

export function documentRoutes(deps: DocumentDeps): Router {
  const { prisma } = deps;
  const router = Router();

  /** Add the note in the background. If it fails, the checker writes it later. */
  function addNote(versionId: string) {
    deps.enqueue(versionId).catch((error: Error) =>
      deps.log(`api: could not add the note for ${versionId} (the checker will): ${error.message}`),
    );
  }

  async function loadDocument(id: string, withValues: boolean) {
    const row = await prisma.document.findUnique({ where: { id }, include: documentInclude });
    return row && presentDocument(row, withValues);
  }

  router.post("/documents", upload.single("file"), async (req, res) => {
    const form = CreateDocumentForm.safeParse(req.body);
    if (!form.success || !deps.knownTypes.includes(form.data.type)) {
      return fail(res, 400, `"type" must be one of: ${deps.knownTypes.join(", ")}.`);
    }
    const file = req.file;
    if (!file) return fail(res, 400, 'Attach the PDF as the form field "file".');
    if (!isPdf(file)) return fail(res, 400, "The file is not a PDF.");

    const title = form.data.title ?? file.originalname.replace(/\.pdf$/i, "");
    // One save: the document and version 1, both or neither (step 1).
    const row = await prisma.document.create({
      data: {
        type: form.data.type,
        title,
        versions: {
          create: {
            versionNumber: 1,
            status: "queued",
            pdf: new Uint8Array(file.buffer),
            fileHash: hashOf(file.buffer),
          },
        },
      },
      include: { versions: { select: { id: true } } },
    });

    const reply = await loadDocument(row.id, false);
    res.status(201).json(reply);
    addNote(row.versions[0].id);
  });

  // A new version (B6, newest wins). One transaction: take the document lock,
  // read the newest version, and then either do nothing (same file) or mark
  // any earlier version still queued or extracting as superseded and add the
  // next version number. The lock makes two uploads at once queue up, so they
  // get different numbers.
  router.post("/documents/:id/versions", upload.single("file"), async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const file = req.file;
    if (!file) return fail(res, 400, 'Attach the PDF as the form field "file".');
    if (!isPdf(file)) return fail(res, 400, "The file is not a PDF.");
    const fileHash = hashOf(file.buffer);

    const outcome = await prisma.$transaction(async (tx) => {
      const locked = await tx.document.updateMany({ where: { id }, data: { touchedAt: new Date() } });
      if (locked.count === 0) return "missing" as const;
      const newest = await tx.documentVersion.findFirstOrThrow({
        where: { documentId: id },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true, fileHash: true },
      });
      if (newest.fileHash === fileHash) return "same file" as const;
      await tx.documentVersion.updateMany({
        where: { documentId: id, status: { in: ["queued", "extracting"] } },
        data: { status: "superseded", leaseExpiresAt: null },
      });
      const created = await tx.documentVersion.create({
        data: { documentId: id, versionNumber: newest.versionNumber + 1, status: "queued", pdf: new Uint8Array(file.buffer), fileHash },
        select: { id: true },
      });
      return created;
    });

    if (outcome === "missing") return fail(res, 404, "No document with this id.");
    const reply = await loadDocument(id, false);
    if (outcome === "same file") return res.status(200).json(reply);
    res.status(201).json(reply);
    addNote(outcome.id);
  });

  router.get("/documents", async (_req, res) => {
    const rows = await prisma.document.findMany({ orderBy: { createdAt: "asc" }, include: documentInclude });
    res.json(rows.map((row) => presentDocument(row, false)));
  });

  router.get("/documents/:id", async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const reply = await loadDocument(id, true);
    if (!reply) return fail(res, 404, "No document with this id.");
    res.json(reply);
  });

  router.get("/documents/:id/progress", async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const reply = await loadDocument(id, false);
    if (!reply) return fail(res, 404, "No document with this id.");
    res.json(reply.progress);
  });

  router.get("/documents/:id/versions", async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const row = await prisma.document.findUnique({
      where: { id },
      select: { versions: { orderBy: { versionNumber: "asc" }, select: { versionNumber: true, status: true, createdAt: true } } },
    });
    if (!row) return fail(res, 404, "No document with this id.");
    const reply: VersionListReply = row.versions.map((v) => ({
      version: v.versionNumber,
      status: v.status,
      createdAt: v.createdAt.toISOString(),
    }));
    res.json(reply);
  });

  // One version, with its own values, reviews and parsed text (C6): an old
  // version's quotes are always shown against that version's text.
  router.get("/documents/:id/versions/:n", async (req, res) => {
    const params = VersionParams.safeParse(req.params);
    if (!params.success) return fail(res, 400, "The version number must be a whole number from 1.");
    const { id, n } = params.data;
    const row = await prisma.document.findUnique({ where: { id }, include: documentInclude });
    const values = row && presentVersionValues(row, n);
    if (!row || !values) return fail(res, 404, "No such document or version.");
    const version = await prisma.documentVersion.findUniqueOrThrow({
      where: { documentId_versionNumber: { documentId: id, versionNumber: n } },
      select: { status: true, text: true },
    });
    const reply: VersionDetailReply = { version: n, status: version.status, values, text: version.text };
    res.json(reply);
  });

  // Every Claude call for one version, oldest first (C9): model, error,
  // prompt, raw reply, tokens and times. For checking what happened on a try.
  router.get("/documents/:id/versions/:n/runs", async (req, res) => {
    const params = VersionParams.safeParse(req.params);
    if (!params.success) return fail(res, 400, "The version number must be a whole number from 1.");
    const { id, n } = params.data;
    // The column is a 32-bit integer; a larger number cannot be a version.
    if (n > 2_147_483_647) return fail(res, 404, "No such document or version.");
    const version = await prisma.documentVersion.findUnique({
      where: { documentId_versionNumber: { documentId: id, versionNumber: n } },
      select: { llmTries: { orderBy: { startedAt: "asc" } } },
    });
    if (!version) return fail(res, 404, "No such document or version.");
    const reply: RunReply[] = version.llmTries.map((t) => ({
      model: t.model,
      startedAt: t.startedAt.toISOString(),
      finishedAt: t.finishedAt?.toISOString() ?? null,
      durationMs: t.durationMs,
      firstPieceMs: t.firstPieceMs,
      stopReason: t.stopReason,
      error: t.error,
      inputTokens: t.inputTokens,
      outputTokens: t.outputTokens,
      prompt: t.prompt,
      rawReply: t.rawReply,
    }));
    res.json(reply);
  });

  // Only acts when the newest version is `failed`. Anything else is a no-op
  // that returns the document as it is (B2).
  router.post("/documents/:id/retry", async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const exists = await prisma.document.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return fail(res, 404, "No document with this id.");
    const versionId = await requeueFailedVersion(prisma, id);
    res.json(await loadDocument(id, false));
    if (versionId) addNote(versionId);
  });

  return router;
}

function isPdf(file: Express.Multer.File): boolean {
  return file.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"));
}

function hashOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Upload errors as clear 4xx replies, anything else as 500. */
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  void _next;
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") return fail(res, 413, "The PDF is larger than 10 MB.");
    return fail(res, 400, `Upload refused: ${error.message}`);
  }
  // An upload cut off part-way (busboy's message; it carries no status).
  if (error instanceof Error && error.message === "Unexpected end of form") {
    return fail(res, 400, "The upload was cut off. Send the file again.");
  }
  // express.json() refusing a body: not JSON (400) or too large (413).
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 413) return fail(res, 413, "The request is too large.");
  if (typeof status === "number" && status >= 400 && status < 500) {
    return fail(res, status, "The request could not be read. Send valid JSON.");
  }
  console.error("api:", error);
  fail(res, 500, "Something went wrong on the server.");
};
