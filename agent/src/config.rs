//! Runtime configuration: where the agent listens and how it authenticates.
//!
//! Security model
//! --------------
//! The agent exposes a powerful API (packet capture, deauth/evil-twin attacks,
//! captured handshakes). Access is therefore gated on an API key whenever the
//! agent is reachable from the network:
//!
//!   * Bound to a **loopback** address (the default, `127.0.0.1:8080`) — only
//!     local processes can reach it, so authentication is **not required**.
//!   * Bound to any **non-loopback** address (e.g. `0.0.0.0:8080`) — the API is
//!     exposed to the network, so a bearer API key is **required**. If none is
//!     configured, one is generated on startup and printed once.
//!
//! The key is never compiled into the binary. It is read, in order of
//! precedence, from:
//!   1. the `AGENT_API_KEY` environment variable, or
//!   2. a key file (`AGENT_API_KEY_FILE`, default `data/api_key`), or
//!   3. a freshly generated 256-bit value, persisted to the key file with
//!      `0600` permissions (owner read/write only).
//!
//! Bind address is taken from `AGENT_BIND` (default `127.0.0.1:8080`).

use std::net::SocketAddr;
use std::path::PathBuf;

const DEFAULT_BIND: &str = "127.0.0.1:8080";
const DEFAULT_KEY_FILE: &str = "data/api_key";

pub struct AgentConfig {
    pub bind_addr: SocketAddr,
    /// `Some` when authentication must be enforced (non-loopback bind).
    /// `None` when the agent is loopback-only and runs without auth.
    pub api_key: Option<String>,
}

impl AgentConfig {
    pub fn load() -> Self {
        let bind_addr = resolve_bind_addr();
        let loopback = bind_addr.ip().is_loopback();

        if loopback {
            // Local-only: authentication is not required. An explicitly
            // configured key is ignored here so local tooling just works.
            if env_key().is_some() {
                tracing::info!(
                    "Bound to loopback ({}); API key authentication is disabled for local access.",
                    bind_addr
                );
            }
            return Self {
                bind_addr,
                api_key: None,
            };
        }

        // Network-exposed: a key is mandatory. Use the configured one, or
        // generate and persist a new one.
        let api_key = match resolve_configured_key() {
            Some(key) => {
                tracing::info!(
                    "Bound to {} (network-exposed); API key authentication is ENABLED.",
                    bind_addr
                );
                key
            }
            None => {
                let key = generate_key();
                let path = key_file_path();
                match persist_key(&path, &key) {
                    Ok(()) => announce_generated_key(&key, &path),
                    Err(e) => tracing::error!(
                        "Generated an API key but failed to persist it to {}: {e}. \
                         It will not survive a restart — set AGENT_API_KEY to a fixed value.",
                        path.display()
                    ),
                }
                key
            }
        };

        Self {
            bind_addr,
            api_key: Some(api_key),
        }
    }
}

fn resolve_bind_addr() -> SocketAddr {
    let raw = std::env::var("AGENT_BIND").unwrap_or_else(|_| DEFAULT_BIND.to_string());
    match raw.parse::<SocketAddr>() {
        Ok(addr) => addr,
        Err(e) => {
            tracing::warn!(
                "Invalid AGENT_BIND value {raw:?} ({e}); falling back to {DEFAULT_BIND}.",
            );
            DEFAULT_BIND.parse().expect("DEFAULT_BIND is valid")
        }
    }
}

/// A key explicitly provided by the operator (env var or key file), if any.
fn resolve_configured_key() -> Option<String> {
    env_key().or_else(read_key_file)
}

fn env_key() -> Option<String> {
    std::env::var("AGENT_API_KEY")
        .ok()
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
}

fn key_file_path() -> PathBuf {
    std::env::var("AGENT_API_KEY_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_KEY_FILE))
}

fn read_key_file() -> Option<String> {
    let path = key_file_path();
    let content = std::fs::read_to_string(&path).ok()?;
    let key = content.trim().to_string();
    if key.is_empty() { None } else { Some(key) }
}

/// 256 bits of CSPRNG-backed randomness (two v4 UUIDs), hex-encoded.
fn generate_key() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Write the key to `path` with owner-only (`0600`) permissions.
fn persist_key(path: &PathBuf, key: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    std::fs::write(path, key)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn announce_generated_key(key: &str, path: &PathBuf) {
    // Printed to stdout (not only the tracing log) so the operator reliably
    // sees it once, even with a high log filter. This is the only time the
    // full key is displayed.
    println!("\n========================================================================");
    println!(" Agent is network-exposed and generated a new API key:");
    println!();
    println!("     {key}");
    println!();
    println!(" Saved to {} (permissions 0600).", path.display());
    println!(" Add this key to the dashboard when registering this device.");
    println!(" To reuse a fixed key instead, set the AGENT_API_KEY environment variable.");
    println!("========================================================================\n");
    tracing::info!(
        "Generated and persisted a new API key to {}.",
        path.display()
    );
}
