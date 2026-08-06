# Build both pinned upstream submodules into one immutable runtime image. The
# management page is copied from the recorded Management Center commit so the
# backend never downloads an unpinned "latest" asset at runtime.
FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4 AS panel
WORKDIR /panel
COPY vendor/cliproxyapi-management-center/package.json vendor/cliproxyapi-management-center/bun.lock ./
RUN bun install --frozen-lockfile
COPY vendor/cliproxyapi-management-center/ ./
RUN bun run build

FROM golang:1.26-bookworm@sha256:6c5605ab3a9a9fb3c4eafe5b3d63cdbf3881caf113262b67862547b54a9db599 AS server
WORKDIR /src
COPY vendor/cliproxyapi/go.mod vendor/cliproxyapi/go.sum ./
RUN go mod download
COPY vendor/cliproxyapi/ ./
ARG VERSION=nu11ified-pinned
ARG COMMIT=unknown
ARG BUILD_DATE=reproducible
RUN CGO_ENABLED=1 GOOS=linux go build -buildvcs=false -trimpath \
    -ldflags="-s -w -X 'main.Version=${VERSION}' -X 'main.Commit=${COMMIT}' -X 'main.BuildDate=${BUILD_DATE}'" \
    -o /CLIProxyAPI ./cmd/server/

FROM debian:bookworm@sha256:813017f3d62be4b5891a7acca6a01bdcd4b8513daa81b1ab99d3a50385b26931
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tzdata && \
    rm -rf /var/lib/apt/lists/* && \
    useradd --system --home-dir /state --uid 10001 cliproxy && \
    mkdir -p /app/static /state/auth /state/logs && \
    chown -R cliproxy:cliproxy /app /state
COPY --from=server /CLIProxyAPI /app/CLIProxyAPI
COPY --from=panel /panel/dist/index.html /app/static/management.html
USER cliproxy:cliproxy
WORKDIR /app
ENV MANAGEMENT_STATIC_PATH=/app/static/management.html
EXPOSE 8317
ENTRYPOINT ["/app/CLIProxyAPI"]
