// The worker. For now it only connects to Postgres and Redis, says it is
// ready and stays up. Job handling and the checker come in a later thread.

import { rm, writeFile } from "node:fs/promises";
import { createPrismaClient, postgresReachable } from "@lomi/db";
import { Redis } from "ioredis";
import { waitForServices } from "./wait.js";

// The Docker health check looks for this file.
const READY_FILE = process.env.WORKER_READY_FILE ?? "/tmp/worker-ready";

const prisma = createPrismaClient();
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
redis.on("error", (error) => console.error("redis:", error.message));

async function redisReachable(): Promise<boolean> {
  try {
    return (await redis.ping()) === "PONG";
  } catch {
    return false;
  }
}

async function shutdown() {
  await rm(READY_FILE, { force: true });
  redis.disconnect();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// A file left by an earlier run of this container must not count as ready.
await rm(READY_FILE, { force: true });
await waitForServices(
  [
    { name: "postgres", reachable: () => postgresReachable(prisma) },
    { name: "redis", reachable: redisReachable },
  ],
  { attempts: 30, delayMs: 2000, log: console.log },
);
await writeFile(READY_FILE, new Date().toISOString());
console.log("worker: ready (connected to Postgres and Redis)");
// The open Redis connection keeps the process running.
