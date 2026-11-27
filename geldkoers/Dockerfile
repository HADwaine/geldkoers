ARG BUILD_FROM=node:22-bookworm-slim
FROM ${BUILD_FROM} AS builder

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install

COPY tsconfig.json tsconfig.server.json vite.config.ts tailwind.config.cjs postcss.config.cjs ./
COPY shared ./shared
COPY server ./server
COPY web ./web

RUN npm run build
RUN npm prune --omit=dev

FROM ${BUILD_FROM} AS runner

RUN apt-get update && apt-get install -y --no-install-recommends jq ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV HA_ADDON=true
ENV S6_KEEP_ENV=1
ENV PORT=8099
ENV DATA_DIR=/data

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/dist ./dist
COPY run.sh /run.sh
RUN chmod +x /run.sh

EXPOSE 8099
CMD ["/run.sh"]
