# penna-webapp

A self-hostable web journal built on the [penna engine](https://github.com/enfff/penna) —
plain Markdown notes in a git repository, in the browser. Companion to the
GNOME app [penna-frontend](https://github.com/enfff/penna-frontend): same
engine, same file format, same philosophy. Super minimalist.

## Status

Scaffold. See [PLAN.md](PLAN.md) for the roadmap.

## Run (dev)

```sh
cargo run
# → http://localhost:8080
```

## Run (Docker)

Dependencies are vendored for reproducible offline builds. One-time setup:

```sh
cargo vendor vendor > .cargo/config.toml
```

Then:

```sh
docker build -t penna-webapp .
docker run --rm -p 8080:8080 -v penna-data:/data penna-webapp
```

The journal lives at `/data` inside the container — mount a volume there.

## License

GPL-3.0-or-later. See [COPYING](COPYING).
