use axum::Json;
use serde::Deserialize;

use crate::beacon::store::{CAPTURE_CONFIG, CaptureConfig, lock_or_recover};

#[derive(Deserialize)]
pub struct UpdateCaptureConfigRequest {
    pub access_points: Option<bool>,
    pub clients: Option<bool>,
    pub handshakes: Option<bool>,
}

pub async fn get_capture_config() -> Json<CaptureConfig> {
    Json(lock_or_recover(&CAPTURE_CONFIG).clone())
}

pub async fn update_capture_config(
    Json(body): Json<UpdateCaptureConfigRequest>,
) -> Json<CaptureConfig> {
    let mut config = lock_or_recover(&CAPTURE_CONFIG);
    if let Some(v) = body.access_points {
        config.access_points = v;
    }
    if let Some(v) = body.clients {
        config.clients = v;
    }
    if let Some(v) = body.handshakes {
        config.handshakes = v;
    }
    crate::db::save_capture_config(&config);
    Json(config.clone())
}
