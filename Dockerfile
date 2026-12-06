# Multi-stage build for production
FROM node:20-bookworm-slim AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY server ./server
COPY shared ./shared

# Build TypeScript
RUN npm run build

# Build the browser app without any server credentials in the build context.
FROM node:20-bookworm-slim AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client ./
COPY shared /app/shared
RUN npm run build

# Build the LiveKit SIP Phone Bridge Worker.
FROM node:20-bookworm-slim AS worker-builder
WORKDIR /app/livekit-worker
COPY livekit-worker/package*.json ./
RUN npm ci
COPY livekit-worker ./
RUN npm run build

# Production stage
FROM node:20-bookworm-slim AS production

WORKDIR /app

# Install dumb-init for proper signal handling
RUN apt-get update && apt-get install -y --no-install-recommends dumb-init ca-certificates && rm -rf /var/lib/apt/lists/*

# Create non-root user
RUN groupadd -g 1001 voiceai && useradd -u 1001 -g voiceai -m voiceai

# Copy built files
COPY --from=builder --chown=voiceai:voiceai /app/dist ./dist
COPY --from=builder --chown=voiceai:voiceai /app/package*.json ./
COPY --from=client-builder --chown=voiceai:voiceai /app/client/dist ./client/dist
COPY --from=worker-builder --chown=voiceai:voiceai /app/livekit-worker/dist ./livekit-worker/dist
COPY --from=worker-builder --chown=voiceai:voiceai /app/livekit-worker/package*.json ./livekit-worker/
COPY --chown=voiceai:voiceai scripts/start-production.cjs ./scripts/start-production.cjs

# Install production dependencies only
RUN npm ci --omit=dev && npm --prefix livekit-worker ci --omit=dev && npm cache clean --force

# Create necessary directories
RUN mkdir -p logs data && chown -R voiceai:voiceai logs data
ENV NODE_ENV=production VOICEAI_DATA_DIR=/app/data VOICEAI_RUNTIME_MODE=demo VOICEAI_SERVE_CLIENT=true

USER voiceai

EXPOSE 8000

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "scripts/start-production.cjs"]
