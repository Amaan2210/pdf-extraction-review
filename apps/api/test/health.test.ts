import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { HealthReply } from "@lomi/contracts";
import { createApp, type AppDeps } from "../src/app.js";

let close: (() => void) | undefined;
afterEach(() => close?.());

async function getHealth(deps: AppDeps) {
  const server = createApp(deps).listen(0);
  close = () => server.close();
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  return { status: res.status, body: HealthReply.parse(await res.json()) };
}

const up = async () => true;
const down = async () => false;

describe("GET /health", () => {
  it("answers 200 when Postgres and Redis are both reachable", async () => {
    expect(await getHealth({ postgresReachable: up, redisReachable: up })).toEqual({
      status: 200,
      body: { ok: true, postgres: true, redis: true },
    });
  });

  it("stays OK but names Redis when only Redis is down", async () => {
    expect(await getHealth({ postgresReachable: up, redisReachable: down })).toEqual({
      status: 200,
      body: { ok: true, postgres: true, redis: false },
    });
  });

  it("answers 503 and names Postgres when Postgres is down", async () => {
    expect(await getHealth({ postgresReachable: down, redisReachable: up })).toEqual({
      status: 503,
      body: { ok: false, postgres: false, redis: true },
    });
  });
});
