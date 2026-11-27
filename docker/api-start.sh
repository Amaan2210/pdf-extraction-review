#!/bin/sh
# API container start-up: migrations, then the seed, then the API.
# The worker waits for the API to be healthy, so it never starts before the tables exist.
set -e
cd /app/packages/db
pnpm run migrate:deploy
pnpm run seed
cd /app/apps/api
exec node dist/main.js
