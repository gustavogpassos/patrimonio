FROM oven/bun:1.4.3
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
ENV PORT=8789
EXPOSE 8789
CMD ["bun", "src/server/index.ts"]
