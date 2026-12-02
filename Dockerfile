FROM node:22-alpine AS base

WORKDIR /app

# Install production dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy application source
COPY server ./server
COPY public ./public

# Prepare writable data/storage directories owned by non-root node user
RUN mkdir -p /app/data /app/storage /app/storage/.tmp \
  && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DB_PATH=/app/data/cloud_storage.db
ENV STORAGE_LOCAL_PATH=/app/storage
ENV TEMP_UPLOAD_DIR=/app/storage/.tmp

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/index.js"]
