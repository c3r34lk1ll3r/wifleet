# Access Points API

## Endpoint: `/ap`

### Description
Returns a list of all detected WiFi access points with their properties.

### Request
```
GET /ap
```

#### Headers (optional)
```
Authorization: Bearer <your-api-key>
```

### Response
```json
{
  "access_points": [
    {
      "ssid": "Network Name",
      "bssid": "AA:BB:CC:DD:EE:FF",
      "frequency": 5180,
      "channel": 36,
      "signal_strength": -45,
      "security": "WPA2-PSK",
      "bandwidth": "80 MHz"
    }
  ]
}
```

### Response Fields

| Field | Type | Description |
|-------|------|-------------|
| `ssid` | string | Network name (SSID) |
| `bssid` | string | MAC address of the access point |
| `frequency` | number | Frequency in MHz (e.g., 2437 for 2.4GHz, 5180 for 5GHz) |
| `channel` | number | WiFi channel number |
| `signal_strength` | number | Signal strength in dBm (typically -30 to -90) |
| `security` | string | Security type (e.g., "Open", "WPA2-PSK", "WPA3", "WEP") |
| `bandwidth` | string | Channel bandwidth (e.g., "20 MHz", "40 MHz", "80 MHz") |

### Frequency Bands

- **2.4 GHz**: 2400-2500 MHz
  - Channels: 1-14
  - Common frequencies: 2412, 2437, 2462 MHz
  
- **5 GHz**: 5000-6000 MHz
  - Channels: 36, 40, 44, 48, 149, 153, 157, 161
  - Common frequencies: 5180, 5200, 5220, 5240, 5745, 5765, 5785 MHz

- **6 GHz**: 6000+ MHz (WiFi 6E)

### Signal Strength Guide

- **-30 to -50 dBm**: Excellent signal
- **-50 to -60 dBm**: Good signal
- **-60 to -70 dBm**: Fair signal
- **-70 to -80 dBm**: Weak signal
- **-80 to -90 dBm**: Very weak signal

### Example Implementation

See `public/ap_example.json` for a complete example of the expected response format.

### Testing

You can test the API using the example JSON file:
1. Ensure your device API returns data in the same format
2. The dashboard will automatically fetch from `{your-api-url}/ap`
3. Use the "Test Connection" button in Settings to verify connectivity

### Security Notes

- If your device requires authentication, set the API key in Settings
- The API key will be sent as a Bearer token in the Authorization header
- Use HTTPS in production environments
