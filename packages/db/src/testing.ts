// Helpers for tests that need a real Postgres (the claim, lease and save rules
// only mean something against the real database).
//
// Set TEST_DATABASE_URL, for example
//   postgresql://lomi:lomi@127.0.0.1:5433/lomi_test
// Each test suite gets its own database next to it ("lomi_test_worker", ...),
// so suites running at the same time cannot disturb each other. The live
// "lomi" database is never used. Without TEST_DATABASE_URL these tests skip.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

export const testDatabaseConfigured = Boolean(process.env.TEST_DATABASE_URL);

/** Make (or update) the suite's own database with the migrations, and connect to it. */
export function connectTestDatabase(suite: string): PrismaClient {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error("TEST_DATABASE_URL is not set");
  const url = new URL(base);
  url.pathname = `/${url.pathname.slice(1)}_${suite}`;
  if (url.pathname === "/lomi") throw new Error("Refusing to run tests on the live database");

  const dbDir = fileURLToPath(new URL("..", import.meta.url));
  const prismaCli = fileURLToPath(new URL("../node_modules/prisma/build/index.js", import.meta.url));
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: dbDir,
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: "pipe",
  });
  return new PrismaClient({ datasourceUrl: url.toString() });
}

/** Empty every table, children first. */
export async function emptyTables(prisma: PrismaClient): Promise<void> {
  await prisma.review.updateMany({ data: { carriedFromReviewId: null } });
  await prisma.review.deleteMany();
  await prisma.extractedValue.deleteMany();
  await prisma.llmTry.deleteMany();
  await prisma.documentVersion.deleteMany();
  await prisma.document.deleteMany();
}
