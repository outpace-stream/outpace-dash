# syntax=docker/dockerfile:1

# The web app is architecture-independent: build it once on the build platform.
FROM --platform=$BUILDPLATFORM node:26.13.1-alpine3.23 AS web
WORKDIR /src/web
COPY web/package.json web/pnpm-lock.yaml ./
# Install the pnpm version named by packageManager in package.json.
RUN npm install --global --no-fund --no-audit "$(node -p 'require("./package.json").packageManager')"
RUN pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build

# Alpine's Rust targets musl and links statically, so the binary runs on scratch.
# Keep this version equal to rust-toolchain.toml (CI checks it).
FROM rust:1.100.1-alpine3.23 AS server
RUN apk add --no-cache musl-dev
WORKDIR /src
# Build the dependencies first, against stub sources, so source edits reuse this layer.
COPY Cargo.toml Cargo.lock ./
COPY server/Cargo.toml server/
RUN mkdir -p server/src \
    && echo 'fn main() {}' > server/src/main.rs \
    && touch server/src/lib.rs \
    && cargo build --locked --release -p outpace-dash \
    && rm -rf server/src
COPY server/src server/src
COPY --from=web /src/web/dist web/dist
# Make Cargo rebuild the crate itself (the stub's build output is newer than the copies).
RUN touch server/src/main.rs server/src/lib.rs \
    && cargo build --locked --release -p outpace-dash \
    && cp target/release/outpace-dash /outpace-dash

# Files for the scratch image: a passwd/group entry for the fixed non-root user.
FROM --platform=$BUILDPLATFORM alpine:3.23 AS rootfs
RUN mkdir -p /rootfs/etc /rootfs/tmp /rootfs-data/data \
    && echo 'outpace:x:10001:10001:outpace:/:/sbin/nologin' > /rootfs/etc/passwd \
    && echo 'outpace:x:10001:' > /rootfs/etc/group \
    && chmod 1777 /rootfs/tmp

FROM scratch
LABEL org.opencontainers.image.source="https://github.com/outpace-stream/outpace-dash" \
      org.opencontainers.image.description="Web dashboard for Outpace engines" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
COPY --from=rootfs /rootfs/ /
# The play history database; mount a volume here to keep it across container re-creation.
COPY --from=rootfs --chown=10001:10001 /rootfs-data/ /
COPY --from=server /outpace-dash /usr/local/bin/outpace-dash
COPY LICENSE /usr/share/doc/outpace-dash/LICENSE
# Inside the container the dashboard listens on all interfaces; publish the port deliberately.
ENV OUTPACE_DASH_LISTEN=0.0.0.0:8080
ENV OUTPACE_DASH_HISTORY_DB=/data/history.sqlite3
VOLUME ["/data"]
EXPOSE 8080/tcp
USER 10001:10001
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
    CMD ["/usr/local/bin/outpace-dash", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/outpace-dash"]
CMD ["serve"]
