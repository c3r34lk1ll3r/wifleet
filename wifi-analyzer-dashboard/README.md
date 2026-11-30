# WiFleet Dashboard

The web dashboard for [WiFleet](../README.md) — a modern penetration-testing and monitoring UI built with the Refine framework for WiFi security assessment and network auditing.

## ⚠️ Legal and Ethical Use Disclaimer

**IMPORTANT**: This tool is designed for **authorized security testing only**.

- ✅ Use only on networks you own or have explicit written authorization to test
- ✅ Comply with all local, state, and federal laws and regulations
- ✅ Follow professional ethical standards (PTES, OWASP, etc.)
- ✅ Document all testing activities and obtain proper authorization

**Unauthorized access to WiFi networks is illegal in most jurisdictions and may result in criminal prosecution.**

By using this software, you agree to use it only for lawful purposes and in accordance with all applicable laws and regulations.

## Features

- ✅ **User Authentication**: Secure login and signup with hashed passwords (bcrypt) stored in SQLite backend
- ✅ **Backend API Server**: Express.js server with SQLite database for secure credential storage
- ✅ **SQL Injection Protection**: Prepared statements and input sanitization
- ✅ **Session Management**: Secure token-based authentication with automatic expiry
- ✅ **Access Points Detection**: Comprehensive WiFi network reconnaissance with signal analysis
- ✅ **Probe Requests Monitoring**: Track client device activity and network search patterns
- ✅ **Handshake Captures**: Monitor and analyze WPA/WPA2 4-way handshake captures
- ✅ **Device Control**: Monitor and control WiFi interfaces, channels, and scanning
- ✅ **Frequency Analysis**: Visual histogram showing access point distribution across channels
- ✅ **Client Activity Analysis**: Aggregate statistics per client with SSID search patterns
- ✅ **Capture Management**: Download and manage PCAP files for offline analysis
- ✅ **MIC Validation**: Verify Message Integrity Check for handshake quality
- ✅ **Multiple Visualizations**: Bar charts, pie charts, and statistical dashboards
- ✅ **Device Settings**: Configure API endpoints for WiFi capture devices
- ✅ **API Connection Testing**: Verify connectivity to your capture hardware
- ✅ **Modern UI**: Professional pentesting interface with Ant Design components
- ✅ **Development Mode**: Use example data for testing without hardware

## Tech Stack

### Frontend
- **Framework**: [Refine](https://refine.dev/) - React-based framework for data-intensive applications
- **UI Library**: [Ant Design](https://ant.design/) - Enterprise-grade UI components
- **Charts**: [Recharts](https://recharts.org/) - Composable charting library
- **Build Tool**: [Vite](https://vitejs.dev/) - Fast build tool and dev server
- **Routing**: React Router v7
- **Language**: TypeScript

### Backend
- **Server**: Express.js - Fast, minimalist web framework
- **Database**: SQLite (better-sqlite3) - Embedded SQL database
- **Authentication**: bcrypt.js with 12 salt rounds for password hashing
- **Sessions**: UUID-based tokens with configurable expiry
- **Security**: Prepared statements, input sanitization, SQL injection protection

## Getting Started

### Prerequisites

- Node.js (v18 or higher)
- npm or yarn

### Installation

1. Navigate to the project directory:
```bash
cd wifi-analyzer-dashboard
```

2. Install dependencies:
```bash
npm install --legacy-peer-deps
```

3. Start both backend and frontend servers:
```bash
./start.sh
# Or manually:
npm run dev:all
```

4. Open your browser and visit: `http://localhost:5173`

The backend API runs on `http://localhost:3001`.

## Available Scripts

- `npm run dev` - Start frontend development server only
- `npm run dev:all` - Start both backend and frontend servers
- `npm run server` - Start backend server only
- `npm run server:watch` - Start backend with auto-reload
- `npm run build` - Build frontend for production
- `npm run build:server` - Build backend for production
- `npm run preview` - Preview production build locally

## Project Structure

```
wifi-analyzer-dashboard/
├── server/                     # Backend Express.js server
│   ├── index.ts               # Server entry point
│   ├── database.ts            # SQLite database with prepared statements
│   ├── tsconfig.json          # TypeScript config for server
│   └── wifi_analyzer.db       # SQLite database file (auto-created)
├── src/
│   ├── pages/
│   │   ├── login/             # Login page with authentication
│   │   ├── signup/            # User registration
│   │   ├── access-points/     # Access points reconnaissance
│   │   ├── probes/            # Probe requests monitoring
│   │   ├── handshakes/        # WPA/WPA2 handshake captures
│   │   ├── settings/          # Device API & control configuration
│   │   └── dashboard/         # Main pentesting dashboard
│   ├── services/
│   │   ├── authProvider.ts    # Refine authentication provider
│   │   ├── authApi.ts         # Backend API calls for auth
│   │   ├── apiService.ts      # API calls to capture device
│   │   └── database.ts        # Settings cache and API wrapper
│   ├── types/
│   │   ├── accessPoint.ts     # TypeScript interfaces for APs
│   │   ├── probe.ts           # TypeScript interfaces for probes
│   │   ├── handshake.ts       # TypeScript interfaces for captures
│   │   └── device.ts          # TypeScript interfaces for device control
│   ├── App.tsx                # Main app component
│   └── main.tsx               # App entry point
├── public/
│   ├── ap_example.json        # Example API response for APs
│   ├── probes_example.json    # Example API response for probes
│   ├── handshakes_example.json # Example API response for handshakes
│   └── info_example.json      # Example API response for device info
├── index.html
├── vite.config.ts
├── API_DOCUMENTATION.md
├── DEVICE_INFO_API_DOCUMENTATION.md
└── package.json
```

## Usage

### First Time Setup

1. **Sign Up**: Create a new account with your email and password
2. **Login**: Use your credentials to access the dashboard
3. **Configure Device**: Go to Settings and enter your WiFi capture device API URL
4. **Test Connection**: Use the "Test Connection" button to verify the device is accessible
5. **Start Testing**: Begin with reconnaissance using Access Points page

### Device API Configuration

The device settings page allows you to configure:
- **Device API URL**: The endpoint of your WiFi capture device (e.g., `http://192.168.1.100:8080/api`)
- **API Key** (Optional): Authentication key if your device requires it

### Penetration Testing Workflow

#### 1. Network Reconnaissance (Access Points Page)
Discover and analyze WiFi networks:
- View all detected access points in sortable table
- Analyze signal strength, encryption types, channels
- View frequency distribution histogram
- Identify target networks for testing

#### 2. Client Monitoring (Probe Requests Page)
Track client device activity:
- Monitor probe requests from client devices
- Identify hidden SSIDs through client searches
- Analyze client-to-network relationships
- View statistics: Total probes, unique clients, broadcast probes, average signal
- Client activity aggregation per device
- SSID distribution visualizations (bar and pie charts)

#### 3. Handshake Capture (Handshakes Page)
Capture and analyze WPA/WPA2 authentication:
- Monitor captured 4-way handshakes
- View capture status (Full/Partial)
- Check MIC (Message Integrity Check) validation
- Download PCAP files for offline analysis
- Track statistics: Total captures, full handshakes, valid MIC, networks, clients
- Filter by capture type, encryption, MIC status
- Encryption type distribution chart

### API Integration

Your WiFi capture device must expose these endpoints:

#### `/ap` - Access Points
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

#### `/probes` - Probe Requests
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

#### `/handshakes` - Handshake Captures
```json
{
  "handshakes": [
    {
      "id": "hs_001",
      "client_mac": "AA:BB:CC:DD:EE:FF",
      "ap_mac": "11:22:33:44:55:66",
      "ssid": "TargetNetwork",
      "timestamp": "2024-01-15T14:30:45Z",
      "capture_type": "full",
      "message_pair": "M1M2M3M4",
      "signal_strength": -45,
      "channel": 6,
      "encryption": "WPA2-PSK",
      "mic": "valid",
      "file_path": "/captures/handshake_001.pcap"
    }
  ]
}
```

See example files: `ap_example.json`, `probes_example.json`, `handshakes_example.json` in `public/` folder.

See documentation files for full API specifications:
- `API_DOCUMENTATION.md` - Access Points API
- `PROBES_API_DOCUMENTATION.md` - Probe Requests API
- `HANDSHAKES_API_DOCUMENTATION.md` - Handshakes API

### Development Mode

When running in development mode without a configured API:
- The app automatically loads example data
- Access Points: loads from `ap_example.json` (15 APs)
- Probe Requests: loads from `probes_example.json` (20 probes)
- Handshakes: loads from `handshakes_example.json` (10 captures)
- This allows you to test the UI before connecting to a real device
- Simply start the dev server and navigate to the respective pages

### Data Storage

All user data is stored securely in a SQLite database on the backend:
- User credentials (with bcrypt-hashed passwords using 12 salt rounds)
- User profiles (display name, device connection settings, preferences)
- Session tokens (UUID-based with 24-hour expiry)
- Device IP and port configurations

The database file `server/wifi_analyzer.db` is created automatically on first run.

## Security Features

- ✅ **Password Hashing**: bcrypt with 12 salt rounds for secure password storage
- ✅ **SQL Injection Protection**: All database queries use prepared statements
- ✅ **Input Sanitization**: Email validation, IP validation, null byte removal, length limits
- ✅ **Session Management**: Secure UUID tokens with automatic expiry and cleanup
- ✅ **Protected Routes**: Authentication required for dashboard access
- ✅ **Backend Storage**: Credentials stored server-side, not in browser
- ⚠️ **Important**: This tool is for authorized security testing only

## Backend API Endpoints

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/register` | Create new user account |
| POST | `/api/auth/login` | Login and get session token |
| POST | `/api/auth/logout` | Invalidate session token |
| GET | `/api/auth/check` | Verify session is valid |
| GET | `/api/auth/identity` | Get current user info |

### User Profile

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/profile` | Get user's profile and device settings |
| POST | `/api/profile` | Save user profile |

**Profile Fields:**
- `display_name` - User's display name
- `device_ip` - WiFi device IP address
- `device_port` - WiFi device port (default: 8080)
- `api_key` - Device API key for authentication
- `preferred_band` - Default scan band (all, 2.4GHz, 5GHz)
- `auto_scan_on_connect` - Auto-start scanning
- `theme` - UI theme (dark, light)

### Settings (Legacy)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/settings` | Get user's device settings (uses profile) |
| POST | `/api/settings` | Save device settings (updates profile) |

## Using Captured Handshakes

Handshakes captured with valid MIC can be used with password auditing tools:

### hashcat (Recommended)
```bash
# Convert PCAP to hashcat format
hcxpcapngtool -o hash.hc22000 handshake.pcap

# Run dictionary attack
hashcat -m 22000 hash.hc22000 wordlist.txt

# With rules
hashcat -m 22000 hash.hc22000 wordlist.txt -r rules/best64.rule
```

### aircrack-ng
```bash
aircrack-ng -w wordlist.txt handshake.pcap
```

## Best Practices

### For Authorized Testing
1. **Documentation**: Maintain detailed logs of all testing activities
2. **Scope Management**: Stay within authorized test boundaries
3. **Authorization**: Keep written authorization readily accessible
4. **Reporting**: Document all findings and vulnerabilities discovered
5. **Data Handling**: Securely store and dispose of captured data

### Signal Quality Guidelines
- **-30 to -50 dBm**: Excellent signal (green)
- **-50 to -60 dBm**: Good signal (orange)
- **-60 to -70 dBm**: Fair signal (volcano)
- **< -70 dBm**: Weak signal (red)

### Handshake Quality
- **Full Captures**: All 4 messages (M1M2M3M4) - Best quality
- **Partial Captures**: Missing some messages - may still be usable
- **Valid MIC**: Message Integrity Check passed - handshake is verified
- **Pending MIC**: Validation not yet performed
- **Invalid MIC**: Corrupted or incomplete capture

## Future Enhancements

- [ ] Real-time auto-refresh for data
- [ ] Signal strength over time graphs
- [ ] Automatic PCAP file downloads
- [ ] Built-in hashcat integration
- [ ] Export data to CSV/JSON
- [ ] Alert notifications for successful captures
- [ ] Network topology visualization
- [ ] Historical data and trends
- [ ] Client tracking and movement analysis
- [ ] MAC address vendor lookup
- [ ] WPA3 support

## Contributing

See the root [`CONTRIBUTING.md`](../CONTRIBUTING.md) for setup, the CI checks to
run locally, and the authorized-use expectations.

## License

Licensed under the **GNU General Public License v3.0** — see the root
[`LICENSE`](../LICENSE). This applies to the whole WiFleet project, dashboard
included.
