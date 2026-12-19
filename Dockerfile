# Self-hostable penna-webapp.
#
# Multi-stage build: compile with the official Rust image (has the C
# toolchain + libssl-dev built in), run on a slim Debian runtime. The
# journal (a plain git repository managed by the penna engine) lives at
# /data/journal — mount a volume at /data to persist notes.
#
# Dependencies are VENDORED (see vendor/ + .cargo/config.toml): the build
# runs fully offline, no container networking needed. Regenerate with
# `cargo vendor vendor > .cargo/config.toml` after changing dependencies.
#
# Build notes:
# - penna-engine vendors libgit2, which needs a C toolchain (in rust:1).
# - git remotes over https need ca-certificates (+ the token supplied via
#   PENNA_WEBAPP_TOKEN / remote URL at runtime).

FROM rust:1 AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock .cargo/config.toml .cargo/
COPY src src
COPY vendor vendor
RUN cargo build --release --offline

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates libssl3 libdbus-1-3 zlib1g \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --home /data penna

COPY --from=build /build/target/release/penna-webapp /usr/local/bin/penna-webapp

ENV PENNA_WEBAPP_ADDR=0.0.0.0:8080
ENV PENNA_WEBAPP_JOURNAL=/data/journal
VOLUME /data
EXPOSE 8080

USER penna
ENTRYPOINT ["/usr/local/bin/penna-webapp"]
