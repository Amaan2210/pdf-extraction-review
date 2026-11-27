import express, { type Express } from "express";
import type { HealthReply } from "@lomi/contracts";
import { documentRoutes, errorHandler, type DocumentDeps } from "./documents.js";
import { reviewRoutes, type ReviewDeps } from "./reviews.js";

/** What the app needs from the outside world. Passed in so tests can fake it. */
export type AppDeps = {
  postgresReachable: () => Promise<boolean>;
  redisReachable: () => Promise<boolean>;
  /** The document routes. Left out by tests that only need /health. */
  documents?: DocumentDeps;
  /** The review route. Left out by tests that only need /health. */
  reviews?: ReviewDeps;
};

export function createApp(deps: AppDeps): Express {
  const app = express();

  // Postgres and Redis reachable or not. `ok` follows Postgres only: without
  // Redis the app still takes uploads and reviews, and extraction waits until
  // Redis is back. 200 when Postgres is reachable, 503 when it is not.
  let redisWasUp = true;
  app.get("/health", async (_req, res) => {
    const [postgres, redis] = await Promise.all([deps.postgresReachable(), deps.redisReachable()]);
    if (redis !== redisWasUp) {
      if (redis) console.log("health: Redis is back; extraction carries on");
      else console.warn("health: WARNING Redis unreachable; uploads are saved as queued, extraction waits");
      redisWasUp = redis;
    }
    const reply: HealthReply = { ok: postgres, postgres, redis };
    res.status(reply.ok ? 200 : 503).json(reply);
  });

  if (deps.documents) app.use(documentRoutes(deps.documents));
  if (deps.reviews) app.use(reviewRoutes(deps.reviews));
  app.use(errorHandler);

  return app;
}
