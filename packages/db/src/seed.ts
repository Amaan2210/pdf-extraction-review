// Seed: version 1 of each sample document in fixtures/documents.json (R6).
//
// It creates only documents that are missing and never updates a row that
// exists, so a restart cannot reset a document that was extracted or reviewed.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DocumentType, type PrismaClient } from "@prisma/client";

export type Manifest = {
  id: string;
  type: string;
  title: string;
  versions: { version: number; file: string }[];
}[];

export type SeedItem = { id: string; type: DocumentType; title: string; file: string };

/** Pick version 1 of each document. Later versions are left for upload. */
export function planSeed(manifest: Manifest): SeedItem[] {
  return manifest.map((doc) => {
    const first = doc.versions.find((v) => v.version === 1);
    if (!first) throw new Error(`${doc.id} has no version 1 in the manifest`);
    if (!isDocumentType(doc.type)) throw new Error(`${doc.id} has an unknown type "${doc.type}"`);
    return { id: doc.id, type: doc.type, title: doc.title, file: first.file };
  });
}

function isDocumentType(type: string): type is DocumentType {
  return (Object.values(DocumentType) as string[]).includes(type);
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Returns the ids it created. Documents that exist are skipped untouched. */
export async function seed(prisma: PrismaClient, fixturesDir: string): Promise<string[]> {
  const manifest = JSON.parse(await readFile(path.join(fixturesDir, "documents.json"), "utf8")) as Manifest;
  const created: string[] = [];

  for (const item of planSeed(manifest)) {
    const exists = await prisma.document.findUnique({ where: { id: item.id }, select: { id: true } });
    if (exists) continue;

    const pdf = await readFile(path.join(fixturesDir, item.file));
    try {
      // Document and version 1 in one save: both or neither.
      await prisma.document.create({
        data: {
          id: item.id,
          type: item.type,
          title: item.title,
          versions: {
            create: { versionNumber: 1, status: "queued", pdf, fileHash: sha256(pdf) },
          },
        },
      });
      created.push(item.id);
    } catch (error) {
      // Another process created it between our check and our save: leave it alone.
      if ((error as { code?: string }).code === "P2002") continue;
      throw error;
    }
  }
  return created;
}
