// Entry point for `pnpm --filter @lomi/db seed`. Run on start-up after migrations.
import { fileURLToPath } from "node:url";
import { createPrismaClient } from "./index.js";
import { seed } from "./seed.js";

const fixturesDir = process.env.FIXTURES_DIR ?? fileURLToPath(new URL("../../../fixtures", import.meta.url));
const prisma = createPrismaClient();

try {
  const created = await seed(prisma, fixturesDir);
  console.log(created.length ? `seed: created ${created.join(", ")}` : "seed: nothing to create");
} finally {
  await prisma.$disconnect();
}
