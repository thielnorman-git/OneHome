# OneHome ... just another Smart Home Central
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

# Optional network utilities for LAN discovery on Linux containers
RUN apk add --no-cache iputils tzdata

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3100/api/admin/auth/status || exit 1

CMD ["node", "dist-server/server/index.js"]
