use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

// WebSocket notification types
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Notification {
    NewAccessPoint {
        ssid: String,
        bssid: String,
        channel: u8,
        security: String,
        signal_strength: i8,
        timestamp: String,
    },
    NewHandshake {
        id: String,
        ssid: String,
        bssid: String,
        client_mac: String,
        message_pair: String,
        capture_type: String,
        timestamp: String,
    },
    RogueApClientConnected {
        interface: String,
        client_mac: String,
        signal_strength: i8,
        timestamp: String,
    },
    RogueAlertDetected {
        id: String,
        alert_type: String,
        ssid: String,
        bssid: String,
        details: String,
        severity: String,
        timestamp: String,
    },
}

// Global broadcast channel for notifications
// Capacity of 100 messages - older messages dropped if not consumed
pub static NOTIFICATION_SENDER: Lazy<broadcast::Sender<Notification>> = Lazy::new(|| {
    let (tx, _) = broadcast::channel(100);
    tx
});

// Helper function to send notifications
pub fn send_notification(notification: Notification) {
    // Ignore errors if no receivers are connected
    let _ = NOTIFICATION_SENDER.send(notification);
}

// Helper functions for each notification type
pub fn notify_new_access_point(
    ssid: String,
    bssid: String,
    channel: u8,
    security: String,
    signal_strength: i8,
    timestamp: String,
) {
    tracing::info!(
        "Sending NewAccessPoint notification - SSID: '{}', BSSID: {}",
        ssid,
        bssid
    );
    send_notification(Notification::NewAccessPoint {
        ssid,
        bssid,
        channel,
        security,
        signal_strength,
        timestamp,
    });
}

pub fn notify_new_handshake(
    id: String,
    ssid: String,
    bssid: String,
    client_mac: String,
    message_pair: String,
    capture_type: String,
    timestamp: String,
) {
    send_notification(Notification::NewHandshake {
        id,
        ssid,
        bssid,
        client_mac,
        message_pair,
        capture_type,
        timestamp,
    });
}

pub fn notify_rogue_ap_client_connected(
    interface: String,
    client_mac: String,
    signal_strength: i8,
    timestamp: String,
) {
    send_notification(Notification::RogueApClientConnected {
        interface,
        client_mac,
        signal_strength,
        timestamp,
    });
}

pub fn notify_rogue_alert_detected(
    id: String,
    alert_type: String,
    ssid: String,
    bssid: String,
    details: String,
    severity: String,
    timestamp: String,
) {
    send_notification(Notification::RogueAlertDetected {
        id,
        alert_type,
        ssid,
        bssid,
        details,
        severity,
        timestamp,
    });
}
