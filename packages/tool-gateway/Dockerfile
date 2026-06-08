# syntax=docker/dockerfile:1.20
FROM node:lts-trixie-slim AS base
WORKDIR /app
RUN corepack enable

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc tsconfig.base.json ./
COPY packages/tool-gateway/package.json packages/tool-gateway/
COPY patches/ patches/
RUN pnpm install --frozen-lockfile --filter @paperclipai/tool-gateway...

FROM deps AS build
COPY packages/tool-gateway packages/tool-gateway
RUN pnpm --filter @paperclipai/tool-gateway build

FROM node:lts-trixie-slim AS production
WORKDIR /app
ENV NODE_ENV=production \
  PAPERCLIP_TOOL_GATEWAY_HOST=0.0.0.0 \
  PAPERCLIP_TOOL_GATEWAY_PORT=39210
COPY --from=build /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml /app/.npmrc /app/tsconfig.base.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/tool-gateway/package.json packages/tool-gateway/
COPY --from=build /app/packages/tool-gateway/dist packages/tool-gateway/dist
EXPOSE 39210
CMD ["node", "packages/tool-gateway/dist/server.js"]
