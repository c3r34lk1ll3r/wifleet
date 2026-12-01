use axum::Json;
use serde::Serialize;
use std::os::unix::process::CommandExt;
use std::process::{Child, Command};

// [A2] Validate interface name to prevent path traversal and regex injection.
// Only allows alphanumeric chars, underscores, and hyphens (e.g. "wlan0", "wlan1-mon").
// Used at handler entry for every user-supplied interface parameter.
pub fn is_valid_interface_name(name: &str) -> bool {
    // [R2] The first char must be alphanumeric. Real interface names always are,
    // and this blocks argument injection: a name like "-o" or "--table" would
    // otherwise pass and be parsed as a *flag* by the iw/ip/iptables invocations
    // that take an interface name as a positional argument.
    let mut chars = name.chars();
    match chars.next() {
        None => false, // empty
        Some(first) if !first.is_ascii_alphanumeric() => false,
        Some(_) => {
            name.len() <= 15  // IFNAMSIZ limit on Linux
                && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        }
    }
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

/// Shared `{ success, message }` response used by every endpoint that returns a
/// simple status. Use the `ok()` / `error()` constructors rather than building
/// the struct inline. (Serde serializes the fields, not the type name, so the
/// JSON is identical regardless of which endpoint returns it.)
#[derive(Serialize)]
pub struct MessageResponse {
    pub success: bool,
    pub message: String,
}

impl MessageResponse {
    /// A success response (`success: true`).
    pub fn ok(message: impl Into<String>) -> Json<MessageResponse> {
        Json(MessageResponse {
            success: true,
            message: message.into(),
        })
    }

    /// A failure response (`success: false`).
    pub fn error(message: impl Into<String>) -> Json<MessageResponse> {
        Json(MessageResponse {
            success: false,
            message: message.into(),
        })
    }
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

#[cfg(test)]
mod tests {
    use super::{is_valid_interface_name, is_valid_mac};

    #[test]
    fn accepts_real_interface_names() {
        for ok in ["wlan0", "eth0", "mon0", "phy0", "wlan0-ap", "br_lan", "w1"] {
            assert!(is_valid_interface_name(ok), "should accept {ok:?}");
        }
    }

    #[test]
    fn rejects_flaglike_and_bad_interface_names() {
        // [R2] leading '-' would be parsed as a flag by iw/ip/iptables.
        for bad in [
            "",
            "-o",
            "--table",
            "-j",
            "_priv",
            "wlan 0",
            "a".repeat(16).as_str(),
            "eth0;rm",
        ] {
            assert!(!is_valid_interface_name(bad), "should reject {bad:?}");
        }
    }

    #[test]
    fn mac_validation() {
        assert!(is_valid_mac("aa:bb:cc:dd:ee:ff"));
        assert!(is_valid_mac("00:11:22:33:44:55"));
        for bad in [
            "",
            "aa:bb:cc:dd:ee",
            "aa:bb:cc:dd:ee:ff:00",
            "zz:bb:cc:dd:ee:ff",
            "aabbccddeeff",
            "-a:bb:cc:dd:ee:ff",
        ] {
            assert!(!is_valid_mac(bad), "should reject {bad:?}");
        }
    }
}
