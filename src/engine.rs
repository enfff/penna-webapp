//! Server-side facade over the penna engine: one journal directory, one
//! session, held for the lifetime of the process.
//!
//! Entry ids exposed over the API carry the `.md` extension (matching the
//! file naming of the GNOME app, `YYYYMMDDHHmm.md`); `content` is the full
//! markdown including the `# Title` heading — the same single-source-of-truth
//! content model the GNOME app edits.

use std::path::{Path, PathBuf};

use penna_engine::{CreateEntryRequest, PennaEngine, UpdateEntryRequest};
use serde::Serialize;

/// A journal entry as exposed over the API.
#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub content: String,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// The opened journal: engine + session, connected for the process lifetime.
pub struct Journal {
    engine: PennaEngine,
    session_id: String,
    path: PathBuf,
}

impl Journal {
    /// Opens (creating if needed) the journal directory.
    pub fn open(path: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(path)
            .map_err(|e| format!("cannot create journal dir {}: {e}", path.display()))?;

        let engine = PennaEngine::new();
        let session = engine.connect_journal(path).map_err(|e| e.message())?;
        Ok(Self {
            engine,
            session_id: session.session_id,
            path: path.to_path_buf(),
        })
    }

    /// All entries, newest first. `content` is empty here on purpose — the
    /// list endpoint stays light; fetch a single entry for its content.
    pub fn entries(&self) -> Result<Vec<Entry>, String> {
        let entries = self
            .engine
            .list_entries(&self.session_id)
            .map_err(|e| e.message())?;

        let mut out: Vec<Entry> = entries
            .iter()
            .map(|e| Entry {
                id: format!("{}.md", e.id.0),
                title: e.title.clone(),
                content: String::new(),
                tags: e.tags.clone(),
                created_at: e.created_at.clone(),
                updated_at: e.updated_at.clone(),
            })
            .collect();
        out.sort_by(|a, b| b.id.cmp(&a.id));
        Ok(out)
    }

    /// One entry by id (with or without the `.md` extension), with full
    /// markdown content (`# Title` heading included).
    pub fn entry(&self, id: &str) -> Result<Option<Entry>, String> {
        let entry = self
            .engine
            .get_entry(&self.session_id, &Self::internal_id(id))
            .map_err(|e| e.message())?;

        Ok(entry.map(|e| Entry {
            id: format!("{}.md", e.id.0),
            title: e.title.clone(),
            content: Self::compose(&e.title, &e.body),
            tags: e.tags.clone(),
            created_at: e.created_at.clone(),
            updated_at: e.updated_at.clone(),
        }))
    }

    /// Creates an entry from full markdown content, returning it.
    pub fn create(&self, content: &str, tags: &[String]) -> Result<Entry, String> {
        let (title, body) = Self::split(content);
        let request = CreateEntryRequest {
            title,
            body,
            tags: Self::normalize_tags(tags),
        };
        let entry = self
            .engine
            .create_entry(&self.session_id, request)
            .map_err(|e| e.message())?;

        Ok(Entry {
            id: format!("{}.md", entry.id.0),
            title: entry.title.clone(),
            content: Self::compose(&entry.title, &entry.body),
            tags: entry.tags.clone(),
            created_at: entry.created_at.clone(),
            updated_at: entry.updated_at.clone(),
        })
    }

    /// Saves full markdown content (and tags) onto an existing entry.
    /// An empty title (no heading in the content) is stored as-is — the
    /// content is the single source of truth, matching the GNOME app.
    pub fn save(&self, id: &str, content: &str, tags: &[String]) -> Result<Entry, String> {
        let (title, body) = Self::split(content);
        let request = UpdateEntryRequest {
            id: Self::internal_id(id),
            title,
            body,
            tags: Self::normalize_tags(tags),
        };
        let entry = self
            .engine
            .update_entry(&self.session_id, request)
            .map_err(|e| e.message())?;

        Ok(Entry {
            id: format!("{}.md", entry.id.0),
            title: entry.title.clone(),
            content: Self::compose(&entry.title, &entry.body),
            tags: entry.tags.clone(),
            created_at: entry.created_at.clone(),
            updated_at: entry.updated_at.clone(),
        })
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        self.engine
            .delete_entry(&self.session_id, &Self::internal_id(id))
            .map_err(|e| e.message())
    }

    /// Every tag known in the journal.
    pub fn tags(&self) -> Result<Vec<String>, String> {
        self.engine
            .list_tags(&self.session_id)
            .map_err(|e| e.message())
    }

    /// Replaces the tag set of one entry (content preserved).
    pub fn set_entry_tags(&self, id: &str, tags: &[String]) -> Result<Entry, String> {
        let entry = self.entry(id)?.ok_or_else(|| "Entry not found".to_string())?;
        self.save(id, &entry.content, tags)
    }

    /// Directory this journal lives in.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Connects to a different journal directory (the penna-frontend
    /// "connect a repository" flow). The previous session is closed.
    pub fn reopen(&mut self, path: &Path) -> Result<(), String> {
        let _ = self.engine.disconnect_journal(&self.session_id);
        let session = self
            .engine
            .connect_journal(path)
            .map_err(|e| e.message())?;
        self.session_id = session.session_id;
        self.path = path.to_path_buf();
        Ok(())
    }

    /// Clones a journal from a remote into `parent_dir` under `directory_name`
    /// and opens it (the penna-frontend "clone from a server" flow).
    pub fn clone(
        &mut self,
        remote_url: &str,
        parent_dir: &Path,
        directory_name: &str,
    ) -> Result<(), String> {
        let request = penna_engine::CloneJournalRequest {
            remote_url: remote_url.to_string(),
            local_parent_dir: parent_dir.display().to_string(),
            directory_name: directory_name.to_string(),
        };
        let session = self
            .engine
            .clone_journal(request)
            .map_err(|e| e.message())?;
        self.session_id = session.session_id;
        self.path = parent_dir.join(directory_name);
        Ok(())
    }

    /// Branch / head / dirty state of the journal repository.
    pub fn status(&self) -> Result<(Option<String>, Option<String>, bool), String> {
        let status = self
            .engine
            .journal_status(&self.session_id)
            .map_err(|e| e.message())?;
        Ok((status.branch, status.head_commit, status.is_dirty))
    }

    /// Fetch + push + merge against the configured remote (git semantics).
    pub fn sync(&self) -> Result<serde_json::Value, String> {
        let report = self
            .engine
            .sync_journal(&self.session_id)
            .map_err(|e| e.message())?;
        serde_json::to_value(&report).map_err(|e| e.to_string())
    }

    // -- helpers (mirroring the GNOME app's engine facade semantics) --

    /// `(title, body)` from full markdown: a leading `# heading` becomes the
    /// title; content without one keeps an empty title (stored as-is).
    fn split(content: &str) -> (String, String) {
        let lines: Vec<&str> = content.lines().collect();
        if let Some(first) = lines.first() {
            if let Some(title) = first.strip_prefix("# ") {
                let body_start = if lines.get(1).copied() == Some("") { 2 } else { 1 };
                let body = lines.get(body_start..).unwrap_or(&[]).join("\n");
                return (title.trim().to_string(), body);
            }
        }
        (String::new(), content.to_string())
    }

    /// Full markdown from title + body (inverse of `split`).
    fn compose(title: &str, body: &str) -> String {
        let title = title.trim();
        if title.is_empty() {
            return body.to_string();
        }
        if body.trim().is_empty() {
            format!("# {title}")
        } else {
            format!("# {title}\n\n{body}")
        }
    }

    /// Engine ids are file names without the extension.
    fn internal_id(id: &str) -> String {
        id.strip_suffix(".md").unwrap_or(id).to_string()
    }

    fn normalize_tags(tags: &[String]) -> Vec<String> {
        let mut normalized = Vec::new();
        for tag in tags {
            let trimmed = tag.trim();
            if trimmed.is_empty() || normalized.iter().any(|t| t == trimmed) {
                continue;
            }
            normalized.push(trimmed.to_string());
        }
        normalized
    }
}
