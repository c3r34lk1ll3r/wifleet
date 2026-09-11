use crate::notifications;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};

pub async fn websocket_handler(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(handle_websocket)
}

async fn handle_websocket(socket: WebSocket) {
    tracing::debug!("WebSocket:Client connected");

    let (mut sender, mut receiver) = socket.split();

    let mut rx = notifications::NOTIFICATION_SENDER.subscribe();

    let welcome = serde_json::json!({
        "type": "connected",
        "message": "Connected to WiFi Agent notifications",
        "timestamp": chrono::Utc::now().to_rfc3339()
    });

    if sender
        .send(Message::Text(welcome.to_string().into()))
        .await
        .is_err()
    {
        tracing::debug!("WebSocket:Failed to send welcome message");
        return;
    }

    loop {
        tokio::select! {
            notification = rx.recv() => {
                match notification {
                    Ok(notif) => {
                        match serde_json::to_string(&notif) {
                            Ok(json) => {
                                if sender.send(Message::Text(json.into())).await.is_err() {
                                    tracing::debug!("WebSocket:Client disconnected");
                                    break;
                                }
                            }
                            Err(e) => {
                                tracing::warn!("WebSocket:Failed to serialize notification: {}", e);
                            }
                        }
                    }
                    Err(e) => {
                        tracing::warn!("WebSocket:Broadcast error: {}", e);
                        break;
                    }
                }
            }

            msg = receiver.next() => {
                match msg {
                    Some(Ok(Message::Text(text))) => {
                        if text.as_str() == "ping"
                            && sender.send(Message::Text("pong".into())).await.is_err() {
                                break;
                            }
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        tracing::debug!("WebSocket:Client closed connection");
                        break;
                    }
                    Some(Err(e)) => {
                        tracing::warn!("WebSocket:Error receiving message: {}", e);
                        break;
                    }
                    _ => {}
                }
            }
        }
    }

    tracing::debug!("WebSocket:Connection closed");
}
