# One image build for the whole monorepo.
#   target "app": api and worker (same image, different start command)
#   target "web": nginx serving the built React page

FROM node:24-bookworm-slim AS app
# Prisma's query engine needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.23.0
WORKDIR /app

# Install first, from the package files only, so code changes reuse this layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/extraction/package.json packages/extraction/
COPY packages/queue/package.json packages/queue/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm turbo run build

FROM nginx:1.29-alpine AS web
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=app /app/apps/web/dist /usr/share/nginx/html
