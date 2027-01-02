pub use axum::http::StatusCode;
use axum::{
    Json,
    response::{IntoResponse, Response},
};
use serde_json::json;

/// What a request failed with. The message is shown to the caller, so it never carries internal detail.
#[derive(Debug)]
pub struct Error(pub StatusCode, pub String);

pub type Result<T> = std::result::Result<T, Error>;

pub fn bad(message: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, message.into())
}

/// An action's arguments as its own type, or a 400 that says what does not fit.
pub fn parse<T: serde::de::DeserializeOwned>(arguments: serde_json::Value) -> Result<T> {
    serde_json::from_value(arguments).map_err(|error| bad(&format!("Invalid arguments: {error}")))
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        // The shape OpenAI clients read.
        let body = json!({"error": {"message": self.1, "type": "tara_error", "code": self.0.as_u16()}});
        (self.0, Json(body)).into_response()
    }
}

impl From<sqlx::Error> for Error {
    fn from(error: sqlx::Error) -> Self {
        tracing::error!(%error, "database operation failed");
        Self(StatusCode::INTERNAL_SERVER_ERROR, "Database operation failed".into())
    }
}
