# OneHome ... just another Family Hub
# Multi-stage Dockerfile for Windows (Docker Desktop / WSL2) and Linux

FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig*.json vite.config.ts index.html ./
COPY shared ./shared
COPY server ./server
COPY src ./src

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3100
ENV TZ=Europe/Berlin

# Network utilities for LAN discovery + ffmpeg for RTSP camera streams, snapshots & recordings
RUN apk add --no-cache ffmpeg iputils tzdata

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

RUN mkdir -p /app/data/recordings /app/data/motion /app/data/profile-backgrounds /app/data/profile-avatars
VOLUME ["/app/data"]

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'if [ "$HTTPS" = "true" ]; then wget -qO- --no-check-certificate "https://127.0.0.1:${PORT:-3100}/api/admin/auth/status"; else wget -qO- "http://127.0.0.1:${PORT:-3100}/api/admin/auth/status"; fi' || exit 1

# Last on purpose: a new commit must not invalidate the cache of the apk/npm layers above
ARG BUILD_COMMIT=unknown
ENV BUILD_COMMIT=${BUILD_COMMIT}

CMD ["node", "dist-server/server/index.js"]
