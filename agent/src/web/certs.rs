use axum::Json;
use axum::extract::Path;
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tokio::process::Command;

const CERTS_DIR: &str = "/tmp/agent_mana/certs";

/// [R1] Validate a certificate-set name before it is used to build a path.
///
/// The name becomes a single directory component under `CERTS_DIR` via
/// `PathBuf::join`. Without this guard a name like `..`, `../foo`, or an
/// absolute path escapes `CERTS_DIR`, and because the agent runs as root the
/// cert endpoints would read/create/delete arbitrary filesystem paths. Restrict
/// to a single non-empty component of `[A-Za-z0-9._-]`, with no `..`.
fn is_valid_cert_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        && !name.contains("..")
        && !name.contains('/')
        && !name.contains('\\')
}

#[derive(Serialize)]
pub struct HostapdCertInfo {
    pub name: String,
    pub subject: String,
    pub issuer: String,
    pub not_before: String,
    pub not_after: String,
    pub has_ca: bool,
    pub has_server: bool,
    pub has_key: bool,
    pub has_dh: bool,
}

#[derive(Serialize)]
pub struct CertsListResponse {
    pub success: bool,
    pub certs: Vec<HostapdCertInfo>,
}

#[derive(Deserialize)]
pub struct GenerateCertsRequest {
    pub name: Option<String>,
    pub cn: Option<String>,
    pub country: Option<String>,
    pub org: Option<String>,
    pub key_size: Option<u32>,
    pub days: Option<u32>,
}

#[derive(Serialize)]
pub struct GenericResponse {
    pub success: bool,
    pub message: String,
}

/// EAP user file content for hostapd's built-in EAP server.
/// Accepts all common EAP methods for credential capture.
const EAP_USERS_CONTENT: &str = r#"# EAP methods (outer authentication)
* PEAP,TTLS,TLS,MD5,GTC,MSCHAPV2

# Inner authentication (used inside PEAP/TTLS tunnel)
# Wildcard prefix matches any inner identity for credential capture
""* TTLS-PAP,TTLS-CHAP,TTLS-MSCHAP,TTLS-MSCHAPV2,MSCHAPV2,MD5,GTC "password" [2]
"#;

/// List all certificate sets in the certs directory.
pub async fn list_certs_hostapd() -> Result<Json<CertsListResponse>, StatusCode> {
    let certs_dir = PathBuf::from(CERTS_DIR);
    if !certs_dir.exists() {
        return Ok(Json(CertsListResponse {
            success: true,
            certs: vec![],
        }));
    }

    let mut certs = Vec::new();

    let mut entries = match tokio::fs::read_dir(&certs_dir).await {
        Ok(e) => e,
        Err(_) => {
            return Ok(Json(CertsListResponse {
                success: true,
                certs: vec![],
            }));
        }
    };

    while let Ok(Some(entry)) = entries.next_entry().await {
        if !entry.path().is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let dir = entry.path();

        let has_ca = dir.join("ca.pem").exists();
        let has_server = dir.join("server.pem").exists();
        let has_key = dir.join("server.key").exists();
        let has_dh = dir.join("dh_param.pem").exists();

        let mut subject = String::new();
        let mut issuer = String::new();
        let mut not_before = String::new();
        let mut not_after = String::new();

        // Parse server cert details if it exists
        if has_server
            && let Ok(output) = Command::new("openssl")
                .args([
                    "x509",
                    "-noout",
                    "-subject",
                    "-issuer",
                    "-startdate",
                    "-enddate",
                    "-in",
                ])
                .arg(dir.join("server.pem"))
                .output()
                .await
        {
            let text = String::from_utf8_lossy(&output.stdout);
            for line in text.lines() {
                if let Some(v) = line.strip_prefix("subject=") {
                    subject = v.trim().to_string();
                } else if let Some(v) = line.strip_prefix("issuer=") {
                    issuer = v.trim().to_string();
                } else if let Some(v) = line.strip_prefix("notBefore=") {
                    not_before = v.trim().to_string();
                } else if let Some(v) = line.strip_prefix("notAfter=") {
                    not_after = v.trim().to_string();
                }
            }
        }

        certs.push(HostapdCertInfo {
            name,
            subject,
            issuer,
            not_before,
            not_after,
            has_ca,
            has_server,
            has_key,
            has_dh,
        });
    }

    Ok(Json(CertsListResponse {
        success: true,
        certs,
    }))
}

/// Generate a new CA + server certificate chain + DH params.
pub async fn generate_certs(
    Json(payload): Json<GenerateCertsRequest>,
) -> Result<Json<GenericResponse>, StatusCode> {
    let name = payload.name.unwrap_or_else(|| "default".to_string());
    // [R1] Reject path-traversal / absolute names before they reach join().
    if !is_valid_cert_name(&name) {
        return Ok(Json(GenericResponse {
            success: false,
            message:
                "Invalid certificate name (use letters, digits, '.', '-', '_'; no '/' or '..')"
                    .to_string(),
        }));
    }
    let cn = payload.cn.unwrap_or_else(|| "hostapd-karma".to_string());
    let country = payload.country.unwrap_or_else(|| "US".to_string());
    let org = payload.org.unwrap_or_else(|| "Karma AP".to_string());
    let key_size = payload.key_size.unwrap_or(2048);
    let days = payload.days.unwrap_or(365);

    let cert_dir = PathBuf::from(CERTS_DIR).join(&name);

    // Create directory
    if let Err(e) = tokio::fs::create_dir_all(&cert_dir).await {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to create cert directory: {}", e),
        }));
    }

    let ca_key = cert_dir.join("ca.key");
    let ca_pem = cert_dir.join("ca.pem");
    let server_key = cert_dir.join("server.key");
    let server_csr = cert_dir.join("server.csr");
    let server_pem = cert_dir.join("server.pem");
    let dh_param = cert_dir.join("dh_param.pem");

    let ca_subject = format!("/C={}/O={}/CN={} CA", country, org, cn);
    let server_subject = format!("/C={}/O={}/CN={}", country, org, cn);

    // 1. Generate CA key + self-signed cert
    let output = Command::new("openssl")
        .args([
            "req",
            "-x509",
            "-newkey",
            &format!("rsa:{}", key_size),
            "-keyout",
        ])
        .arg(&ca_key)
        .args(["-out"])
        .arg(&ca_pem)
        .args(["-days", &days.to_string(), "-nodes", "-subj", &ca_subject])
        .output()
        .await;

    if let Err(e) = output {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to generate CA: {}", e),
        }));
    }
    let output = output.unwrap();
    if !output.status.success() {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!(
                "CA generation failed: {}",
                String::from_utf8_lossy(&output.stderr)
            ),
        }));
    }

    // 2. Generate server key + CSR
    let output = Command::new("openssl")
        .args(["req", "-newkey", &format!("rsa:{}", key_size), "-keyout"])
        .arg(&server_key)
        .args(["-out"])
        .arg(&server_csr)
        .args(["-nodes", "-subj", &server_subject])
        .output()
        .await;

    if let Err(e) = output {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to generate server key: {}", e),
        }));
    }
    let output = output.unwrap();
    if !output.status.success() {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!(
                "Server key generation failed: {}",
                String::from_utf8_lossy(&output.stderr)
            ),
        }));
    }

    // 3. Sign server cert with CA
    let output = Command::new("openssl")
        .args(["x509", "-req", "-in"])
        .arg(&server_csr)
        .args(["-CA"])
        .arg(&ca_pem)
        .args(["-CAkey"])
        .arg(&ca_key)
        .args(["-CAcreateserial", "-out"])
        .arg(&server_pem)
        .args(["-days", &days.to_string()])
        .output()
        .await;

    if let Err(e) = output {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to sign server cert: {}", e),
        }));
    }
    let output = output.unwrap();
    if !output.status.success() {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!(
                "Server cert signing failed: {}",
                String::from_utf8_lossy(&output.stderr)
            ),
        }));
    }

    // 4. Generate DH parameters (2048-bit)
    let output = Command::new("openssl")
        .args(["dhparam", "-out"])
        .arg(&dh_param)
        .args(["2048"])
        .output()
        .await;

    if let Err(e) = output {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to generate DH params: {}", e),
        }));
    }
    let output = output.unwrap();
    if !output.status.success() {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!(
                "DH param generation failed: {}",
                String::from_utf8_lossy(&output.stderr)
            ),
        }));
    }

    // Clean up CSR and serial files
    let _ = tokio::fs::remove_file(&server_csr).await;
    let _ = tokio::fs::remove_file(cert_dir.join("ca.srl")).await;

    // Write EAP users file
    let eap_users_path = cert_dir.join("eap_users");
    if let Err(e) = tokio::fs::write(&eap_users_path, EAP_USERS_CONTENT).await {
        tracing::warn!("Failed to write EAP users file: {}", e);
    }

    Ok(Json(GenericResponse {
        success: true,
        message: format!(
            "Certificate set '{}' generated successfully (CA + server + DH params + EAP users)",
            name
        ),
    }))
}

/// Delete a certificate set by name.
pub async fn delete_certs(Path(name): Path<String>) -> Result<Json<GenericResponse>, StatusCode> {
    // [R1] Reject path-traversal / absolute names before remove_dir_all().
    if !is_valid_cert_name(&name) {
        return Ok(Json(GenericResponse {
            success: false,
            message: "Invalid certificate name".to_string(),
        }));
    }
    let cert_dir = PathBuf::from(CERTS_DIR).join(&name);

    if !cert_dir.exists() {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Certificate set '{}' not found", name),
        }));
    }

    if let Err(e) = tokio::fs::remove_dir_all(&cert_dir).await {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to delete certificate set '{}': {}", name, e),
        }));
    }

    Ok(Json(GenericResponse {
        success: true,
        message: format!("Certificate set '{}' deleted", name),
    }))
}

/// Upload certificate files (base64-encoded) from the dashboard server.
#[derive(Deserialize)]
pub struct UploadCertsRequest {
    pub name: String,
    pub files: std::collections::HashMap<String, String>, // filename -> base64 content
}

pub async fn upload_certs(
    Json(payload): Json<UploadCertsRequest>,
) -> Result<Json<GenericResponse>, StatusCode> {
    let name = payload.name;
    // [R1] Shared validator (same guard as the other cert endpoints).
    if !is_valid_cert_name(&name) {
        return Ok(Json(GenericResponse {
            success: false,
            message: "Invalid certificate name".to_string(),
        }));
    }

    let cert_dir = PathBuf::from(CERTS_DIR).join(&name);

    if let Err(e) = tokio::fs::create_dir_all(&cert_dir).await {
        return Ok(Json(GenericResponse {
            success: false,
            message: format!("Failed to create cert directory: {}", e),
        }));
    }

    use base64::Engine;
    let engine = base64::engine::general_purpose::STANDARD;

    // [A12] Track accepted and rejected filenames so the user gets feedback
    let allowed = [
        "ca.pem",
        "server.pem",
        "server.key",
        "dh_param.pem",
        "eap_users",
    ];
    let mut accepted: Vec<String> = Vec::new();
    let mut rejected: Vec<String> = Vec::new();

    for (filename, b64_content) in &payload.files {
        if !allowed.contains(&filename.as_str()) {
            rejected.push(filename.clone());
            continue;
        }
        match engine.decode(b64_content) {
            Ok(data) => {
                let file_path = cert_dir.join(filename);
                if let Err(e) = tokio::fs::write(&file_path, &data).await {
                    return Ok(Json(GenericResponse {
                        success: false,
                        message: format!("Failed to write {}: {}", filename, e),
                    }));
                }
                accepted.push(filename.clone());
            }
            Err(e) => {
                return Ok(Json(GenericResponse {
                    success: false,
                    message: format!("Invalid base64 for {}: {}", filename, e),
                }));
            }
        }
    }

    // [A12] Build informative response including rejected files
    let mut msg = format!(
        "Certificate set '{}' uploaded ({} files accepted)",
        name,
        accepted.len()
    );
    if !rejected.is_empty() {
        msg.push_str(&format!(
            ". Rejected (unrecognized): {}",
            rejected.join(", ")
        ));
    }

    Ok(Json(GenericResponse {
        success: true,
        message: msg,
    }))
}

/// Get the path to a certificate set's directory. Returns None if it doesn't exist.
pub fn get_cert_dir(name: &str) -> Option<PathBuf> {
    // [R1] Never resolve a traversing/absolute name to a path.
    if !is_valid_cert_name(name) {
        return None;
    }
    let dir = PathBuf::from(CERTS_DIR).join(name);
    if dir.exists() && dir.join("server.pem").exists() {
        Some(dir)
    } else {
        None
    }
}

#[derive(Deserialize)]
pub struct EapUserEntry {
    pub identity: String,
    pub password: String,
}

/// Build the EAP users file content from selected EAP and inner auth methods.
/// If no methods are specified, defaults to all supported methods.
/// If `users` is provided, specific user entries are added before the wildcard catch-all.
pub fn build_eap_users_content(
    eap_methods: Option<&[String]>,
    inner_auth: Option<&[String]>,
    users: Option<&[EapUserEntry]>,
) -> String {
    // Default EAP methods (outer authentication)
    let default_eap = ["PEAP", "TTLS", "TLS", "MD5", "GTC", "MSCHAPV2"];
    // Default inner authentication methods (inside PEAP/TTLS tunnel)
    let default_inner = [
        "TTLS-PAP",
        "TTLS-CHAP",
        "TTLS-MSCHAP",
        "TTLS-MSCHAPV2",
        "MSCHAPV2",
        "MD5",
        "GTC",
    ];

    // Allowed values for validation
    let allowed_eap: std::collections::HashSet<&str> = default_eap.iter().copied().collect();
    let allowed_inner: std::collections::HashSet<&str> = default_inner.iter().copied().collect();

    let eap: Vec<&str> = match eap_methods {
        Some(methods) if !methods.is_empty() => methods
            .iter()
            .map(|s| s.as_str())
            .filter(|s| allowed_eap.contains(s))
            .collect(),
        _ => default_eap.to_vec(),
    };

    let inner: Vec<&str> = match inner_auth {
        Some(methods) if !methods.is_empty() => methods
            .iter()
            .map(|s| s.as_str())
            .filter(|s| allowed_inner.contains(s))
            .collect(),
        _ => default_inner.to_vec(),
    };

    // Fall back to defaults if filtering removed everything
    let eap = if eap.is_empty() {
        default_eap.to_vec()
    } else {
        eap
    };
    let inner = if inner.is_empty() {
        default_inner.to_vec()
    } else {
        inner
    };

    let eap_line = eap.join(",");
    let inner_line = inner.join(",");

    let mut content = format!(
        "# EAP methods (outer authentication)\n\
         * {eap_line}\n\
         \n"
    );

    // Add specific user entries (these match before the wildcard catch-all)
    if let Some(users) = users {
        let valid_users: Vec<&EapUserEntry> = users
            .iter()
            .filter(|u| {
                !u.identity.is_empty()
                    && !u.password.is_empty()
                    && !u.identity.contains('"')
                    && !u.password.contains('"')
            })
            .collect();
        if !valid_users.is_empty() {
            // Inner methods for specific users (non-TTLS-prefixed methods)
            let user_inner: Vec<&str> = inner
                .iter()
                .filter(|m| !m.starts_with("TTLS-"))
                .copied()
                .collect();
            let user_inner_line = if user_inner.is_empty() {
                "MSCHAPV2,MD5,GTC".to_string()
            } else {
                user_inner.join(",")
            };

            content.push_str("# Known users (will authenticate successfully)\n");
            for user in &valid_users {
                content.push_str(&format!(
                    "\"{}\" {} \"{}\" [2]\n",
                    user.identity, user_inner_line, user.password
                ));
            }
            content.push('\n');
        }
    }

    content.push_str(&format!(
        "# Inner authentication (used inside PEAP/TTLS tunnel)\n\
             # Wildcard prefix matches any inner identity for credential capture\n\
             \"\"* {inner_line} \"password\" [2]\n"
    ));

    content
}

/// Write the EAP users file to a given path (used by mana.rs when building config).
pub async fn write_eap_users_file(
    path: &str,
    eap_methods: Option<&[String]>,
    inner_auth: Option<&[String]>,
    users: Option<&[EapUserEntry]>,
) -> Result<(), String> {
    let content = build_eap_users_content(eap_methods, inner_auth, users);
    tokio::fs::write(path, content)
        .await
        .map_err(|e| format!("Failed to write EAP users file: {}", e))
}

#[cfg(test)]
mod tests {
    use super::is_valid_cert_name;

    #[test]
    fn accepts_reasonable_names() {
        for ok in ["default", "corp-eap", "set_1", "my.certs", "AP01"] {
            assert!(is_valid_cert_name(ok), "should accept {ok:?}");
        }
    }

    #[test]
    fn rejects_traversal_and_absolute_and_empty() {
        for bad in [
            "",
            "..",
            "../foo",
            "foo/..",
            "a/b",
            "/etc",
            "/etc/passwd",
            "..%2f..",
            "foo\\bar",
            "a..b",
            "with space",
            "tab\tname",
        ] {
            assert!(!is_valid_cert_name(bad), "should reject {bad:?}");
        }
    }

    #[test]
    fn rejects_overlong_names() {
        assert!(!is_valid_cert_name(&"a".repeat(65)));
        assert!(is_valid_cert_name(&"a".repeat(64)));
    }
}
