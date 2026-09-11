# hostapd_cli: Complete Technical Guide with Socket Communication

## Table of Contents
1. [Socket Connection Overview](#socket-connection-overview)
2. [Code Implementation Details](#code-implementation-details)
3. [All Supported Commands](#all-supported-commands)
4. [Real-Time Event Monitoring](#real-time-event-monitoring)
5. [Complete Command Reference](#complete-command-reference)

---

## Socket Connection Overview

### Socket Type and Location

```
Socket Type:    Unix Domain Socket (AF_UNIX)
Protocol:       SOCK_DGRAM (Datagram - connectionless)
Server Path:    /var/run/hostapd/<interface> (e.g., /var/run/hostapd/wlan0)
Client Path:    /tmp/wpa_ctrl_<pid>-<counter> (e.g., /tmp/wpa_ctrl_12345-1)
Message Format: Text-based (ASCII strings, null-terminated)
Timeout:        10 seconds for command response
```

### Network Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Client Process (hostapd_cli)                                   │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  wpa_ctrl_open2("/var/run/hostapd/wlan0", "/tmp")       │   │
│  │  - Creates: struct wpa_ctrl                              │   │
│  │  - Creates local socket: /tmp/wpa_ctrl_<pid>-<count>   │   │
│  │  - Binds to local socket                                 │   │
│  │  - Connects to server socket (/var/run/hostapd/wlan0)  │   │
│  └──────────────────────────────────────────────────────────┘   │
│                           ↓                                       │
│                    Unix Domain Socket                             │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  send(ctrl->s, "PING", 4, 0)         [command sent]      │   │
│  │  select(ctrl->s, &rfds, NULL, &tv)  [wait for response]  │   │
│  │  recv(ctrl->s, reply, len, 0)        [get response]      │   │
│  └──────────────────────────────────────────────────────────┘   │
│                           ↓                                       │
│  Server Process (hostapd)                                        │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  Listens on: /var/run/hostapd/wlan0                     │   │
│  │  - Receives command from client socket                   │   │
│  │  - Processes command                                     │   │
│  │  - Sends response back to client socket                  │   │
│  │  - Emits events to all attached clients (if ATTACH sent) │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Code Implementation Details

### 1. Creating the Control Connection

**Source File**: `src/common/wpa_ctrl.c`, lines 88-228

#### Simple Connection (wpa_ctrl_open):

```c
struct wpa_ctrl * wpa_ctrl_open(const char *ctrl_path)
{
    return wpa_ctrl_open2(ctrl_path, NULL);
}
```

**Parameters:**
- `ctrl_path`: Path to server socket (e.g., "/var/run/hostapd/wlan0")

**Return Value:** `struct wpa_ctrl *` - opaque handle to connection, NULL on failure

---

#### Full Connection (wpa_ctrl_open2):

```c
struct wpa_ctrl * wpa_ctrl_open2(const char *ctrl_path,
                                  const char *cli_path)
{
    struct wpa_ctrl *ctrl;
    static int counter = 0;
    int ret;
    size_t res;
    int tries = 0;
    int flags;

    if (ctrl_path == NULL)
        return NULL;

    // 1. Allocate control structure
    ctrl = os_zalloc(sizeof(*ctrl));
    if (ctrl == NULL)
        return NULL;

    // 2. Create Unix domain datagram socket
    ctrl->s = socket(PF_UNIX, SOCK_DGRAM, 0);  // Key line!
    if (ctrl->s < 0) {
        os_free(ctrl);
        return NULL;
    }

    // 3. Set up local socket address
    ctrl->local.sun_family = AF_UNIX;
    counter++;

try_again:
    // 4. Generate unique local socket path
    if (cli_path && cli_path[0] == '/') {
        ret = os_snprintf(ctrl->local.sun_path,
                          sizeof(ctrl->local.sun_path),
                          "%s/wpa_ctrl_%d-%d",
                          cli_path, (int) getpid(), counter);
    } else {
        ret = os_snprintf(ctrl->local.sun_path,
                          sizeof(ctrl->local.sun_path),
                          "/tmp/wpa_ctrl_%d-%d",
                          (int) getpid(), counter);
    }

    tries++;

    // 5. Bind to local socket
    if (bind(ctrl->s, (struct sockaddr *) &ctrl->local,
             sizeof(ctrl->local)) < 0) {
        if (errno == EADDRINUSE && tries < 2) {
            // Clean up stale socket file and retry
            unlink(ctrl->local.sun_path);
            goto try_again;
        }
        close(ctrl->s);
        os_free(ctrl);
        return NULL;
    }

    // 6. Set up destination (server) socket address
    ctrl->dest.sun_family = AF_UNIX;
    res = os_strlcpy(ctrl->dest.sun_path, ctrl_path,
                     sizeof(ctrl->dest.sun_path));
    if (res >= sizeof(ctrl->dest.sun_path)) {
        close(ctrl->s);
        os_free(ctrl);
        return NULL;
    }

    // 7. Connect to server socket
    if (connect(ctrl->s, (struct sockaddr *) &ctrl->dest,
                sizeof(ctrl->dest)) < 0) {
        close(ctrl->s);
        unlink(ctrl->local.sun_path);
        os_free(ctrl);
        return NULL;
    }

    // 8. Success: return the handle
    return ctrl;
}
```

**Key Operations:**
1. Create `SOCK_DGRAM` Unix domain socket
2. Bind to unique local path `/tmp/wpa_ctrl_<pid>-<counter>`
3. Connect to server socket at `/var/run/hostapd/wlan0`
4. Return opaque handle for use in send/receive operations

---

### 2. Sending Commands

**Source File**: `src/common/wpa_ctrl.c`, lines 481-590

```c
int wpa_ctrl_request(struct wpa_ctrl *ctrl, const char *cmd, size_t cmd_len,
                     char *reply, size_t *reply_len,
                     void (*msg_cb)(char *msg, size_t len))
{
    struct timeval tv;
    struct os_reltime started_at, ending_at;
    int res;
    fd_set rfds;
    const char *_cmd;
    char *cmd_buf = NULL;
    size_t _cmd_len;

    errno = 0;
    started_at.sec = 0;
    started_at.usec = 0;

retry_send:
    // SEND: Use datagram socket send()
    if (send(ctrl->s, _cmd, _cmd_len, 0) < 0) {
        if (errno == EAGAIN || errno == EBUSY || errno == EWOULDBLOCK) {
            // Retry for up to 5 seconds if socket is busy
            if (started_at.sec == 0)
                os_get_reltime(&started_at);
            else {
                struct os_reltime n;
                os_get_reltime(&n);
                if (os_reltime_expired(&n, &started_at, 5))
                    goto send_err;
            }
            os_sleep(1, 0);
            goto retry_send;
        }
    send_err:
        os_free(cmd_buf);
        return -1;
    }
    os_free(cmd_buf);

    os_get_reltime(&ending_at);
    ending_at.sec += 10;  // 10 second timeout

    // RECEIVE: Wait for response using select()
    for (;;) {
        struct os_reltime diff;

        os_get_reltime(&started_at);
        if (os_reltime_before(&ending_at, &started_at))
            return -2;  // Timeout
        os_reltime_sub(&ending_at, &started_at, &diff);
        tv.tv_sec = diff.sec;
        tv.tv_usec = diff.usec;

        // Poll socket with timeout
        FD_ZERO(&rfds);
        FD_SET(ctrl->s, &rfds);
        res = select(ctrl->s + 1, &rfds, NULL, NULL, &tv);
        if (res < 0 && errno == EINTR)
            continue;
        if (res < 0)
            return res;

        if (FD_ISSET(ctrl->s, &rfds)) {
            // Data available: receive it
            size_t res = recv(ctrl->s, reply, *reply_len, 0);
            if (res < 0)
                return -1;

            *reply_len = res;

            // Optional callback for real-time processing
            if (msg_cb)
                (*msg_cb)(reply, res);

            return 0;  // Success
        }
    }
}
```

**Socket Operations:**
```
send(ctrl->s, "PING", 4, 0)
  → Sends 4 bytes "PING" to connected server socket
  → Server receives on /var/run/hostapd/wlan0
  → Server processes command
  → Server sends response to client's local socket (/tmp/wpa_ctrl_...)

select(ctrl->s + 1, &rfds, NULL, NULL, &tv)
  → Waits for data with 10-second timeout
  → Unblocks when response arrives
  → Returns 0=timeout, >0=data ready, <0=error

recv(ctrl->s, reply, *reply_len, 0)
  → Reads up to *reply_len bytes from socket
  → Fills reply buffer with response
  → Updates *reply_len with actual bytes received
```

---

### 3. Receiving Events

**Source File**: `src/common/wpa_ctrl.c`, lines 609-644

#### Attaching for Events:

```c
int wpa_ctrl_attach(struct wpa_ctrl *ctrl)
{
    return wpa_ctrl_attach_helper(ctrl, 1);
}

static int wpa_ctrl_attach_helper(struct wpa_ctrl *ctrl, int attach)
{
    char buf[10];
    int ret;
    size_t len = 10;

    // Send "ATTACH" command to register for events
    ret = wpa_ctrl_request(ctrl, attach ? "ATTACH" : "DETACH", 6,
                           buf, &len, NULL);
    if (ret < 0)
        return ret;
    if (len == 3 && os_memcmp(buf, "OK\n", 3) == 0)
        return 0;
    return -1;
}
```

#### Receiving Events:

```c
int wpa_ctrl_recv(struct wpa_ctrl *ctrl, char *reply, size_t *reply_len)
{
    int res;

    // Simple blocking receive on the socket
    res = recv(ctrl->s, reply, *reply_len, 0);
    if (res < 0)
        return res;
    *reply_len = res;
    return 0;
}

// Check if data is pending (non-blocking)
int wpa_ctrl_pending(struct wpa_ctrl *ctrl)
{
    struct timeval tv;
    fd_set rfds;
    tv.tv_sec = 0;      // 0 timeout = non-blocking
    tv.tv_usec = 0;
    FD_ZERO(&rfds);
    FD_SET(ctrl->s, &rfds);
    select(ctrl->s + 1, &rfds, NULL, NULL, &tv);
    return FD_ISSET(ctrl->s, &rfds);
}
```

---

### 4. Closing Connection

```c
void wpa_ctrl_close(struct wpa_ctrl *ctrl)
{
    if (ctrl == NULL)
        return;
    unlink(ctrl->local.sun_path);  // Delete local socket file
    if (ctrl->s >= 0)
        close(ctrl->s);             // Close socket descriptor
    os_free(ctrl);                  // Free memory
}
```

---

## All Supported Commands

### Complete Command Table

| # | Command | Syntax | Socket Message | Expected Response | Purpose |
|---|---------|--------|-----------------|-------------------|---------|
| 1 | **ping** | `ping` | `"PING"` | `"PONG\n"` | Test daemon connectivity | TODO
| 2 | **status** | `status` | `"STATUS"` | Multi-line status info (SSID, channel, uptime, etc.) | Show AP status | TODO
| 3 | **mib** | `mib` | `"MIB"` | Multi-line MIB variables (dot1x, dot11, radius) | Get MIB data | NO
| 4 | **relog** | `relog` | `"RELOG"` | `"OK\n"` or `"FAIL\n"` | Reload/truncate debug log | NO
| 5 | **close_log** | `close_log` | `"CLOSE_LOG"` | `"OK\n"` | Disable debug log output | NO
| 6 | **sta** | `sta <addr>` | `"STA 00:11:22:33:44:55"` | Multi-line STA MIB variables | Get STA info by MAC | NO
| 7 | **sta-first** | `all_sta` | `"STA-FIRST"` | Station info block (MAC + variables) | Get first station | NO
| 8 | **sta-next** | (iteration) | `"STA-NEXT 00:11:22:33:44:55"` | Next station info or empty | Iterate stations | NO
| 9 | **all_sta** | `all_sta` | `"ALL_STA"` | All stations with MIB variables | Get all stations | TODO
| 10 | **list_sta** | `list_sta` | `"LIST_STA"` | One MAC per line | List all MAC addresses | NO
| 11 | **new_sta** | `new_sta <addr>` | `"NEW_STA 00:11:22:33:44:55"` | `"OK\n"` or `"FAIL\n"` | Add test station | NO
| 12 | **deauthenticate** | `deauthenticate <addr>` | `"DEAUTHENTICATE 00:11:22:33:44:55"` | `"OK\n"` or `"FAIL\n"` | Force STA deauth | TODO
| 13 | **disassociate** | `disassociate <addr>` | `"DISASSOCIATE 00:11:22:33:44:55"` | `"OK\n"` or `"FAIL\n"` | Force STA disassoc | TODO
| 14 | **poll_sta** | `poll_sta <addr>` | `"POLL_STA 00:11:22:33:44:55"` | `"OK\n"` or `"FAIL\n"` | Send QoS null frame | TODO
| 15 | **sa_query** | `sa_query <addr>` | `"SA_QUERY 00:11:22:33:44:55"` | `"OK\n"` or `"FAIL\n"` | Send SA Query | NO
| 16 | **get_config** | `get_config` | `"GET_CONFIG"` | Multi-line config (SSID, auth, etc.) | Show AP configuration | TODO
| 17 | **reload** | `reload` | `"RELOAD"` | `"OK\n"` or `"FAIL\n"` | Reload config file | NO
| 18 | **reload_bss** | `reload_bss` | `"RELOAD_BSS"` | `"OK\n"` or `"FAIL\n"` | Reload BSS config | NO
| 19 | **reload_config** | `reload_config` | `"RELOAD_CONFIG"` | `"OK\n"` or `"FAIL\n"` | Reload config (alias) | NO
| 20 | **enable** | `enable` | `"ENABLE"` | `"OK\n"` or `"FAIL\n"` | Enable AP on interface | TODO
| 21 | **disable** | `disable` | `"DISABLE"` | `"OK\n"` or `"FAIL\n"` | Disable AP on interface | TODO
| 22 | **stop_ap** | `stop_ap` | `"STOP_AP"` | `"OK\n"` or `"FAIL\n"` | Stop AP operation | TODO
| 23 | **update_beacon** | `update_beacon` | `"UPDATE_BEACON"` | `"OK\n"` or `"FAIL\n"` | Update beacon frame | NO
| 24 | **chan_switch** | `chan_switch <cs_count> <freq>` | `"CHAN_SWITCH <count> <freq> ..."` | `"OK\n"` or `"FAIL\n"` | Initiate channel switch | NO
| 25 | **set** | `set <name> <value>` | `"SET <name> <value>"` | `"OK\n"` or `"FAIL\n"` | Set runtime variable | NO
| 26 | **get** | `get <name>` | `"GET <name>"` | `<value>\n` | Get runtime variable | NO
| 27 | **level** | `level <level>` | `"LEVEL <0-2>"` | `"OK\n"` or `"FAIL\n"` | Set debug level | NO
| 28 | **pmksa** | `pmksa` | `"PMKSA"` | Multi-line PMKSA cache entries | Show PMKSA cache | NO
| 29 | **pmksa_flush** | `pmksa_flush` | `"PMKSA_FLUSH"` | `"OK\n"` | Flush PMKSA cache | NO
| 30 | **vendor** | `vendor <id> <subcmd> [data]` | `"VENDOR <id> <subcmd> [hex_data]"` | Driver response | Send vendor command |  NO
| 31 | **req_beacon** | `req_beacon <addr> [params]` | `"REQ_BEACON <addr> ..."` | `"OK\n"` or `"FAIL\n"` | Request beacon report | NO
| 32 | **req_link_measurement** | `req_link_measurement <addr>` | `"REQ_LINK_MEASUREMENT <addr>"` | `"OK\n"` or `"FAIL\n"` | Request link measurement | NO
| 33 | **req_lci** | `req_lci <addr>` | `"REQ_LCI <addr>"` | `"OK\n"` or `"FAIL\n"` | Request LCI | NO
| 34 | **req_range** | `req_range` | `"REQ_RANGE"` | `"OK\n"` or `"FAIL\n"` | Send FTM range request | NO
| 35 | **set_neighbor** | `set_neighbor <addr> <ssid=> <nr=> [lci=]` | `"SET_NEIGHBOR ..."` | `"OK\n"` or `"FAIL\n"` | Add AP to neighbors | NO
| 36 | **show_neighbor** | `show_neighbor` | `"SHOW_NEIGHBOR"` | Neighbor database entries | Show neighbors | NO
| 37 | **remove_neighbor** | `remove_neighbor <addr>` | `"REMOVE_NEIGHBOR <addr>"` | `"OK\n"` or `"FAIL\n"` | Remove from neighbors | NO
| 38 | **accept_acl** | `accept_acl [ADD/DEL/SHOW/CLEAR]` | `"ACCEPT_ACL ..."` | ACL info or `"OK\n"` | Manage accept ACL | TODO
| 39 | **deny_acl** | `deny_acl [ADD/DEL/SHOW/CLEAR]` | `"DENY_ACL ..."` | ACL info or `"OK\n"` | Manage deny ACL | TODO
| 40 | **wps_pin** | `wps_pin <uuid> <pin>` | `"WPS_PIN <uuid> <pin>"` | `"<id>\n"` | Add WPS PIN enrollee | TODO
| 41 | **wps_check_pin** | `wps_check_pin <pin>` | `"WPS_CHECK_PIN <pin>"` | Checksum status | Verify PIN checksum | TODO
| 42 | **wps_pbc** | `wps_pbc` | `"WPS_PBC"` | `"OK\n"` or `"FAIL\n"` | Initiate WPS PBC | TODO
| 43 | **wps_cancel** | `wps_cancel` | `"WPS_CANCEL"` | `"OK\n"` or `"FAIL\n"` | Cancel WPS operation | TODO
| 44 | **wps_get_status** | `wps_get_status` | `"WPS_GET_STATUS"` | WPS status | Get WPS status | TODO
| 45 | **dpp_qr_code** | `dpp_qr_code <uri>` | `"DPP_QR_CODE <uri>"` | `"<id>\n"` | Report DPP QR code | NO
| 46 | **dpp_bootstrap_gen** | `dpp_bootstrap_gen type=qrcode` | `"DPP_BOOTSTRAP_GEN ..."` | `"<id>\n"` | Generate DPP bootstrap | NO
| 47 | **dpp_listen** | `dpp_listen <freq>` | `"DPP_LISTEN <freq>"` | `"OK\n"` | Start DPP listen | NO
| 48 | **terminate** | `terminate` | `"TERMINATE"` | `"OK\n"` | Graceful shutdown | TODO
| 49 | **karma_status** | `karma_status` | `"KARMA_STATUS"` | karma_enabled=, karma_loud=, num_sta=, etc. | Get karma status (new) | TODO

---

## Real-Time Event Monitoring

### Complete Event Monitoring Flow

```c
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "src/common/wpa_ctrl.h"

int main(int argc, char *argv[])
{
    struct wpa_ctrl *ctrl;
    char buf[256];
    size_t len;
    int ret;

    // 1. CONNECT
    ctrl = wpa_ctrl_open("/var/run/hostapd/wlan0");
    if (!ctrl) {
        perror("wpa_ctrl_open");
        return 1;
    }
    printf("Connected to hostapd\n");

    // 2. TEST CONNECTION
    len = sizeof(buf);
    ret = wpa_ctrl_request(ctrl, "PING", 4, buf, &len, NULL);
    if (ret < 0) {
        printf("PING failed\n");
        wpa_ctrl_close(ctrl);
        return 1;
    }
    printf("PING response: %.*s", (int)len, buf);

    // 3. ATTACH FOR EVENTS
    len = sizeof(buf);
    ret = wpa_ctrl_request(ctrl, "ATTACH", 6, buf, &len, NULL);
    if (ret < 0) {
        printf("ATTACH failed\n");
        wpa_ctrl_close(ctrl);
        return 1;
    }
    printf("ATTACH response: %.*s", (int)len, buf);

    // 4. RECEIVE EVENTS (blocking loop)
    printf("\nWaiting for events (Ctrl+C to quit)...\n");
    while (1) {
        len = sizeof(buf);
        ret = wpa_ctrl_recv(ctrl, buf, &len);
        if (ret < 0) {
            perror("wpa_ctrl_recv");
            break;
        }
        printf("Event: %.*s\n", (int)len, buf);
    }

    // 5. CLEANUP
    wpa_ctrl_detach(ctrl);
    wpa_ctrl_close(ctrl);
    return 0;
}
```

### Event Examples

**Probe Request Event:**
```
RX-PROBE-REQUEST sa=aa:bb:cc:dd:ee:ff signal=-42 buf=80020000ffff...
                 ↑                          ↑                  ↑
                 Event type                 MAC address        Frame hex dump
```

**Station Connected:**
```
AP-STA-CONNECTED 00:11:22:33:44:55 ip_addr=192.168.1.100 ...
                 ↑                  ↑
                 Event type         MAC address
```

**Karma Events:**
```
KARMA-PROBE-RESP sa=aa:bb:cc:dd:ee:ff spoofed_ssid=StarbucksWiFi signal=-45
KARMA-AUTH sa=aa:bb:cc:dd:ee:ff auth_alg=0
KARMA-ASSOC sa=aa:bb:cc:dd:ee:ff ssid=FreeWiFi
KARMA-EAP-IDENTITY sa=aa:bb:cc:dd:ee:ff identity=user@example.com
KARMA-EAP-CRED sa=aa:bb:cc:dd:ee:ff method=EAP-TTLS challenge=a1:b2:c3 response=d4:e5:f6...
```

---

## Complete Command Reference

### Query Commands (Read-Only)

#### 1. PING
```
Socket message: "PING"
Response:       "PONG\n"
C code:
  wpa_ctrl_request(ctrl, "PING", 4, buf, &len, NULL);
Purpose:        Verify daemon is responding
```

#### 2. STATUS
```
Socket message: "STATUS"
Response:       Multi-line text with key=value pairs
                state=ENABLED
                ssid[0]=MyNetwork
                freq=2437
                num_sta_associated=2
                num_sta_authenticated=2
                channel=6
                ...
C code:
  wpa_ctrl_request(ctrl, "STATUS", 6, buf, &len, NULL);
Purpose:        Get current AP status
```

#### 3. GET_CONFIG
```
Socket message: "GET_CONFIG"
Response:       Multi-line configuration
                driver=nl80211
                ctrl_interface=/var/run/hostapd
                ssid=MyWiFi
                wpa=2
                wpa_key_mgmt=WPA-PSK
                ...
Purpose:        Get active configuration
```

#### 4. MIB
```
Socket message: "MIB"
Response:       MIB variables (dot1x, dot11, radius)
                dot11StationCount=2
                dot11AuthenticatedStationCount=2
                ...
Purpose:        Get MIB statistics
```

#### 5. ALL_STA
```
Socket message: "ALL_STA"
Response:
  00:11:22:33:44:55
  flags=AUTHENTICATED ASSOCIATED
  aid=1
  capability=0x0011
  listen_interval=3
  ...

  aa:bb:cc:dd:ee:ff
  flags=AUTHENTICATED ASSOCIATED
  aid=2
  ...
Purpose:        Get all connected stations with details
```

#### 6. LIST_STA
```
Socket message: "LIST_STA"
Response:
  00:11:22:33:44:55
  aa:bb:cc:dd:ee:ff
Purpose:        Get just the MAC addresses of connected stations
```

#### 7. STA <MAC>
```
Socket message: "STA 00:11:22:33:44:55"
Response:       Station MIB variables
                flags=AUTHENTICATED ASSOCIATED
                aid=1
                capability=0x0011
                listen_interval=3
                ...
Purpose:        Get info for specific station by MAC
```

#### 8. STA-FIRST (Iteration Start)
```
Socket message: "STA-FIRST"
Response:       First station info (same as STA <MAC>)
Purpose:        Get first station (for iteration)
Algorithm:
  1. wpa_ctrl_request(ctrl, "STA-FIRST", 9, buf, &len, NULL);
     → Returns first STA's MAC and info
  2. Parse MAC from response
  3. Loop: wpa_ctrl_request(ctrl, "STA-NEXT <MAC>", ...) until empty
```

#### 9. STA-NEXT <MAC> (Iteration Continue)
```
Socket message: "STA-NEXT 00:11:22:33:44:55"
Response:       Next station info, or empty if end
Purpose:        Get next station in iteration
```

---

### Control Commands (Read-Write)

#### 10. NEW_STA <MAC>
```
Socket message: "NEW_STA 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Purpose:        Add a test station (for testing)
```

#### 11. DEAUTHENTICATE <MAC>
```
Socket message: "DEAUTHENTICATE 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Effect:         Station disconnected, not in assoc list
Purpose:        Force deauthenticate a station
```

#### 12. DISASSOCIATE <MAC>
```
Socket message: "DISASSOCIATE 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Effect:         Station disassociated
Purpose:        Force disassociate a station
```

#### 13. POLL_STA <MAC>
```
Socket message: "POLL_STA 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Effect:         Sends QoS null frame to station (no-op if awake)
Purpose:        Check if station is responsive
```

#### 14. RELOAD
```
Socket message: "RELOAD"
Response:       "OK\n" or "FAIL\n"
Effect:         Reloads hostapd.conf from disk
Purpose:        Apply configuration changes without restart
```

#### 15. ENABLE
```
Socket message: "ENABLE"
Response:       "OK\n" or "FAIL\n"
Effect:         Starts AP (if previously disabled)
Purpose:        Enable AP on interface
```

#### 16. DISABLE
```
Socket message: "DISABLE"
Response:       "OK\n" or "FAIL\n"
Effect:         Stops AP, disconnects all stations
Purpose:        Disable AP on interface
```

#### 17. STOP_AP
```
Socket message: "STOP_AP"
Response:       "OK\n" or "FAIL\n"
Effect:         Stops AP operation
Purpose:        Stop AP
```

#### 18. TERMINATE
```
Socket message: "TERMINATE"
Response:       "OK\n"
Effect:         Hostapd shuts down gracefully
Purpose:        Graceful shutdown of daemon
Note:           Same as sending SIGTERM to process
```

#### 19. SET <name> <value>
```
Socket message: "SET <name> <value>"
Response:       "OK\n" or "FAIL\n"
Example:        "SET dtim_period 2"
Purpose:        Modify runtime variables
```

#### 20. GET <name>
```
Socket message: "GET <name>"
Response:       "<value>\n"
Example:        "GET dtim_period" → "2\n"
Purpose:        Read runtime variable
```

#### 21. LEVEL <debug_level>
```
Socket message: "LEVEL 2"
Response:       "OK\n" or "FAIL\n"
Levels:         0 = off, 1 = error, 2 = debug, 3 = excessive
Purpose:        Change debug verbosity
```

#### 22. CHAN_SWITCH <count> <freq> [options]
```
Socket message: "CHAN_SWITCH 5 5180 sec_channel_offset=1 center_freq1=5190"
Response:       "OK\n" or "FAIL\n"
Effect:         Initiates channel switch announcement (11h)
Options:        sec_channel_offset, center_freq1, center_freq2, bandwidth, ht/vht
Purpose:        Switch to different channel/band
```

#### 23. RELOG
```
Socket message: "RELOG"
Response:       "OK\n" or "FAIL\n"
Effect:         Closes and reopens debug log file
Purpose:        Rotate debug logs
```

#### 24. CLOSE_LOG
```
Socket message: "CLOSE_LOG"
Response:       "OK\n" or "FAIL\n"
Effect:         Closes debug log file
Purpose:        Stop writing to debug log
```

#### 25. UPDATE_BEACON
```
Socket message: "UPDATE_BEACON"
Response:       "OK\n" or "FAIL\n"
Effect:         Updates beacon frame content (e.g., after conf change)
Purpose:        Rebuild beacon frame immediately
```

#### 26. PMKSA_FLUSH
```
Socket message: "PMKSA_FLUSH"
Response:       "OK\n"
Effect:         Clears PMKSA cache
Purpose:        Clear cached PMKs (forces re-authentication)
```

#### 27. SA_QUERY <MAC>
```
Socket message: "SA_QUERY 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Effect:         Sends SA Query frame to station (802.11w)
Purpose:        Verify secured association with station
```

#### 28. REQ_BEACON <addr> [params]
```
Socket message: "REQ_BEACON 00:11:22:33:44:55 <measurement_req_hex>"
Response:       "OK\n" or "FAIL\n"
Effect:         Sends beacon measurement request (802.11k)
Purpose:        Request beacon report from station
```

#### 29. REQ_LCI <addr>
```
Socket message: "REQ_LCI 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Purpose:        Request Location Configuration Information (802.11k)
```

#### 30. REQ_LINK_MEASUREMENT <addr>
```
Socket message: "REQ_LINK_MEASUREMENT 00:11:22:33:44:55"
Response:       "OK\n" or "FAIL\n"
Purpose:        Request link measurement report (802.11k)
```

#### 31. SET_NEIGHBOR <addr> <ssid=<hex>> <nr=<hex>> [lci=<lci_hex>] [civic=<civic_hex>]
```
Socket message: "SET_NEIGHBOR aa:bb:cc:dd:ee:ff ssid=4D794E616D65 nr=..."
Response:       "OK\n" or "FAIL\n"
Effect:         Adds AP to neighbor database (for 802.11k)
Purpose:        Populate neighbor database for transitions
```

#### 32. SHOW_NEIGHBOR
```
Socket message: "SHOW_NEIGHBOR"
Response:       Neighbor database entries
                aa:bb:cc:dd:ee:ff / ssid=MyNetwork / nr=...
Purpose:        Display neighbor database
```

#### 33. REMOVE_NEIGHBOR <addr>
```
Socket message: "REMOVE_NEIGHBOR aa:bb:cc:dd:ee:ff"
Response:       "OK\n" or "FAIL\n"
Purpose:        Remove AP from neighbor database
```

---

## Event Monitoring Implementation

### Event Loop Pattern

```c
// Pseudocode for event monitoring loop
int run_event_loop(const char *ctrl_path) {
    struct wpa_ctrl *ctrl;
    char buf[256];
    size_t len;

    // Open control interface
    ctrl = wpa_ctrl_open(ctrl_path);
    if (!ctrl) {
        fprintf(stderr, "Failed to open %s\n", ctrl_path);
        return -1;
    }

    // Attach to receive events
    len = sizeof(buf);
    if (wpa_ctrl_request(ctrl, "ATTACH", 6, buf, &len, NULL) < 0) {
        fprintf(stderr, "ATTACH failed\n");
        wpa_ctrl_close(ctrl);
        return -1;
    }
    if (len < 2 || strncmp(buf, "OK", 2) != 0) {
        fprintf(stderr, "ATTACH rejected\n");
        wpa_ctrl_close(ctrl);
        return -1;
    }

    // Event loop: receive and process events
    printf("Listening for events from %s\n", ctrl_path);
    while (1) {
        len = sizeof(buf);

        // Block until event arrives
        if (wpa_ctrl_recv(ctrl, buf, &len) < 0) {
            perror("wpa_ctrl_recv");
            break;
        }

        // Parse and display event
        if (len > 0) {
            // buf contains event like "AP-STA-CONNECTED 00:11:22:33:44:55 ..."
            printf("[%ld] %.*s\n", time(NULL), (int)len, buf);

            // Optionally: parse event type
            if (strncmp(buf, "AP-STA-CONNECTED", 16) == 0) {
                printf("  → Station connected\n");
            }
            else if (strncmp(buf, "AP-STA-DISCONNECTED", 19) == 0) {
                printf("  → Station disconnected\n");
            }
            else if (strncmp(buf, "RX-PROBE-REQUEST", 16) == 0) {
                printf("  → Probe request received\n");
            }
            else if (strncmp(buf, "KARMA-", 6) == 0) {
                printf("  → Karma event: %.*s\n", (int)len, buf);
            }
        }
    }

    // Cleanup
    wpa_ctrl_detach(ctrl);
    wpa_ctrl_close(ctrl);
    return 0;
}
```

### Non-Blocking Event Check

```c
// Check for pending events without blocking
int check_events(struct wpa_ctrl *ctrl) {
    char buf[256];
    size_t len;

    if (!wpa_ctrl_pending(ctrl))
        return 0;  // No events pending

    len = sizeof(buf);
    if (wpa_ctrl_recv(ctrl, buf, &len) < 0)
        return -1;

    printf("Event: %.*s\n", (int)len, buf);
    return 1;  // Event processed
}

// Main loop with non-blocking events
int main() {
    struct wpa_ctrl *ctrl = wpa_ctrl_open("/var/run/hostapd/wlan0");
    wpa_ctrl_attach(ctrl);

    while (1) {
        // Check for events (non-blocking)
        while (check_events(ctrl) > 0);

        // Do other work here
        usleep(100000);  // Sleep 100ms
    }

    wpa_ctrl_detach(ctrl);
    wpa_ctrl_close(ctrl);
}
```

---

## Summary Table: Socket vs Application Layer

| Layer | Operation | Example | Details |
|-------|-----------|---------|---------|
| **Socket** | Create | `socket(AF_UNIX, SOCK_DGRAM, 0)` | Create datagram socket |
| **Socket** | Bind | `bind(s, &local_addr, ...)` | Bind to `/tmp/wpa_ctrl_<pid>-<count>` |
| **Socket** | Connect | `connect(s, &dest_addr, ...)` | Connect to `/var/run/hostapd/wlan0` |
| **Socket** | Send | `send(s, "PING", 4, 0)` | Send command text to server |
| **Socket** | Receive | `recv(s, buf, len, 0)` | Receive response (blocking) |
| **Socket** | Select | `select(s+1, &rfds, NULL, &tv)` | Wait with timeout for data |
| **Application** | Request | `wpa_ctrl_request(ctrl, "STATUS", ...)` | Send command + wait for response |
| **Application** | Recv | `wpa_ctrl_recv(ctrl, buf, &len)` | Receive event (blocking) |
| **Application** | Check | `wpa_ctrl_pending(ctrl)` | Check if data pending (non-blocking) |
| **Application** | Attach | `wpa_ctrl_attach(ctrl)` | Subscribe to events (sends ATTACH) |
| **Application** | Detach | `wpa_ctrl_detach(ctrl)` | Unsubscribe from events (sends DETACH) |

