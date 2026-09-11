# Device Info API Documentation

## Overview
The Device Info API provides endpoints for monitoring and controlling the WiFi capture device, including interface management, channel control, and scanning operations.

## Base URL

```
http://YOUR_DEVICE_IP:PORT/api
```

## Authentication

All requests require authentication via Bearer token:

```http
Authorization: Bearer YOUR_API_KEY
```

---

## Endpoints

### 1. Get Device Info

Retrieve current device status and configuration.

**Endpoint**: `GET /info`

**Response**:
```json
{
  "interfaces": [
    {
      "name": "wlan0",
      "mac_address": "AA:BB:CC:DD:EE:FF",
      "mode": "monitor",
      "driver": "ath9k_htc",
      "chipset": "Atheros AR9271",
      "tx_power": 20
    }
  ],
  "ip_address": "192.168.1.105",
  "current_channel": 6,
  "frequency_band": "2.4GHz",
  "scanning": false,
  "hostname": "wifi-hunter-01",
  "uptime": 3600
}
```

**Response Fields**:

| Field | Type | Description |
|-------|------|-------------|
| `interfaces` | array | List of WiFi interfaces |
| `interfaces[].name` | string | Interface name (e.g., wlan0, wlan1) |
| `interfaces[].mac_address` | string | MAC address of the interface |
| `interfaces[].mode` | string | Current mode: `monitor`, `managed`, `master`, `ad-hoc`, `mesh`, `unknown` |
| `interfaces[].driver` | string | Kernel driver name |
| `interfaces[].chipset` | string | (Optional) Chipset description |
| `interfaces[].tx_power` | number | (Optional) Transmit power in dBm |
| `ip_address` | string | Device IP address |
| `current_channel` | number | Currently tuned WiFi channel |
| `frequency_band` | string | Active band: `2.4GHz`, `5GHz`, or `dual` |
| `scanning` | boolean | Whether channel hopping scan is active |
| `hostname` | string | (Optional) Device hostname |
| `uptime` | number | (Optional) Device uptime in seconds |

---

### 2. Start Channel Scan

Start channel hopping scan across specified frequency band.

**Endpoint**: `POST /scan/start`

**Request Body**:
```json
{
  "band": "all",
  "dwell_time": 250
}
```

**Parameters**:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `band` | string | Yes | Frequency band: `2.4GHz`, `5GHz`, or `all` |
| `dwell_time` | number | No | Time in ms to stay on each channel (default: 250) |

**Response**:
```json
{
  "status": "success",
  "message": "Channel scan started on all bands"
}
```

**Channel Lists by Band**:

- **2.4GHz**: Channels 1-14
- **5GHz**: Channels 36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165

---

### 3. Stop Channel Scan

Stop the currently running channel hopping scan.

**Endpoint**: `POST /scan/stop`

**Request Body**: None

**Response**:
```json
{
  "status": "success",
  "message": "Channel scan stopped"
}
```

---

### 4. Set Channel

Manually set the capture interface to a specific channel.

**Endpoint**: `POST /channel`

**Request Body**:
```json
{
  "channel": 6,
  "band": "2.4GHz"
}
```

**Parameters**:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `channel` | number | Yes | WiFi channel number |
| `band` | string | Yes | Frequency band: `2.4GHz` or `5GHz` |

**Response**:
```json
{
  "status": "success",
  "message": "Channel set to 6"
}
```

**Valid Channels**:

| Band | Valid Channels |
|------|---------------|
| 2.4GHz | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14 |
| 5GHz | 36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165 |

---

### 5. Set Interface Mode

Change the operating mode of a WiFi interface.

**Endpoint**: `POST /interface/mode`

**Request Body**:
```json
{
  "interface": "wlan0",
  "mode": "monitor"
}
```

**Parameters**:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `interface` | string | Yes | Interface name (e.g., wlan0) |
| `mode` | string | Yes | Target mode: `monitor` or `managed` |

**Response**:
```json
{
  "status": "success",
  "message": "Interface wlan0 set to monitor mode"
}
```

**Mode Descriptions**:

| Mode | Description |
|------|-------------|
| `monitor` | Passive monitoring mode for packet capture |
| `managed` | Standard client mode for network connection |

---

## Error Responses

### Invalid Parameters
```json
{
  "status": "error",
  "message": "Invalid channel: 15 is not a valid 2.4GHz channel"
}
```

### Interface Not Found
```json
{
  "status": "error",
  "message": "Interface wlan2 not found"
}
```

### Scan Already Running
```json
{
  "status": "error",
  "message": "Cannot set channel while scan is active"
}
```

---

## Interface Modes Reference

| Mode | Icon Color | Description |
|------|------------|-------------|
| `monitor` | Red | Passive monitoring for packet capture |
| `managed` | Green | Standard WiFi client mode |
| `master` | Blue | Access point mode |
| `ad-hoc` | Orange | Peer-to-peer mode |
| `mesh` | Purple | Mesh networking mode |

---

## Frequency Band Information

### 2.4 GHz Band
- **Channels**: 1-14 (14 is Japan only)
- **Frequency Range**: 2.400 - 2.4835 GHz
- **Pros**: Better range, wall penetration
- **Cons**: More interference, fewer non-overlapping channels

### 5 GHz Band
- **Channels**: 36-165 (availability varies by region)
- **Frequency Range**: 5.150 - 5.850 GHz
- **Pros**: More channels, less interference, higher speeds
- **Cons**: Shorter range, less wall penetration

### DFS Channels (5 GHz)
Channels 52-64 and 100-144 are DFS (Dynamic Frequency Selection) channels:
- May require radar detection
- Some devices may not support these channels
- May have restrictions in certain regions

---

## Best Practices

### For Reconnaissance
1. Start with channel scanning on "all" bands to discover networks
2. Once targets identified, lock to specific channel for better capture
3. Use 5GHz for less crowded environments

### For Handshake Capture
1. Lock to target AP's channel
2. Stop scanning before initiating deauth attacks
3. Monitor on same channel as target

### Interface Management
1. Ensure interface is in monitor mode before scanning
2. Use `managed` mode for connecting to networks
3. Some attacks require specific modes

---

## Example Usage

### Python
```python
import requests

API_URL = "http://192.168.1.105:8080/api"
headers = {"Authorization": "Bearer YOUR_API_KEY"}

# Get device info
response = requests.get(f"{API_URL}/info", headers=headers)
info = response.json()
print(f"Current channel: {info['current_channel']}")

# Start scanning
requests.post(f"{API_URL}/scan/start", 
              json={"band": "2.4GHz"}, 
              headers=headers)

# Set specific channel
requests.post(f"{API_URL}/channel",
              json={"channel": 6, "band": "2.4GHz"},
              headers=headers)
```

### curl
```bash
# Get device info
curl -X GET http://192.168.1.105:8080/api/info \
  -H "Authorization: Bearer YOUR_API_KEY"

# Start scan on all bands
curl -X POST http://192.168.1.105:8080/api/scan/start \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"band": "all"}'

# Set channel to 36 (5GHz)
curl -X POST http://192.168.1.105:8080/api/channel \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"channel": 36, "band": "5GHz"}'
```

---

## Testing

Use the example file `public/info_example.json` to test the UI in development mode without a connected device.

---

**Version**: 1.0.0  
**Last Updated**: January 2026  
**Status**: Production Ready ✅
