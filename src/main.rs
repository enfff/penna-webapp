use axum::{routing::get, Router};

#[tokio::main]
async fn main() {
    let addr = std::env::var("PENNA_WEBAPP_ADDR")
        .unwrap_or_else(|_| "0.0.0.0:8080".to_string());

    let app = Router::new()
        .route("/", get(index))
        .route("/api/health", get(health));

    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|e| panic!("cannot bind {addr}: {e}"));
    println!("penna-webapp listening on http://{addr}");
    axum::serve(listener, app).await.unwrap();
}

async fn index() -> &'static str {
    "penna-webapp — scaffold"
}

async fn health() -> &'static str {
    "ok"
}
