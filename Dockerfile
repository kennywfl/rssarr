FROM oven/bun:1 AS builder
WORKDIR /app

COPY package.json bun.lock yarn.lock index.html ./
COPY public ./public
COPY server ./server
COPY src ./src
RUN bun install --frozen-lockfile
RUN bun run build

FROM node:22-slim
WORKDIR /usr/src/app
COPY --from=builder /app/dist ./
EXPOSE 12306
VOLUME /usr/src/app/data
CMD ["node", "index.mjs"]
