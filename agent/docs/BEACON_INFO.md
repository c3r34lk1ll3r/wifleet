# Beacon Packet Information Stored

## Overview
The WiFi sniffer captures comprehensive information from beacon packets internally. The web dashboard API at `/ap` endpoint returns a simplified JSON response with the most essential fields for display purposes.

## Internal Data Storage (Complete)
The system internally stores 30+ fields from beacon packets for detailed analysis. This information is available in the `Station` struct in memory.

## API Response (Simplified)
The `/ap` endpoint returns only essential fields optimized for web dashboard display.

## Station/Access Point Information Captured

### Basic Identification
- **timestamp**: Current timestamp (ISO 8601 format)
- **first_seen**: When the AP was first detected
- **last_seen**: When the AP was last seen
- **ssid**: Network name (shows "<hidden>" for hidden networks)
- **bssid**: MAC address of the access point
- **src_addr**: Source MAC address
- **mut_bssid**: Mutable BSSID field

### Signal & Channel Information
- **signal_strength**: Signal strength in dBm (i8)
- **frequency**: Operating frequency in MHz (u16)
- **channel**: WiFi channel number (u8) - automatically calculated from frequency
  - Supports 2.4 GHz channels (1-14)
  - Supports 5 GHz channels (36-165)

### Security Information
- **security**: Comprehensive security details including:
  - WPA1 with AKM and cipher suites
  - WPA2/WPA3 (RSN) with AKM and cipher suites
- **wps**: Boolean indicating WPS support
- **wps_device_name**: WPS device name (if available)
- **wps_manufacturer**: WPS manufacturer name (if available)
- **wps_model**: WPS device model (if available)
- **wps_model_number**: WPS model number (if available)
- **wps_serial_number**: WPS serial number (if available)

### Capabilities & Features
- **capabilities**: Array of capability strings including:
  - "Beacon" - Frame type
  - "WPA" - WPA1 support
  - "RSN" - WPA2/WPA3 support
  - "WPS" - WiFi Protected Setup
  - "HT" - High Throughput (802.11n)
  - "VHT" - Very High Throughput (802.11ac)
  - "Extended-Caps" - Extended capabilities present

### Performance Information
- **supported_rates**: Array of supported data rates in Mbps (f32)
- **extended_supported_rates**: Array of extended supported rates in Mbps (f32)
- **max_data_rate**: Maximum data rate supported (f32, optional)
- **ht_supported**: Boolean for 802.11n support
- **vht_supported**: Boolean for 802.11ac support

### Additional Information
- **beacon_interval**: Time between beacon frames (u16)
- **ds_parameter**: DS Parameter Set (channel info from beacon) (optional)
- **country_info**: Country information object (optional):
  - **country_code**: Two-letter country code
  - **environment**: Indoor/Outdoor/Both
- **vendor**: Vendor OUI extracted from vendor-specific info (optional)

### Statistics
- **packets**: Number of beacon packets received from this AP (u16)
- **data**: Number of data packets (u16)
- **clients**: Array of associated clients

## API Endpoint

### GET /ap
Returns simplified JSON array of all discovered access points with essential information for the web dashboard.

**Returned Fields:**
- **ssid**: Network name
- **bssid**: MAC address of the access point
- **frequency**: Operating frequency in MHz
- **channel**: WiFi channel number (1-14 for 2.4GHz, 36-165 for 5GHz)
- **signal_strength**: Signal strength in dBm
- **security**: Security protocol details (WPA1/WPA2/WPA3)
- **bandwidth**: Channel bandwidth (20 MHz, 40 MHz, or 80 MHz) - derived from HT/VHT support
- **last_seen**: ISO 8601 timestamp of last beacon received

**Bandwidth Detection:**
- **80 MHz**: VHT (802.11ac) support detected
- **40 MHz**: HT (802.11n) support detected  
- **20 MHz**: Legacy 802.11a/b/g

**Example Response:**
```json
{
  "access_points": [
    {
      "ssid": "MyNetwork",
      "bssid": "AA:BB:CC:DD:EE:FF",
      "frequency": 2437,
      "channel": 6,
      "signal_strength": -45,
      "security": "WPA2/3 [AKM Suite(s)] / [Cipher Suite(s)]",
      "bandwidth": "40 MHz",
      "last_seen": "2026-01-16T08:49:33.190Z"
    },
    {
      "ssid": "Office5G",
      "bssid": "11:22:33:44:55:66",
      "frequency": 5180,
      "channel": 36,
      "signal_strength": -52,
      "security": "WPA2/3 [PSK] / [CCMP]",
      "bandwidth": "80 MHz",
      "last_seen": "2026-01-16T08:49:30.123Z"
    }
  ]
}
```

## Implementation Details

### Frequency to Channel Mapping
- 2.4 GHz: 2412 MHz (ch 1) through 2484 MHz (ch 14)
- 5 GHz: 5180 MHz (ch 36) through 5825 MHz (ch 165)

### Data Structures
All beacon information is stored in memory using a `HashMap` keyed by "SSID:MAC" combination, ensuring each unique AP is tracked separately.

## Usage
The captured beacon information is automatically exposed through the existing web API and can be consumed by any web dashboard or monitoring tool that connects to the HTTP server on port 8080.

## Probe Requests API

### GET /probes
Returns a list of probe requests from WiFi clients with duplicate counting.

**Returned Fields:**
- **client_mac**: MAC address of the client device
- **ssid**: Network name being probed (empty string for broadcast probes)
- **signal_strength**: Signal strength in dBm
- **timestamp**: ISO 8601 timestamp of last probe seen
- **frequency**: Operating frequency in MHz
- **sequence_number**: 802.11 sequence number from last packet

**Internal Storage (Full Data):**
The system stores comprehensive probe request information internally:
- first_seen: When the probe was first detected
- last_seen: When the probe was last seen
- packet_count: Number of duplicate probe requests received
- supported_rates: Data rates supported by client
- extended_supported_rates: Extended rates
- ht_capabilities: 802.11n support (boolean)
- vht_capabilities: 802.11ac support (boolean)
- vendor_specific: OUI from vendor-specific IEs

**Duplicate Handling:**
Probe requests are deduplicated using a combination of client_mac and ssid. When duplicate probes are received:
- packet_count is incremented
- signal_strength is updated
- last_seen timestamp is updated
- sequence_number is updated
- frequency is updated

**Example Response:**
```json
{
  "probes": [
    {
      "client_mac": "A4:83:E7:2F:3C:4D",
      "ssid": "HomeNetwork_5G",
      "signal_strength": -52,
      "timestamp": "2026-01-16T13:41:20.770Z",
      "frequency": 5180,
      "sequence_number": 1234
    },
    {
      "client_mac": "B8:27:EB:5A:1F:2C",
      "ssid": "OfficeWiFi",
      "signal_strength": -48,
      "timestamp": "2026-01-16T13:41:18.123Z",
      "frequency": 2437,
      "sequence_number": 5678
    },
    {
      "client_mac": "C0:4A:00:8B:9E:3F",
      "ssid": "",
      "signal_strength": -65,
      "timestamp": "2026-01-16T13:41:15.456Z",
      "frequency": 2412,
      "sequence_number": 9012
    }
  ]
}
```

**Notes:**
- Empty ssid field indicates a broadcast probe request (client scanning for any network)
- Probes are sorted by timestamp (most recent first)
- Each unique client-SSID combination is tracked separately
- A client probing for 3 different SSIDs will have 3 separate entries
