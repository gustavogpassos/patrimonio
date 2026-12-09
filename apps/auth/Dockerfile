FROM oven/bun:1.4.3
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
ENV PORT=8790
EXPOSE 8790
CMD ["bun", "src/server/index.ts"]
