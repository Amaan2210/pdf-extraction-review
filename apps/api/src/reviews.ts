// POST /values/:id/review: approve or correct one value (B5).
//
// The value row is never edited; the review lives beside it, one per value,
// and changing it overwrites it. Only the newest version can be reviewed.
// The check "is this the newest version" happens after taking the document
// lock (T1), so a review either lands before a new version's save, and is
// carried over, or arrives after the upload and gets 409. It never succeeds
// and then goes missing.

import { IdParams, ReviewRequest, type ReviewReply } from "@lomi/contracts";
import type { PrismaClient } from "@lomi/db";
import { checkValue, currencyOf, standardForm } from "@lomi/extraction";
import express, { Router } from "express";
import { fail } from "./documents.js";
import { documentInclude, presentVersionValues } from "./present.js";

export type ReviewDeps = {
  prisma: PrismaClient;
  /** Tests only: runs after the checks, before the transaction, so a test can force an order. */
  beforeSave?: () => Promise<void>;
  /** Tests only: runs inside the transaction, after the lock and the newest-version check, before the write. */
  beforeWrite?: () => Promise<void>;
};

export const OUT_OF_DATE =
  "A newer version of this document has arrived, so this one can no longer be reviewed. Reload the document.";

export function reviewRoutes(deps: ReviewDeps): Router {
  const { prisma } = deps;
  const router = Router();

  router.post("/values/:id/review", express.json(), async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const body = ReviewRequest.safeParse(req.body);
    if (!body.success) {
      const emptyValue = body.error.issues.some((issue) => issue.path[0] === "value");
      return fail(
        res,
        400,
        emptyValue ? "The value is empty." : 'Send {"decision": "approve"} or {"decision": "correct", "value": "...", "note": "..."}.',
      );
    }

    const row = await prisma.extractedValue.findUnique({
      where: { id },
      select: { fieldType: true, currency: true, version: { select: { documentId: true, versionNumber: true, text: true } } },
    });
    if (!row) return fail(res, 404, "No value with this id.");
    const { documentId, versionNumber } = row.version;

    // A correction must fit its field type. It is saved in the same standard
    // form as extracted values, so "$5,320.29" is saved as "5320.29".
    let decision: "approved" | "corrected" = "approved";
    let correctedValue: string | null = null;
    let correctedCurrency: string | null = null;
    let note: string | null = null;
    if (body.data.decision === "correct") {
      const problem = checkValue(row.fieldType, body.data.value);
      if (problem) return fail(res, 400, problem);
      decision = "corrected";
      correctedValue = standardForm(row.fieldType, body.data.value) ?? body.data.value.trim();
      // "€4,000" keeps its €. A plain "4000" takes the value's own currency, or,
      // for a gap, which has none, the one currency the document uses.
      if (row.fieldType === "money") {
        correctedCurrency = currencyOf(body.data.value, "") ?? (row.currency ? null : currencyOf("", row.version.text ?? ""));
      }
      note = body.data.note?.trim() || null;
    }

    await deps.beforeSave?.();

    const saved = await prisma.$transaction(async (tx) => {
      await tx.document.update({ where: { id: documentId }, data: { touchedAt: new Date() } });
      const newest = await tx.documentVersion.findFirstOrThrow({
        where: { documentId },
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      });
      if (newest.versionNumber !== versionNumber) return false;
      await deps.beforeWrite?.();
      // An explicit review clears the carried-over mark and keeps the link to
      // the source review as history (T4).
      const fields = { decision, correctedValue, correctedCurrency, note, carriedOver: false, reviewedAt: new Date() };
      await tx.review.upsert({ where: { valueId: id }, create: { valueId: id, ...fields }, update: fields });
      return true;
    });
    if (!saved) return fail(res, 409, OUT_OF_DATE);

    const doc = await prisma.document.findUniqueOrThrow({ where: { id: documentId }, include: documentInclude });
    const reply: ReviewReply | undefined = presentVersionValues(doc, versionNumber)?.find((v) => v.id === id);
    res.json(reply);
  });

  return router;
}
