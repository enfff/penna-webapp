mod engine;
mod repo;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, State};
use axum::http::{header::AUTHORIZATION, StatusCode};
use axum::middleware::Next;
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;

use crate::engine::Journal;

/// Application state: the opened journal behind a mutex (the engine holds a
/// git repository, which is `Send` but not `Sync`) plus the optional shared
/// access token.
#[derive(Clone)]
struct AppState {
    journal: Arc<Mutex<Journal>>,
    token: Option<Arc<String>>,
}

#[tokio::main]
async fn main() {
    // Docker HEALTHCHECK helper: exits 0 when the journal directory is present.
    if std::env::args().nth(1).as_deref() == Some("--healthcheck") {
        let dir = std::env::var("PENNA_WEBAPP_JOURNAL")
            .unwrap_or_else(|_| "journal".to_string());
        std::process::exit(if std::path::Path::new(&dir).is_dir() { 0 } else { 1 });
    }

    let addr = std::env::var("PENNA_WEBAPP_ADDR")
        .unwrap_or_else(|_| "0.0.0.0:8080".to_string());
    let journal_dir = PathBuf::from(
        std::env::var("PENNA_WEBAPP_JOURNAL").unwrap_or_else(|_| "journal".to_string()),
    );
    let token = std::env::var("PENNA_WEBAPP_TOKEN")
        .ok()
        .filter(|t| !t.trim().is_empty())
        .map(Arc::new);

    let journal =
        Journal::open(&journal_dir).unwrap_or_else(|e| panic!("cannot open journal: {e}"));

    let state = Arc::new(AppState {
        journal: Arc::new(Mutex::new(journal)),
        token,
    });

    // /api/* requires the shared token when one is configured; / and
    // /healthz stay open (they carry no data).
    let api = Router::new()
        .route("/entries", get(entries).post(create))
        .route("/entries/{id}", get(entry).put(save).delete(remove))
        .route("/entries/{id}/tags", put(set_tags))
        .route("/tags", get(tags))
        .route("/sync", post(do_sync))
        .route("/settings", get(get_settings))
        .route("/settings/remote", put(set_remote))
        .route("/settings/journal", post(connect_journal))
        .route("/settings/clone", post(clone_journal))
        .layer(axum::middleware::from_fn_with_state(state.clone(), auth));

    let app = Router::new()
        .route("/", get(index))
        .route("/static/app.js", get(app_js))
        .route("/static/style.css", get(style_css))
        .route("/static/editor.js", get(editor_js))
        .route("/healthz", get(health))
        .nest("/api", api)
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|e| panic!("cannot bind {addr}: {e}"));
    println!("penna-webapp listening on http://{addr}");
    axum::serve(listener, app).await.unwrap();
}

async fn index() -> impl IntoResponse {
    Html(include_str!("../static/index.html"))
}

async fn app_js() -> impl IntoResponse {
    js(include_str!("../static/app.js"))
}

async fn style_css() -> impl IntoResponse {
    css(include_str!("../static/style.css"))
}

async fn editor_js() -> impl IntoResponse {
    js(include_str!("../static/editor.js"))
}

fn js(body: &'static str) -> Response {
    (
        [
            (axum::http::header::CONTENT_TYPE, "application/javascript"),
            (axum::http::header::CACHE_CONTROL, "no-store"),
        ],
        body,
    )
        .into_response()
}

fn css(body: &'static str) -> Response {
    (
        [
            (axum::http::header::CONTENT_TYPE, "text/css"),
            (axum::http::header::CACHE_CONTROL, "no-store"),
        ],
        body,
    )
        .into_response()
}

async fn health() -> &'static str {
    "ok"
}

/// Shared-token gate: when PENNA_WEBAPP_TOKEN is set, /api/* requires
/// `Authorization: Bearer <token>`.
async fn auth(
    State(state): State<Arc<AppState>>,
    req: axum::extract::Request,
    next: Next,
) -> Result<Response, StatusCode> {
    if let Some(expected) = state.token.as_ref() {
        let authorized = req
            .headers()
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value == format!("Bearer {expected}"));
        if !authorized {
            return Err(StatusCode::UNAUTHORIZED);
        }
    }
    Ok(next.run(req).await)
}

type ApiResult<T> = Result<T, ApiError>;
type ApiError = (StatusCode, String);

/// Runs a blocking engine operation against the shared journal on the
/// blocking thread pool, mapping engine errors to `500`.
async fn with_journal<T, F>(state: &Arc<AppState>, operation: F) -> ApiResult<T>
where
    F: FnOnce(&mut Journal) -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    let journal = Arc::clone(&state.journal);
    tokio::task::spawn_blocking(move || {
        // Recover from poisoning: the journal is plain git state, safe to
        // keep using after a panic in a previous operation.
        let mut journal = match journal.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        operation(&mut journal)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, format!("join error: {e}")))?
    .map_err(|message| (StatusCode::INTERNAL_SERVER_ERROR, message))
}

// -- entries --

async fn entries(State(state): State<Arc<AppState>>) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, |journal| {
        let entries = journal.entries()?;
        serde_json::to_value(entries).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

async fn entry(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, move |journal| {
        let entry = journal
            .entry(&id)?
            .ok_or_else(|| "Entry not found".to_string())?;
        serde_json::to_value(entry).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

#[derive(Deserialize)]
struct NewEntryBody {
    content: String,
    #[serde(default)]
    tags: Vec<String>,
}

async fn create(
    State(state): State<Arc<AppState>>,
    Json(body): Json<NewEntryBody>,
) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, move |journal| {
        let entry = journal.create(&body.content, &body.tags)?;
        serde_json::to_value(entry).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

#[derive(Deserialize)]
struct SaveEntryBody {
    content: String,
    #[serde(default)]
    tags: Vec<String>,
}

async fn save(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<SaveEntryBody>,
) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, move |journal| {
        let entry = journal.save(&id, &body.content, &body.tags)?;
        serde_json::to_value(entry).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

async fn remove(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    with_journal(&state, move |journal| journal.delete(&id))
        .await
        .map(|()| StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct SetTagsBody {
    tags: Vec<String>,
}

async fn set_tags(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<SetTagsBody>,
) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, move |journal| {
        let entry = journal.set_entry_tags(&id, &body.tags)?;
        serde_json::to_value(entry).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

async fn tags(State(state): State<Arc<AppState>>) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, |journal| {
        let tags = journal.tags()?;
        serde_json::to_value(tags).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

async fn do_sync(State(state): State<Arc<AppState>>) -> ApiResult<Json<serde_json::Value>> {
    with_journal(&state, |journal| {
        let report = journal.sync()?;
        serde_json::to_value(report).map_err(|e| e.to_string())
    })
    .await
    .map(Json)
}

// -- settings --

/// The journal directory currently open (the Journal owns the path).
fn journal_path(state: &Arc<AppState>) -> PathBuf {
    state
        .journal
        .lock()
        .map(|journal| journal.path().to_path_buf())
        .unwrap_or_default()
}

fn settings_json(
    path: &std::path::Path,
    branch: Option<String>,
    head: Option<String>,
    dirty: bool,
    remote: Option<String>,
) -> serde_json::Value {
    serde_json::json!({
        "journal": path.display().to_string(),
        "remote": remote,
        "branch": branch,
        "head_commit": head,
        "dirty": dirty,
    })
}

/// Current journal state (path, remote, branch, head, dirty).
async fn current_settings(state: &Arc<AppState>) -> ApiResult<serde_json::Value> {
    let (branch, head, dirty) = with_journal(state, |journal| journal.status())
        .await
        .unwrap_or((None, None, false));
    let path = journal_path(state);
    let remote = repo::remote_url(&path)
        .map_err(|message| (StatusCode::INTERNAL_SERVER_ERROR, message))?;
    Ok(settings_json(&path, branch, head, dirty, remote))
}

async fn get_settings(State(state): State<Arc<AppState>>) -> ApiResult<Json<serde_json::Value>> {
    Ok(Json(current_settings(&state).await?))
}

#[derive(Deserialize)]
struct SetRemoteBody {
    url: String,
}

async fn set_remote(
    State(state): State<Arc<AppState>>,
    Json(body): Json<SetRemoteBody>,
) -> ApiResult<Json<serde_json::Value>> {
    let path = journal_path(&state);
    repo::set_remote_url(&path, &body.url)
        .map_err(|message| (StatusCode::BAD_REQUEST, message))?;
    Ok(Json(current_settings(&state).await?))
}

#[derive(Deserialize)]
struct ConnectBody {
    path: String,
}

/// Connects to an existing journal directory (penna-frontend parity).
async fn connect_journal(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ConnectBody>,
) -> ApiResult<Json<serde_json::Value>> {
    let target = PathBuf::from(body.path.trim());
    if !target.is_dir() {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("not a directory: {}", target.display()),
        ));
    }
    with_journal(&state, move |journal| journal.reopen(&target)).await?;
    Ok(Json(current_settings(&state).await?))
}

#[derive(Deserialize)]
struct CloneBody {
    url: String,
    parent_dir: String,
    directory_name: String,
}

/// Clones a journal from a remote and opens it (penna-frontend parity).
async fn clone_journal(
    State(state): State<Arc<AppState>>,
    Json(body): Json<CloneBody>,
) -> ApiResult<Json<serde_json::Value>> {
    let parent = PathBuf::from(body.parent_dir.trim());
    if !parent.is_dir() {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("parent directory does not exist: {}", parent.display()),
        ));
    }
    let name = body.directory_name.trim().to_string();
    if name.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "directory name is empty".to_string()));
    }
    let url = body.url.trim().to_string();
    if url.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "remote URL is empty".to_string()));
    }
    with_journal(&state, move |journal| journal.clone(&url, &parent, &name)).await?;
    Ok(Json(current_settings(&state).await?))
}
