ARG BUILD_FROM=ghcr.io/home-assistant/base:latest
FROM ${BUILD_FROM} AS builder

RUN apk add --no-cache nodejs npm python3 make g++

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

RUN apk add --no-cache nodejs libstdc++ jq bash ca-certificates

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
RUN sed -i 's/\r$//' /run.sh && chmod +x /run.sh

EXPOSE 8099
CMD ["/run.sh"]
