//! Server-side repository administration for the journal.
//!
//! The penna engine owns journal CONTENT and git operations, but exposes no
//! remote-configuration API (v0.3.1 has store_credential only). The server
//! hosts the journal directory, so remote setup lives here with git2 — the
//! same libgit2 the engine already vendors. If the engine grows a set_remote
//! API, move this module into it.

use std::path::Path;

use git2::Repository;

/// Currently configured `origin` remote URL, if any.
pub fn remote_url(path: &Path) -> Result<Option<String>, String> {
    let repo = Repository::open(path).map_err(|e| e.to_string())?;
    let config = repo.config().map_err(|e| e.to_string())?;
    Ok(config.get_string("remote.origin.url").ok())
}

/// Sets the `origin` remote URL.
///
/// Accepts the URL forms libgit2 handles: `https://…`, `ssh://…`, `git@…`,
/// or a local path. For https remotes without an interactive credential
/// helper (no secret service in a container), embed the token in the URL:
/// `https://<user>:<token>@github.com/<owner>/<repo>.git`.
pub fn set_remote_url(path: &Path, url: &str) -> Result<(), String> {
    let url = url.trim();
    if url.is_empty() {
        return Err("remote URL is empty".to_string());
    }
    // file:// URLs need the empty-host form (three slashes). `file://host/path`
    // is a valid URL meaning host "host", which libgit2 then routes into SSH
    // handling and fails with an opaque Ssh error.
    if url.starts_with("file://") && !url.starts_with("file:///") {
        return Err(
            "file:// URLs need three slashes — use file:///path/to/repo or the plain path /path/to/repo"
                .to_string(),
        );
    }

    let plausible =
        url.contains("://") || url.starts_with("git@") || Path::new(url).is_absolute();
    if !plausible {
        return Err(format!("not a plausible git remote URL: {url}"));
    }

    let repo = Repository::open(path).map_err(|e| e.to_string())?;
    let mut config = repo.config().map_err(|e| e.to_string())?;
    // libgit2 writes the repo-level config straight to .git/config.
    config
        .set_str("remote.origin.url", url)
        .map_err(|e| e.to_string())?;
    Ok(())
}
