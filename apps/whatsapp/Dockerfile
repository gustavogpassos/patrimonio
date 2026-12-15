FROM oven/bun:1.4.3
WORKDIR /app
COPY package.json ./
RUN bun install
COPY . .
ENV PORT=8791
EXPOSE 8791
CMD ["bun", "src/server/index.ts"]
