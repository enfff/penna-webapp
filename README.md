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

## Self-hosting

| Env var | Default | Purpose |
|---|---|---|
| `PENNA_WEBAPP_ADDR` | `0.0.0.0:8080` | Listen address |
| `PENNA_WEBAPP_JOURNAL` | `/data/journal` (Docker) / `journal` (dev) | Journal directory (plain git repo) |
| `PENNA_WEBAPP_TOKEN` | unset (open) | Shared access token; when set, `/api/*` requires `Authorization: Bearer <token>` |

**Sync with the GNOME app**: point the journal's git remote at the same
repository your other devices use (one-time setup):

```sh
docker exec -it <container> sh -c   "git -C /data/journal remote add origin https://<user>:<token>@github.com/<you>/<journal-repo>.git"
```

Then use the ⟳ button (or `POST /api/sync`). Keep the token in the URL only
if you accept it being readable in the container's git config — otherwise
use a read-only deploy key over SSH.

**Locally hosted remotes**: a bare repo on the same machine or LAN works — set the remote to a path (`/srv/git/journal.git`, mounted into the container), `file://…`, `git://host/repo.git`, or `ssh://…`/`git@host:repo.git` (SSH keys must be reachable from the container). In Docker, a host-local path must be *mounted* into the container; use the container-side path. The remote repo must already exist (git cannot create it).

**Backups**: the journal is a plain git repository — push it to a remote
(that *is* the backup), or snapshot the `/data` volume.

## License

GPL-3.0-or-later. See [COPYING](COPYING).
