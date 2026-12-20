FROM node:22.15.0-alpine

WORKDIR /app

COPY package.json ./
COPY index.html ./
COPY backend ./backend

RUN mkdir -p /app/data

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DB_PATH=/app/data/bloodbridge.db \
    BB_PROVIDER=inapp

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/server.js"]
