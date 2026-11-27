import { createPrismaClient, postgresReachable } from "@lomi/db";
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

const app = createApp({ postgresReachable: () => postgresReachable(prisma), redisReachable });
const server = app.listen(port, () => console.log(`api: listening on ${port}`));

async function shutdown() {
  server.close();
  redis.disconnect();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
