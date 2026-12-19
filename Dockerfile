# Self-hostable penna-webapp.
#
# Multi-stage build: compile with the official Rust image, run on a slim
# Debian runtime. The journal (a plain git repository managed by the penna
# engine) lives on the /data volume — mount it to persist notes.

FROM rust:1-slim AS build
WORKDIR /build
COPY . .
RUN cargo build --release

FROM debian:bookworm-slim
# ca-certificates: needed once the app talks to git remotes over https.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --home /data penna

COPY --from=build /build/target/release/penna-webapp /usr/local/bin/penna-webapp

ENV PENNA_WEBAPP_ADDR=0.0.0.0:8080
VOLUME /data
EXPOSE 8080

USER penna
ENTRYPOINT ["/usr/local/bin/penna-webapp"]
