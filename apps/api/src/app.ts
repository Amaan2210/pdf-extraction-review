import express, { type Express } from "express";
import type { HealthReply } from "@lomi/contracts";

/** What the app needs from the outside world. Passed in so tests can fake it. */
export type AppDeps = {
  postgresReachable: () => Promise<boolean>;
  redisReachable: () => Promise<boolean>;
};

export function createApp(deps: AppDeps): Express {
  const app = express();

  // Postgres and Redis reachable or not. 200 when both are, 503 when either is not.
  app.get("/health", async (_req, res) => {
    const [postgres, redis] = await Promise.all([deps.postgresReachable(), deps.redisReachable()]);
    const reply: HealthReply = { ok: postgres && redis, postgres, redis };
    res.status(reply.ok ? 200 : 503).json(reply);
  });

  return app;
}
