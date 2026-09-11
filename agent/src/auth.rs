//! API-key authentication middleware and short-lived WebSocket tickets.
//!
//! HTTP clients authenticate with `Authorization: Bearer <key>`. Browsers
//! cannot set headers on a WebSocket handshake, so the WS endpoint instead
//! accepts a short-lived, single-use `?ticket=<t>` obtained from
//! `GET /api/auth/ws-ticket` (which is itself Bearer-protected). This keeps the
//! long-lived key server-side: the browser only ever holds a 60-second ticket.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::{Request, State};
use axum::http::{StatusCode, header::AUTHORIZATION};
use axum::middleware::Next;
use axum::response::Response;
use once_cell::sync::Lazy;

use crate::beacon::store::lock_or_recover;

/// Path of the WebSocket endpoint, which may authenticate via `?ticket=`.
const WS_PATH: &str = "/api/ws/notifications";

const TICKET_TTL: Duration = Duration::from_secs(60);

/// Shared auth configuration. `api_key` is `Some` only when authentication is
/// enforced (i.e. the agent is bound to a non-loopback address).
#[derive(Clone)]
pub struct AuthState {
    pub api_key: Option<Arc<String>>,
}

impl AuthState {
    pub fn new(api_key: Option<String>) -> Self {
        Self {
            api_key: api_key.map(Arc::new),
        }
    }
}

/// Axum middleware enforcing the API key on every request (except when auth is
/// disabled for loopback binds). Accepts the key via `Authorization: Bearer` or
/// an `api_key` query parameter, or — on the WS path only — a valid ticket.
pub async fn require_api_key(
    State(state): State<AuthState>,
    req: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let Some(expected) = state.api_key.as_deref() else {
        // Loopback / auth disabled — allow through.
        return Ok(next.run(req).await);
    };

    if let Some(provided) = presented_key(&req)
        && constant_time_eq(provided.as_bytes(), expected.as_bytes())
    {
        return Ok(next.run(req).await);
    }

    // WebSocket handshakes can't carry an Authorization header; accept a valid
    // single-use ticket instead.
    if req.uri().path() == WS_PATH
        && let Some(ticket) = query_param(req.uri().query(), "ticket")
        && consume_ws_ticket(&ticket)
    {
        return Ok(next.run(req).await);
    }

    Err(StatusCode::UNAUTHORIZED)
}

/// The key presented by the client: `Authorization: Bearer <key>` header, or an
/// `api_key` query parameter (useful for WS where headers aren't settable).
fn presented_key(req: &Request) -> Option<String> {
    if let Some(value) = req.headers().get(AUTHORIZATION)
        && let Ok(s) = value.to_str()
        && let Some(token) = s.strip_prefix("Bearer ")
    {
        return Some(token.trim().to_string());
    }
    query_param(req.uri().query(), "api_key")
}

/// Extract a single query-parameter value (minimal percent-decoding of `%XX`
/// and `+`), without pulling in a URL-parsing dependency.
fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    let query = query?;
    for pair in query.split('&') {
        // Skip valueless fragments (e.g. "foo" in "foo&api_key=bar") rather than
        // aborting the whole search.
        if let Some((k, v)) = pair.split_once('=')
            && k == name
        {
            return Some(percent_decode(v));
        }
    }
    None
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hi = (bytes[i + 1] as char).to_digit(16);
                let lo = (bytes[i + 2] as char).to_digit(16);
                if let (Some(hi), Some(lo)) = (hi, lo) {
                    out.push((hi * 16 + lo) as u8);
                    i += 3;
                    continue;
                }
                out.push(bytes[i]);
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Length-checked, constant-time byte comparison to avoid leaking the key via
/// response timing.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

// ==================== WebSocket tickets ====================

static WS_TICKETS: Lazy<Mutex<HashMap<String, Instant>>> = Lazy::new(|| Mutex::new(HashMap::new()));

/// Issue a short-lived, single-use WebSocket ticket. Returns the ticket and its
/// lifetime in seconds.
fn issue_ws_ticket() -> (String, u64) {
    let ticket = uuid::Uuid::new_v4().simple().to_string();
    let now = Instant::now();
    let mut tickets = lock_or_recover(&WS_TICKETS);
    tickets.retain(|_, &mut expiry| expiry > now); // purge expired
    tickets.insert(ticket.clone(), now + TICKET_TTL);
    (ticket, TICKET_TTL.as_secs())
}

/// Validate and consume a ticket. Returns true exactly once per valid ticket.
fn consume_ws_ticket(ticket: &str) -> bool {
    let now = Instant::now();
    let mut tickets = lock_or_recover(&WS_TICKETS);
    match tickets.remove(ticket) {
        Some(expiry) => expiry > now,
        None => false,
    }
}

/// `GET /api/auth/ws-ticket` — returns a fresh WS ticket. Reaching this handler
/// already required a valid API key (the middleware runs first).
pub async fn ws_ticket_handler() -> Json<serde_json::Value> {
    let (ticket, expires_in) = issue_ws_ticket();
    Json(serde_json::json!({ "ticket": ticket, "expires_in": expires_in }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constant_time_eq_matches_only_identical_bytes() {
        assert!(constant_time_eq(b"secret-key", b"secret-key"));
        assert!(!constant_time_eq(b"secret-key", b"secret-keX"));
        assert!(!constant_time_eq(b"secret", b"secret-key")); // different length
        assert!(constant_time_eq(b"", b""));
    }

    #[test]
    fn query_param_finds_value_and_tolerates_odd_pairs() {
        assert_eq!(
            query_param(Some("api_key=abc123"), "api_key").as_deref(),
            Some("abc123")
        );
        assert_eq!(
            query_param(Some("x=1&ticket=t9&y=2"), "ticket").as_deref(),
            Some("t9")
        );
        // A valueless fragment must not abort the search (regression guard).
        assert_eq!(
            query_param(Some("flag&api_key=k"), "api_key").as_deref(),
            Some("k")
        );
        assert_eq!(query_param(Some("a=1"), "missing"), None);
        assert_eq!(query_param(None, "api_key"), None);
    }

    #[test]
    fn percent_decode_handles_escapes_and_plus() {
        assert_eq!(percent_decode("a%20b"), "a b");
        assert_eq!(percent_decode("a+b"), "a b");
        assert_eq!(percent_decode("plain"), "plain");
        assert_eq!(percent_decode("100%25"), "100%");
        // Malformed escape is left as-is rather than panicking.
        assert_eq!(percent_decode("bad%zz"), "bad%zz");
    }

    #[test]
    fn ws_tickets_are_single_use() {
        let (ticket, ttl) = issue_ws_ticket();
        assert_eq!(ttl, TICKET_TTL.as_secs());
        assert!(consume_ws_ticket(&ticket), "first use should succeed");
        assert!(!consume_ws_ticket(&ticket), "reuse must fail");
        assert!(!consume_ws_ticket("never-issued"), "bogus must fail");
    }
}
