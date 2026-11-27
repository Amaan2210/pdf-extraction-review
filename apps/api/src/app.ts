import express, { type Express } from "express";
import type { HealthReply } from "@lomi/contracts";
import { documentRoutes, errorHandler, type DocumentDeps } from "./documents.js";

/** What the app needs from the outside world. Passed in so tests can fake it. */
export type AppDeps = {
  postgresReachable: () => Promise<boolean>;
  redisReachable: () => Promise<boolean>;
  /** The document routes. Left out by tests that only need /health. */
  documents?: DocumentDeps;
};

export function createApp(deps: AppDeps): Express {
  const app = express();

  // Postgres and Redis reachable or not. 200 when both are, 503 when either is not.
  app.get("/health", async (_req, res) => {
    const [postgres, redis] = await Promise.all([deps.postgresReachable(), deps.redisReachable()]);
    const reply: HealthReply = { ok: postgres && redis, postgres, redis };
    res.status(reply.ok ? 200 : 503).json(reply);
  });

  if (deps.documents) app.use(documentRoutes(deps.documents));
  app.use(errorHandler);

  return app;
}
