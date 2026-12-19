# penna-webapp — Plan

Self-hostable web journal wrapping the [penna engine](https://github.com/enfff/penna).
Editor UX mirrors the GNOME app (penna-frontend): super minimalist, smooth, clean.

## Architecture (decided)

```
browser ──HTML/htmx──▶ axum server ──in-process──▶ penna engine ──▶ journal git repo (/data)
```

- **Server**: Rust + axum, embedding `penna-engine` directly (same crate the
  GNOME app uses). The engine operates on a journal directory — a plain git
  repo — on the server filesystem (`/data/journal` in Docker).
- **UI**: server-rendered HTML with htmx for interactivity. No node toolchain,
  one static binary. A CodeMirror-based markdown editor for the writing
  surface, styled to echo the GNOME app (Adwaita-like, light/dark).
- Rejected alternative: running the engine in-browser via WASM — libgit2 does
  not target wasm reliably, and git sync belongs server-side anyway.

## Phases

### Phase 1 — Server core (engine integration)
- [ ] Add `penna-engine` (git dep, tag v0.3.1) — proves it builds/links in Docker early.
- [ ] Config from env: `PENNA_WEBAPP_ADDR`, `PENNA_WEBAPP_JOURNAL` (default `/data/journal`).
- [ ] On boot: `connect_journal` (initialize the dir if empty).
- [ ] REST API: list entries, get entry, create, update (save), delete.
- [ ] `/api/health`.

### Phase 2 — Web UI (the editor)
- [ ] Notes list (ordered by id/date) + open note.
- [ ] Markdown editor: CodeMirror 6, clean minimal theme.
- [ ] Save (Ctrl+S / button) via engine `update_entry`.
- [ ] New-note flow (today's entry, `YYYYMMDDHHmm.md` naming).
- [ ] Styling: Adwaita-inspired, light + dark.

### Phase 3 — Parity with the GNOME app
- [ ] Tags: wrapping pills, add/remove (match the GTK dialog's design).
- [ ] Search.
- [ ] Sync: pull/push via engine; headless credential strategy (see Open questions).
- [ ] Conflict flow: marker view + keep-current/keep-incoming/keep-both.

### Phase 4 — Self-hosting hardening
- [ ] Optional auth (single token via env; document reverse-proxy TLS).
- [ ] Healthcheck + multi-arch images (amd64/arm64).
- [ ] Backup story (the journal is a git repo — push = backup).

## Open questions (owner)
- ~~Auth~~ → **decided**: single shared token via `PENNA_WEBAPP_TOKEN` (same
  personal-access token the GNOME app stores for the git remote).
- ~~Single vs multi journal~~ → **decided**: one journal (`/data/journal`);
  same user accessing from other devices.
- ~~Editor component~~ → **decided**: CodeMirror 6 with WYSIWYG-style live
  rendering (markers hidden, bold/italic/headings rendered — same styled-
  source philosophy as the GNOME app).
- Sync credentials on a headless server: no secret service (D-Bus) available
  in Docker, so the git remote URL (with embedded token) or a mounted SSH
  key must come from the environment.
