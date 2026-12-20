# Self-hostable penna-webapp.
#
# Multi-stage build: compile with the official Rust image (has the C
# toolchain + libssl-dev built in), run on a slim Debian runtime. The
# journal (a plain git repository managed by the penna engine) lives at
# /data/journal — mount a volume at /data to persist notes.
#
# Dependencies are VENDORED (see vendor/ + .cargo/config.toml): the build
# runs fully offline (`--network=none`), no container networking needed.
# Regenerate with `cargo vendor vendor > .cargo/config.toml` after
# changing dependencies.
#
# libdbus (pulled in by the engine's keyring crate) is statically linked
# via libdbus-sys's `vendored` feature — no system dbus needed at build
# or runtime.

FROM rust:1 AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY .cargo/config.toml .cargo/config.toml
COPY src src
COPY static static
COPY vendor vendor
RUN cargo build --release --offline

# Stage the exact runtime library set the binary needs (plus CA certs for
# https git remotes) so the runtime image needs no apt/network.
RUN mkdir -p /runtime-root/etc/ssl/certs \
 && ldd /build/target/release/penna-webapp \
    | awk '{ if ($3 ~ /^\//) print $3; else if ($1 ~ /^\//) print $1 }' \
    | sort -u \
    | xargs -I{} cp --parents {} /runtime-root/ \
 && cp /etc/ssl/certs/ca-certificates.crt /runtime-root/etc/ssl/certs/

FROM debian:bookworm-slim
COPY --from=build /runtime-root/ /
COPY --from=build /build/target/release/penna-webapp /usr/local/bin/penna-webapp

ENV PENNA_WEBAPP_ADDR=0.0.0.0:8080
ENV PENNA_WEBAPP_JOURNAL=/data/journal
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["/usr/local/bin/penna-webapp", "--healthcheck"]

ENTRYPOINT ["/usr/local/bin/penna-webapp"]
