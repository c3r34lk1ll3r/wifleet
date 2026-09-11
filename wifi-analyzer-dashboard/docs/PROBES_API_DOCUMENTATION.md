# Probes API Documentation

## Endpoint: `/probes`

### Description
Returns a list of probe requests sent by client devices searching for WiFi networks. Probe requests are management frames sent by WiFi clients to discover available networks.

### Request
```
GET /probes
```

#### Headers (optional)
```
Authorization: Bearer <your-api-key>
```

### Response
```json
{
  "probes": [
    {
      "client_mac": "A4:83:E7:2F:3C:4D",
      "ssid": "HomeNetwork_5G",
      "signal_strength": -52,
      "timestamp": "2026-01-14T15:20:15Z",
      "frequency": 5180,
      "sequence_number": 1234
    }
  ]
}
```

### Response Fields

| Field | Type | Description |
|-------|------|-------------|
| `client_mac` | string | MAC address of the client device sending the probe |
| `ssid` | string | Target network name (empty string for broadcast probes) |
| `signal_strength` | number | Signal strength in dBm (typically -30 to -90) |
| `timestamp` | string | ISO 8601 timestamp when probe was detected |
| `frequency` | number | Frequency in MHz where probe was detected |
| `sequence_number` | number | 802.11 sequence number of the probe frame |

### Probe Request Types

#### Directed Probe
- **SSID**: Contains specific network name
- **Purpose**: Client is searching for a known network
- **Example**: `"ssid": "MyHomeNetwork"`

#### Broadcast Probe
- **SSID**: Empty string
- **Purpose**: Client is discovering all available networks
- **Example**: `"ssid": ""`

### Understanding Probes

**What is a Probe Request?**
- A WiFi management frame sent by client devices
- Used to actively scan for networks
- Reveals which networks a device has connected to before
- Can be used to track device movement and behavior

**Privacy Implications:**
- Directed probes expose network names stored on the device
- Broadcast probes reveal device presence
- MAC addresses can identify specific devices
- Modern devices use MAC randomization to improve privacy

### Use Cases

1. **Network Planning**: See which networks clients are searching for
2. **Coverage Analysis**: Identify areas where clients struggle to find networks
3. **Security Auditing**: Detect rogue or suspicious clients
4. **Client Troubleshooting**: Understand connection issues
5. **Presence Detection**: Monitor device activity in an area

### Statistics Provided

The dashboard calculates:
- **Total Probes**: Number of probe requests detected
- **Unique Clients**: Number of distinct MAC addresses
- **Broadcast Probes**: Probes without specific SSID
- **Average Signal**: Mean signal strength across all probes
- **Client Activity**: Probes per client and SSIDs searched
- **SSID Distribution**: Most searched network names

### Example Implementation

See `public/probes_example.json` for a complete example with 20 probe requests.

### Signal Strength Guide

- **-30 to -50 dBm**: Client is very close
- **-50 to -60 dBm**: Client is nearby
- **-60 to -70 dBm**: Client is at medium distance
- **-70 to -80 dBm**: Client is far away
- **-80 to -90 dBm**: Client is at maximum range

### Sequence Numbers

- Part of the 802.11 frame header
- Increments with each frame sent by a device
- Can be used to detect frame retransmissions
- Helps identify duplicate packets

### Testing

1. Ensure your device captures WiFi probe requests
2. Format data according to the example JSON
3. The dashboard will automatically fetch from `{your-api-url}/probes`
4. Use the "Test Connection" button in Settings to verify

### Performance Considerations

- Probe requests are frequent (can be hundreds per minute)
- Consider implementing pagination or time-based filtering
- Return most recent probes first
- Limit response to last N minutes of data

### Privacy & Legal Notes

⚠️ **Important**: Monitoring WiFi probe requests may be subject to local privacy laws.

- Obtain proper authorization before deploying
- Consider data retention policies
- Anonymize MAC addresses if required
- Comply with GDPR, CCPA, or other regulations
- Use for legitimate purposes only

### Example Queries

**All probes from last 5 minutes:**
```
GET /probes?since=5m
```

**Probes from specific client:**
```
GET /probes?client_mac=A4:83:E7:2F:3C:4D
```

**Probes for specific SSID:**
```
GET /probes?ssid=HomeNetwork_5G
```

*Note: Query parameter support depends on your device implementation*

### Integration Example

```javascript
// Fetch probes from device
const response = await fetch('http://device-ip/api/probes', {
  headers: {
    'Authorization': 'Bearer your-api-key'
  }
});

const data = await response.json();
console.log(`Detected ${data.probes.length} probe requests`);
```

### Troubleshooting

**No probes detected?**
- Ensure monitor mode is enabled on WiFi adapter
- Check that device is on the correct channel(s)
- Verify clients are actively scanning
- Some modern devices use MAC randomization

**Too many probes?**
- Implement time-based filtering
- Consider sampling instead of capturing all
- Use pagination in API response

**Missing SSID information?**
- Some probes are broadcast (empty SSID by design)
- Hidden networks won't appear in probes
- Check probe type (directed vs broadcast)

---

See also: `API_DOCUMENTATION.md` for the `/ap` endpoint documentation.
