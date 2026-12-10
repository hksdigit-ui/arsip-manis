FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN npm ci || npm install

COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock* package-lock.json* ./
RUN npm ci || npm install

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/tsconfig.json ./tsconfig.json

RUN mkdir -p /app/data/documents /app/data/backups && \
    addgroup -S sipar && adduser -S sipar -G sipar && \
    chown -R sipar:sipar /app

USER sipar
EXPOSE 3000

CMD ["npx", "tsx", "server.ts"]
