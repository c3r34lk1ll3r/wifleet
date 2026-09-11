use serde::Serialize;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command};

// [A2] Validate interface name to prevent path traversal and regex injection.
// Only allows alphanumeric chars, underscores, and hyphens (e.g. "wlan0", "wlan1-mon").
// Used at handler entry for every user-supplied interface parameter.
pub fn is_valid_interface_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 15  // IFNAMSIZ limit on Linux
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

// Helper function to execute commands with debug logging
// Spawns process detached from parent to avoid zombies
pub fn run_command(cmd: &str, args: &[String]) -> std::io::Result<Child> {
    tracing::debug!("Executing: {} {}", cmd, args.join(" "));

    // [A6] SAFETY: `pre_exec` runs between fork() and exec() in the child process.
    // At this point the child is single-threaded and no shared state exists.
    // `libc::setsid()` creates a new session and detaches the child from the
    // parent's process group, which prevents zombie accumulation when the parent
    // doesn't explicitly waitpid() on every attack subprocess. The call cannot
    // cause UB: it either succeeds or returns -1, and we ignore the error because
    // failure to create a new session is non-fatal (the process still runs).
    unsafe {
        Command::new(cmd)
            .args(args)
            .pre_exec(|| {
                libc::setsid();
                Ok(())
            })
            .spawn()
    }
}

// Shared response type for stop-attack endpoints
#[derive(Serialize)]
pub struct StopAttackResponse {
    pub success: bool,
    pub message: String,
}

pub fn is_valid_mac(mac: &str) -> bool {
    let parts: Vec<&str> = mac.split(':').collect();
    if parts.len() != 6 {
        return false;
    }
    parts
        .iter()
        .all(|p| p.len() == 2 && p.chars().all(|c| c.is_ascii_hexdigit()))
}

pub fn get_interface_mode(interface: &str) -> String {
    Command::new("iwconfig")
        .arg(interface)
        .output()
        .ok()
        .map(|output| {
            let stdout = String::from_utf8_lossy(&output.stdout);
            if stdout.contains("Mode:Monitor") {
                "monitor".to_string()
            } else if stdout.contains("Mode:Managed") {
                "managed".to_string()
            } else if stdout.contains("Mode:Master") {
                "master".to_string()
            } else {
                "unknown".to_string()
            }
        })
        .unwrap_or_else(|| "unknown".to_string())
}
