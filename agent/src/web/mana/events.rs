//! [P4.1] Event-log lifecycle for the MANA attack: the listener stop handle,
//! the event-log read endpoint, and the clear-log endpoint.
//! Split out of the former monolithic mana.rs.

use super::*;

pub async fn get_event_log(Path(interface): Path<String>) -> Json<EventLogResponse> {
    // [A2] Validate interface name from path parameter
    if !crate::web::common::is_valid_interface_name(&interface) {
        return Json(EventLogResponse { events: Vec::new() });
    }

    let events = EVENT_LOG
        .lock()
        .ok()
        .and_then(|logs| logs.get(&interface).cloned())
        .unwrap_or_default();
    Json(EventLogResponse { events })
}

pub async fn clear_event_log(Json(payload): Json<ClearDataRequest>) -> Json<serde_json::Value> {
    // [A2] Validate interface name
    if !crate::web::common::is_valid_interface_name(&payload.interface) {
        return Json(serde_json::json!({ "success": false, "message": "Invalid interface name" }));
    }
    if let Ok(mut logs) = EVENT_LOG.lock() {
        logs.remove(&payload.interface);
    }
    Json(serde_json::json!({ "success": true }))
}

pub(super) fn stop_event_listener(interface: &str) {
    if let Ok(mut listeners) = EVENT_LISTENERS.lock() {
        if let Some(stop_tx) = listeners.remove(interface) {
            // [A3] Log if stop signal fails to send
            if let Err(e) = stop_tx.send(true) {
                tracing::warn!(
                    "Failed to send stop signal for event listener on {}: {}",
                    interface,
                    e
                );
            }
        }
    }
}
