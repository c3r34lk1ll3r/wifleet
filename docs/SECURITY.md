# Security Model

This document describes how the agent is secured and how to operate it safely.
It reflects the authentication added to the agent; read it before exposing an
agent to any network.

## Threat model

The agent exposes a powerful HTTP/WebSocket API: it can capture wireless
traffic, read captured handshakes/credentials, and launch active attacks
(deauth, evil-twin/MANA, WPS). Anyone who can reach the API and authenticate
can do all of this. Treat the API key like a root password.

## Authentication

Authentication is **bind-aware** — it depends on the address the agent listens
on (`AGENT_BIND`, default `127.0.0.1:8080`):

| Bind address | Reachable from | API key |
|---|---|---|
| Loopback (`127.0.0.1`, `::1`) — default | Local processes only | **Not required** |
| Any other address (e.g. `0.0.0.0`) | The network | **Required** |

When a key is required, every request must present it as
`Authorization: Bearer <key>`. Comparison is constant-time. Requests without a
valid key get `401 Unauthorized`.

### Where the key comes from (never in source/VCS)

Resolved in order:

1. `AGENT_API_KEY` environment variable, else
2. a key file — `AGENT_API_KEY_FILE` (default `data/api_key`), else
3. a freshly generated 256-bit key (CSPRNG-backed), written to the key file
   with `0600` permissions and **printed once** to the console on startup.

`data/api_key` is git-ignored and must never be committed.

### Sharing the key with the dashboard

1. Start the agent with a network bind (e.g. `AGENT_BIND=0.0.0.0:8080`). Copy
   the key it prints once on startup (or the value you set in `AGENT_API_KEY`).
2. In the dashboard, register the device with its URL and paste the key into
   the **API key** field. The dashboard stores it server-side (never exposed to
   the browser — the API returns only `has_api_key`).
3. The dashboard backend attaches `Authorization: Bearer <key>` to every
   proxied request automatically.

### WebSocket authentication

Browsers can't set an `Authorization` header on a WebSocket handshake, and the
key must stay server-side. So:

1. The browser asks the dashboard backend for a ticket
   (`GET /api/proxy/ws-ticket?device_id=…`).
2. The backend (which holds the key) calls the agent's Bearer-protected
   `GET /api/auth/ws-ticket` and returns a **short-lived (60 s), single-use**
   ticket.
3. The browser connects to `…/api/ws/notifications?ticket=<ticket>`.

The long-lived key never reaches the browser; only a disposable ticket does.

## Operational guidance

- **Keep the default loopback bind** unless you specifically need remote access.
- When exposing to a network, put the agent on a trusted/management network or
  behind a VPN; do not expose it to the public internet.
- Rotate the key by deleting `data/api_key` (a new one is generated on restart)
  or by setting a new `AGENT_API_KEY`; update the dashboard afterwards.
- The agent still requires root for raw-socket capture — run it with the least
  privilege your platform allows and only on hardware you control.

## Reporting

If you find a vulnerability, please open a private report rather than a public
issue. This is dual-use software intended only for authorized testing and
education (see the README's Legal & Ethics section).
