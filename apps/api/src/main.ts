import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPrismaClient, postgresReachable } from "@lomi/db";
import { addExtractionJob, EXTRACTION_QUEUE, type ExtractionJob } from "@lomi/queue";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
const prisma = createPrismaClient();

// Fail fast when Redis is down instead of holding commands (B1, R3):
// no offline queue, one try per command, short connect timeout.
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
});
redis.on("error", (error) => console.error("redis:", error.message));

async function redisReachable(): Promise<boolean> {
  try {
    return (await redis.ping()) === "PONG";
  } catch {
    return false;
  }
}

const queue = new Queue<ExtractionJob>(EXTRACTION_QUEUE, { connection: redis });
queue.on("error", (error) => console.error("queue:", error.message));

// The types an upload may have: the keys of fixtures/expected-fields.json.
const fixturesDir = process.env.FIXTURES_DIR ?? fileURLToPath(new URL("../../../fixtures", import.meta.url));
const knownTypes = Object.keys(JSON.parse(readFileSync(`${fixturesDir}/expected-fields.json`, "utf8")));

const app = createApp({
  postgresReachable: () => postgresReachable(prisma),
  redisReachable,
  documents: {
    prisma,
    enqueue: (versionId) => addExtractionJob(queue, versionId),
    knownTypes,
    log: (line) => console.log(line),
  },
  reviews: { prisma },
});
const server = app.listen(port, () => console.log(`api: listening on ${port}`));

async function shutdown() {
  server.close();
  redis.disconnect();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
