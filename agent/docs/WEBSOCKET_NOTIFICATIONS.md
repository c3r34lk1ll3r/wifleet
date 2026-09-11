# WebSocket Real-Time Notifications

## Overview

The WiFi Agent now supports real-time notifications via WebSocket for:
1. **New Access Point detected** - When a new AP is discovered
2. **New Handshake captured** - When a WPA/WPA2 handshake is captured
3. **Rogue AP Client Connected** - When a client connects to your rogue access point

## WebSocket Endpoint

```
ws://localhost:8080/ws/notifications
```

## Connection

### JavaScript (Browser)

```javascript
// Connect to WebSocket
const ws = new WebSocket('ws://localhost:8080/ws/notifications');

ws.onopen = () => {
    console.log('Connected to WiFi Agent notifications');
};

ws.onmessage = (event) => {
    const notification = JSON.parse(event.data);
    handleNotification(notification);
};

ws.onerror = (error) => {
    console.error('WebSocket error:', error);
};

ws.onclose = () => {
    console.log('Disconnected from notifications');
    // Reconnect logic here
    setTimeout(() => {
        connectWebSocket();
    }, 3000);
};

// Keep-alive ping (optional but recommended)
setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
    }
}, 30000); // Every 30 seconds
```

### Python

```python
import websocket
import json
import rel

def on_message(ws, message):
    notification = json.loads(message)
    handle_notification(notification)

def on_error(ws, error):
    print(f"Error: {error}")

def on_close(ws, close_status_code, close_msg):
    print("Connection closed")

def on_open(ws):
    print("Connected to WiFi Agent notifications")
    
    # Start keep-alive ping
    def ping():
        ws.send("ping")
    rel.set_interval(30, ping)  # Ping every 30 seconds

ws = websocket.WebSocketApp(
    "ws://localhost:8080/ws/notifications",
    on_open=on_open,
    on_message=on_message,
    on_error=on_error,
    on_close=on_close
)

ws.run_forever(dispatcher=rel, reconnect=5)
rel.signal(2, rel.abort)
rel.dispatch()
```

### Node.js

```javascript
const WebSocket = require('ws');

function connect() {
    const ws = new WebSocket('ws://localhost:8080/ws/notifications');

    ws.on('open', () => {
        console.log('Connected to WiFi Agent notifications');
        
        // Keep-alive ping
        setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send('ping');
            }
        }, 30000);
    });

    ws.on('message', (data) => {
        const notification = JSON.parse(data);
        handleNotification(notification);
    });

    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
    });

    ws.on('close', () => {
        console.log('Connection closed. Reconnecting...');
        setTimeout(connect, 3000); // Reconnect after 3 seconds
    });
}

connect();

function handleNotification(notification) {
    console.log('Received notification:', notification);
    
    switch (notification.type) {
        case 'connected':
            console.log('Connection established:', notification.message);
            break;
            
        case 'new_access_point':
            console.log(`🆕 New AP: ${notification.ssid} (${notification.bssid})`);
            console.log(`   Channel: ${notification.channel}, Security: ${notification.security}`);
            console.log(`   Signal: ${notification.signal_strength} dBm`);
            break;
            
        case 'new_handshake':
            console.log(`🔑 Handshake captured: ${notification.ssid}`);
            console.log(`   BSSID: ${notification.bssid}, Client: ${notification.client_mac}`);
            console.log(`   Messages: ${notification.message_pair}, Type: ${notification.capture_type}`);
            console.log(`   ID: ${notification.id}`);
            break;
            
        case 'rogue_ap_client_connected':
            console.log(`👤 Client connected to rogue AP: ${notification.client_mac}`);
            console.log(`   Interface: ${notification.interface}`);
            console.log(`   Signal: ${notification.signal_strength} dBm`);
            break;
    }
}
```

## Notification Types

### 1. Connection Confirmation

Sent immediately upon WebSocket connection establishment.

```json
{
  "type": "connected",
  "message": "Connected to WiFi Agent notifications",
  "timestamp": "2026-02-20T09:00:00.000Z"
}
```

### 2. New Access Point

Triggered when a new AP beacon is detected for the first time.

```json
{
  "type": "new_access_point",
  "ssid": "HomeWiFi",
  "bssid": "AA:BB:CC:DD:EE:FF",
  "channel": 6,
  "security": "WPA2-PSK",
  "signal_strength": -45,
  "timestamp": "2026-02-20T09:01:23.456Z"
}
```

**Fields:**
- `type`: Always `"new_access_point"`
- `ssid`: Network name (string, may be `"<hidden>"` for hidden SSIDs)
- `bssid`: MAC address of the access point (string)
- `channel`: WiFi channel number (1-165)
- `security`: Security type (e.g., "Open", "WPA2-PSK", "WPA3-SAE")
- `signal_strength`: Signal in dBm (negative integer, e.g., -45)
- `timestamp`: ISO 8601 timestamp

### 3. New Handshake

Triggered when a WPA/WPA2/WPA3 handshake is captured (partial or complete).

```json
{
  "type": "new_handshake",
  "id": "hs_a1b2c3d4",
  "ssid": "SecureNetwork",
  "bssid": "11:22:33:44:55:66",
  "client_mac": "AA:BB:CC:DD:EE:FF",
  "message_pair": "M1M2M3M4",
  "capture_type": "full",
  "timestamp": "2026-02-20T09:05:30.123Z"
}
```

**Fields:**
- `type`: Always `"new_handshake"`
- `id`: Unique handshake identifier (use for download: `/api/handshake/{id}/download`)
- `ssid`: Network name (string)
- `bssid`: AP MAC address (string)
- `client_mac`: Client MAC address that authenticated (string)
- `message_pair`: EAPOL messages captured (e.g., "M1M2", "M1M2M3M4")
- `capture_type`: `"full"` (all 4 messages) or `"partial"` (incomplete)
- `timestamp`: ISO 8601 timestamp

**Download PCAP:**
```bash
curl -O http://localhost:8080/api/handshake/hs_a1b2c3d4/download
```

### 4. Rogue AP Client Connected

Triggered when a client connects to your rogue access point (MANA attack).

```json
{
  "type": "rogue_ap_client_connected",
  "interface": "wlan0",
  "client_mac": "AA:BB:CC:DD:EE:FF",
  "signal_strength": -52,
  "timestamp": "2026-02-20T09:10:15.789Z"
}
```

**Fields:**
- `type`: Always `"rogue_ap_client_connected"`
- `interface`: Network interface running the rogue AP (string)
- `client_mac`: MAC address of connected client (string)
- `signal_strength`: Signal in dBm (negative integer)
- `timestamp`: ISO 8601 timestamp

## React Example

```jsx
import React, { useEffect, useState } from 'react';

function NotificationFeed() {
    const [notifications, setNotifications] = useState([]);
    const [connected, setConnected] = useState(false);
    const [ws, setWs] = useState(null);

    useEffect(() => {
        connectWebSocket();
        
        return () => {
            if (ws) ws.close();
        };
    }, []);

    const connectWebSocket = () => {
        const websocket = new WebSocket('ws://localhost:8080/ws/notifications');

        websocket.onopen = () => {
            console.log('Connected');
            setConnected(true);
        };

        websocket.onmessage = (event) => {
            const notification = JSON.parse(event.data);
            
            if (notification.type !== 'connected') {
                setNotifications(prev => [notification, ...prev].slice(0, 50)); // Keep last 50
            }
        };

        websocket.onclose = () => {
            console.log('Disconnected');
            setConnected(false);
            // Reconnect after 3 seconds
            setTimeout(connectWebSocket, 3000);
        };

        websocket.onerror = (error) => {
            console.error('WebSocket error:', error);
        };

        setWs(websocket);
    };

    return (
        <div>
            <div className="status">
                Status: {connected ? '🟢 Connected' : '🔴 Disconnected'}
            </div>
            
            <div className="notifications">
                <h2>Real-Time Notifications</h2>
                {notifications.map((notif, index) => (
                    <NotificationItem key={index} notification={notif} />
                ))}
            </div>
        </div>
    );
}

function NotificationItem({ notification }) {
    switch (notification.type) {
        case 'new_access_point':
            return (
                <div className="notification ap">
                    <strong>🆕 New AP Detected</strong>
                    <div>SSID: {notification.ssid}</div>
                    <div>BSSID: {notification.bssid}</div>
                    <div>Channel: {notification.channel} | Security: {notification.security}</div>
                    <div>Signal: {notification.signal_strength} dBm</div>
                    <small>{notification.timestamp}</small>
                </div>
            );
            
        case 'new_handshake':
            return (
                <div className="notification handshake">
                    <strong>🔑 Handshake Captured</strong>
                    <div>SSID: {notification.ssid}</div>
                    <div>AP: {notification.bssid} | Client: {notification.client_mac}</div>
                    <div>Messages: {notification.message_pair} | Type: {notification.capture_type}</div>
                    <a href={`/api/handshake/${notification.id}/download`}>Download PCAP</a>
                    <small>{notification.timestamp}</small>
                </div>
            );
            
        case 'rogue_ap_client_connected':
            return (
                <div className="notification client">
                    <strong>👤 Client Connected to Rogue AP</strong>
                    <div>MAC: {notification.client_mac}</div>
                    <div>Interface: {notification.interface}</div>
                    <div>Signal: {notification.signal_strength} dBm</div>
                    <small>{notification.timestamp}</small>
                </div>
            );
            
        default:
            return null;
    }
}

export default NotificationFeed;
```

## Best Practices

### 1. Auto-Reconnect

Always implement reconnection logic:
```javascript
function connect() {
    const ws = new WebSocket('ws://localhost:8080/ws/notifications');
    
    ws.onclose = () => {
        console.log('Reconnecting in 3 seconds...');
        setTimeout(connect, 3000);
    };
}
```

### 2. Keep-Alive

Send ping messages every 30 seconds to prevent timeout:
```javascript
setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
    }
}, 30000);
```

### 3. Error Handling

Handle errors gracefully:
```javascript
ws.onerror = (error) => {
    console.error('WebSocket error:', error);
    // Optionally show user notification
};
```

### 4. Message Buffering

The server has a buffer of 100 messages. If your client disconnects, older messages may be dropped. Consider:
- Periodic polling of REST APIs for historical data
- Storing important notifications client-side

## Testing

### Test with websocat

```bash
# Install websocat
cargo install websocat

# Connect and listen
websocat ws://localhost:8080/ws/notifications
```

### Test with wscat

```bash
# Install wscat
npm install -g wscat

# Connect
wscat -c ws://localhost:8080/ws/notifications
```

### Simulate Events

While connected to WebSocket, trigger events:

**New AP:**
```bash
# Start scanning
curl -X POST http://localhost:8080/api/scan/start \
  -H "Content-Type: application/json" \
  -d '{"interface": "wlan0"}'
```

**New Handshake:**
```bash
# Start deauth attack to force handshake
curl -X POST http://localhost:8080/api/attack/deauth \
  -H "Content-Type: application/json" \
  -d '{
    "interface": "wlan0",
    "bssid": "AA:BB:CC:DD:EE:FF",
    "client": "11:22:33:44:55:66"
  }'
```

**Rogue AP Client:**
```bash
# Start MANA attack
curl -X POST http://localhost:8080/api/attack/mana \
  -H "Content-Type: application/json" \
  -d '{
    "interface": "wlan0",
    "ssid": "FreeWiFi"
  }'

# Check status (triggers notifications for new clients)
curl http://localhost:8080/api/attack/mana/wlan0/status
```

## Performance Notes

- **Broadcast channel capacity:** 100 messages
- **Older messages dropped** if buffer fills
- **Multiple clients supported** - all receive the same notifications
- **No authentication** - secure your network or add auth layer

## Troubleshooting

### Connection Refused
- Ensure server is running on port 8080
- Check firewall rules

### No Notifications Received
- Verify events are actually occurring (check REST APIs)
- Check browser console for errors
- Test with `websocat` or `wscat`

### Frequent Disconnects
- Implement keep-alive pings
- Check network stability
- Review server logs

## Summary

**Endpoint:** `ws://localhost:8080/ws/notifications`

**Notification Types:**
1. `new_access_point` - New AP detected
2. `new_handshake` - Handshake captured
3. `rogue_ap_client_connected` - Client connected to rogue AP

**Features:**
- Real-time updates
- JSON format
- Auto-reconnect support
- Keep-alive mechanism
- Multi-client broadcast
