// The worker: takes notes from the queue and extracts versions, and runs the
// checker at start-up and every 10 seconds.

import { rm, writeFile } from "node:fs/promises";
import { createPrismaClient, postgresReachable } from "@lomi/db";
import { addExtractionJob, EXTRACTION_QUEUE, type ExtractionJob } from "@lomi/queue";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { runChecker } from "./checker.js";
import { LIMITS, loadExpectedFields, readSettings } from "./config.js";
import { extractVersion, type ExtractDeps } from "./extract.js";
import { AnthropicLlm } from "./llm.js";
import { waitForServices } from "./wait.js";

// The Docker health check reads this file's age: it is rewritten every 30 s
// while the worker is working, and older than a minute means unhealthy.
const READY_FILE = process.env.WORKER_READY_FILE ?? "/tmp/worker-ready";
const HEARTBEAT_EVERY_MS = 30_000;
const CHECK_EVERY_MS = 10_000;
const CONCURRENCY = 3;

const settings = readSettings();
const log = (line: string) => console.log(line);
const prisma = createPrismaClient();

// The queue consumer's connection. BullMQ requires maxRetriesPerRequest: null
// for a worker: it waits for jobs and reconnects by itself.
const workerRedis = new Redis(settings.redisUrl, { maxRetriesPerRequest: null });
// The checker's connection fails fast when Redis is down, like the API's, so
// a dead Redis cannot hold up the checker. It retries on its next run.
const checkerRedis = new Redis(settings.redisUrl, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
});
for (const r of [workerRedis, checkerRedis]) r.on("error", (error) => console.error("redis:", error.message));

async function redisReachable(): Promise<boolean> {
  try {
    return (await checkerRedis.ping()) === "PONG";
  } catch {
    return false;
  }
}

const deps: ExtractDeps = {
  prisma,
  expectedFields: loadExpectedFields(),
  limits: LIMITS,
  apiKey: settings.apiKey,
  model: settings.model,
  pauseMs: settings.pauseMs,
  makeLlm: (apiKey) => new AnthropicLlm(apiKey),
  log,
};

// A file left by an earlier run of this container must not count as ready.
await rm(READY_FILE, { force: true });
// Wait for Postgres only. The app runs without Redis: extraction pauses and
// BullMQ reconnects by itself when Redis comes back.
await waitForServices([{ name: "postgres", reachable: () => postgresReachable(prisma) }], {
  attempts: 30,
  delayMs: 2000,
  log,
});
if (!(await redisReachable())) log("worker: Redis is down; extraction is paused until it comes back");
log(`worker: model ${settings.model}, API key ${settings.apiKey ? "set" : "NOT set"}, pause ${settings.pauseMs} ms`);

const queue = new Queue<ExtractionJob>(EXTRACTION_QUEUE, { connection: checkerRedis });
queue.on("error", (error) => console.error("queue:", error.message));

// Every extraction outcome, success or failure, is written to Postgres and
// the job completes normally (R2). Only an unexpected error (Postgres down
// at claim time) fails the job; the version is still `queued` then, so the
// checker writes a new note.
const worker = new Worker<ExtractionJob>(
  EXTRACTION_QUEUE,
  async (job) => extractVersion(deps, job.data.versionId),
  { connection: workerRedis, concurrency: CONCURRENCY },
);
// After a FLUSHALL the active job's lock is gone and BullMQ reports
// "Missing lock" when it completes. The result is already in Postgres: log it.
worker.on("error", (error) => console.error("worker:", error.message));
worker.on("failed", (job, error) => console.error(`job ${job?.id}: queue error: ${error.message}`));

let checking = false;
let lastCheckDoneAt = 0;
async function check() {
  if (checking) return;
  checking = true;
  try {
    await runChecker(prisma, (id) => addExtractionJob(queue, id), log);
  } catch (error) {
    console.error("checker:", (error as Error).message);
  } finally {
    checking = false;
    lastCheckDoneAt = Date.now();
  }
}

// Heartbeat: rewrite the file only while checker runs keep finishing. A worker
// that is stuck (its checker never finishes) stops beating and turns unhealthy.
async function heartbeat() {
  if (Date.now() - lastCheckDoneAt > 2 * HEARTBEAT_EVERY_MS) {
    console.error("worker: checker has not finished a run for a minute; not marking healthy");
    return;
  }
  await writeFile(READY_FILE, new Date().toISOString()).catch((error) => console.error("heartbeat:", error.message));
}

await check();
const checkTimer = setInterval(check, CHECK_EVERY_MS);
await heartbeat();
const heartbeatTimer = setInterval(heartbeat, HEARTBEAT_EVERY_MS);
log("worker: ready");

// On stop, do not wait for a running extraction: its lease runs out and the
// checker puts it back (B1). Waiting could not finish it anyway.
async function shutdown() {
  clearInterval(checkTimer);
  clearInterval(heartbeatTimer);
  await rm(READY_FILE, { force: true });
  // Bounded, so a dead Redis cannot hold up the stop.
  await Promise.race([worker.close(true).catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
  workerRedis.disconnect();
  checkerRedis.disconnect();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
