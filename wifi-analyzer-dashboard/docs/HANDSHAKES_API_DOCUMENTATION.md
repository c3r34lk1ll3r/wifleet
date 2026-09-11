# Handshakes API Documentation

## Overview
The Handshakes API endpoint provides access to captured WPA/WPA2 4-way handshake data from your WiFi capture device. This endpoint is essential for WiFi security auditing and penetration testing.

## Endpoint

```
GET /handshakes
```

## Authentication
If configured, requests should include the API key in the Authorization header:
```
Authorization: Bearer YOUR_API_KEY
```

## Response Format

The endpoint returns a JSON object containing an array of handshake captures:

```json
{
  "handshakes": [
    {
      "id": "hs_001",
      "client_mac": "aa:bb:cc:dd:ee:ff",
      "ap_mac": "11:22:33:44:55:66",
      "ssid": "TargetNetwork",
      "timestamp": "2024-01-15T14:30:45Z",
      "capture_type": "full",
      "message_pair": "M1M2M3M4",
      "signal_strength": -45,
      "channel": 6,
      "encryption": "WPA2-PSK",
      "anonce": "a1b2c3d4...",
      "snonce": "e5f6g7h8...",
      "mic": "valid",
      "file_path": "/captures/handshake_001.pcap"
    }
  ]
}
```

## Field Descriptions

### Required Fields

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique identifier for the handshake capture |
| `client_mac` | string | MAC address of the client device (format: `aa:bb:cc:dd:ee:ff`) |
| `ap_mac` | string | MAC address of the access point (format: `aa:bb:cc:dd:ee:ff`) |
| `ssid` | string | Network name (SSID) |
| `timestamp` | string | ISO 8601 timestamp of when the handshake was captured |
| `capture_type` | string | Type of capture: `"full"` or `"partial"` |
| `message_pair` | string | Which EAPOL messages were captured (e.g., `"M1M2M3M4"`, `"M1M2"`, `"M2M3"`) |
| `signal_strength` | number | Signal strength in dBm (typically -30 to -90) |
| `channel` | number | WiFi channel number (1-14 for 2.4GHz, 36-165 for 5GHz) |
| `encryption` | string | Encryption type (e.g., `"WPA-PSK"`, `"WPA2-PSK"`, `"WPA3-SAE"`) |
| `mic` | string | Message Integrity Check status: `"valid"`, `"invalid"`, or `"pending"` |
| `file_path` | string | Path to the capture file (PCAP format) |

### Optional Fields

| Field | Type | Description |
|-------|------|-------------|
| `anonce` | string | Authenticator nonce (AP random number) - hex encoded |
| `snonce` | string | Supplicant nonce (client random number) - hex encoded |
| `eapol_length` | number | Length of EAPOL frame in bytes |
| `key_version` | number | WPA key version (1, 2, or 3) |

## WPA/WPA2 4-Way Handshake Explained

The WPA/WPA2 4-way handshake is an authentication mechanism between a client and access point:

1. **Message 1 (M1)**: AP → Client - AP sends ANonce (random number)
2. **Message 2 (M2)**: Client → AP - Client sends SNonce + MIC
3. **Message 3 (M3)**: AP → Client - AP sends GTK (Group Temporal Key) + MIC
4. **Message 4 (M4)**: Client → AP - Client acknowledges + MIC

### Capture Types

- **Full Capture** (`capture_type: "full"`, `message_pair: "M1M2M3M4"`):
  - All four messages captured
  - Best for offline password cracking
  - Contains complete authentication sequence
  - MIC validation possible

- **Partial Capture** (`capture_type: "partial"`):
  - Only some messages captured (e.g., `"M1M2"`, `"M1M2M3"`, `"M2M3"`)
  - May still be usable depending on which messages are present
  - M1 and M2 are minimum required for basic attacks
  - Less reliable than full captures

### MIC Status

The Message Integrity Check (MIC) validates the handshake integrity:

- **`"valid"`**: MIC verification passed - handshake is intact and usable
- **`"invalid"`**: MIC verification failed - may indicate corruption or PMKID capture
- **`"pending"`**: MIC validation not yet performed or requires additional processing

## Example Response

```json
{
  "handshakes": [
    {
      "id": "hs_001",
      "client_mac": "d8:cb:8a:12:34:56",
      "ap_mac": "00:1a:2b:3c:4d:5e",
      "ssid": "CoffeeShop_WiFi",
      "timestamp": "2024-01-15T14:30:45Z",
      "capture_type": "full",
      "message_pair": "M1M2M3M4",
      "signal_strength": -45,
      "channel": 6,
      "encryption": "WPA2-PSK",
      "anonce": "3a4f5e6d7c8b9a0f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1",
      "snonce": "1f2e3d4c5b6a79889706a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4",
      "mic": "valid",
      "file_path": "/captures/2024-01-15/handshake_001.pcap"
    },
    {
      "id": "hs_002",
      "client_mac": "3c:f0:11:aa:bb:cc",
      "ap_mac": "00:1a:2b:3c:4d:5e",
      "ssid": "CoffeeShop_WiFi",
      "timestamp": "2024-01-15T14:35:12Z",
      "capture_type": "partial",
      "message_pair": "M1M2",
      "signal_strength": -58,
      "channel": 6,
      "encryption": "WPA2-PSK",
      "mic": "pending",
      "file_path": "/captures/2024-01-15/handshake_002.pcap"
    }
  ]
}
```

## Error Responses

### 401 Unauthorized
```json
{
  "error": "Unauthorized",
  "message": "Invalid or missing API key"
}
```

### 500 Internal Server Error
```json
{
  "error": "Internal Server Error",
  "message": "Failed to retrieve handshakes"
}
```

## Implementation Notes

### For Device Developers

1. **Capture Storage**: Store handshakes in PCAP format compatible with tools like Wireshark, aircrack-ng, and hashcat
2. **MIC Validation**: Validate MIC when possible to ensure capture quality
3. **Deduplication**: Consider deduplicating captures from the same client/AP pair within a time window
4. **File Management**: Organize capture files by date and provide stable file paths
5. **Metadata**: Include as much metadata as possible for analysis

### For Dashboard Users

1. **Development Mode**: When no API is configured, example data loads from `/handshakes_example.json`
2. **Production Mode**: Configure device API URL in Settings to connect to real hardware
3. **File Downloads**: Use the file_path to retrieve full PCAP files for analysis
4. **Filtering**: Filter by capture type, encryption, or MIC status to focus on usable captures

## Usage with Cracking Tools

Full handshakes with valid MIC can be used with password cracking tools:

### hashcat
```bash
# Convert PCAP to hashcat format
hcxpcapngtool -o hash.hc22000 handshake.pcap

# Crack with hashcat
hashcat -m 22000 hash.hc22000 wordlist.txt
```

### aircrack-ng
```bash
aircrack-ng -w wordlist.txt handshake.pcap
```

## Legal and Ethical Considerations

**CRITICAL**: Capturing and analyzing WPA/WPA2 handshakes must only be performed:

1. ✅ On networks you own or have explicit written authorization to test
2. ✅ As part of authorized penetration testing engagements
3. ✅ For educational purposes in controlled lab environments
4. ✅ With proper documentation and reporting

**NEVER**:
- ❌ Capture handshakes from networks without permission
- ❌ Use captures for unauthorized access
- ❌ Share or distribute captures without authorization
- ❌ Test networks in public spaces without proper authorization

**Penalties**: Unauthorized WiFi network access is illegal in most jurisdictions and can result in:
- Criminal charges (e.g., Computer Fraud and Abuse Act in US)
- Civil liability
- Professional sanctions
- Prison time and significant fines

## Best Practices

1. **Authorization**: Always obtain written authorization before testing
2. **Scope**: Stay within the defined scope of your engagement
3. **Documentation**: Document all captures and their purposes
4. **Secure Storage**: Store capture files securely with appropriate access controls
5. **Data Retention**: Follow data retention policies and delete captures after engagement completion
6. **Reporting**: Report findings through proper channels (responsible disclosure)

## Technical Reference

- **IEEE 802.11i**: WPA/WPA2 security specification
- **RFC 4017**: Extensible Authentication Protocol (EAP) applicability
- **WPA3**: Consider upgrading to WPA3-SAE which is resistant to offline dictionary attacks

## Related Endpoints

- `GET /ap` - List access points (find target networks)
- `GET /probes` - Monitor client activity (identify active clients)

## Support

For device-specific implementation questions, refer to your capture device documentation or contact your hardware vendor.
