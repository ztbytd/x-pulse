FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1

FROM base AS build
ENV NODE_ENV=development
RUN npm install --global pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/core/package.json ./packages/core/package.json
COPY packages/database/package.json ./packages/database/package.json
COPY packages/gateway/package.json ./packages/gateway/package.json
COPY packages/scheduler/package.json ./packages/scheduler/package.json
RUN pnpm install --frozen-lockfile
COPY . .
ENV NODE_ENV=production
ARG NEXT_PUBLIC_BASE_PATH=""
ARG RELEASE_REVISION="development"
ENV NEXT_PUBLIC_BASE_PATH=${NEXT_PUBLIC_BASE_PATH} RELEASE_REVISION=${RELEASE_REVISION}
RUN pnpm db:generate && pnpm build

FROM base AS runtime
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
EXPOSE 3000 4000
CMD ["node", "apps/api/dist/server.js"]
