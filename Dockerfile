FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS base
USER root
RUN apk add --no-cache git ripgrep ca-certificates libstdc++ \
    && addgroup -g 65532 reviewer \
    && adduser -D -H -u 65532 -G reviewer -h /nonexistent reviewer
WORKDIR /app
COPY package.json bun.lock ./

FROM base AS test
RUN bun install --frozen-lockfile --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
COPY tests ./tests
USER 65532:65532
ENTRYPOINT []
CMD ["bun", "test"]

FROM base AS production
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY src ./src
USER 65532:65532
EXPOSE 8080
ENTRYPOINT []
CMD ["bun", "--no-env-file", "src/api.ts"]
