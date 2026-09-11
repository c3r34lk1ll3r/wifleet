# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Install dependencies
npm install --legacy-peer-deps

# Development (frontend only on :3000, backend on :3001)
npm run dev          # frontend only
npm run server       # backend only
npm run dev:all      # both concurrently

# Backend with auto-reload
npm run server:watch

# Production build + serve
./start.sh           # builds frontend, then starts backend serving static files from /dist
npm run build        # frontend build only
npm run build:server # backend build only

# Preview production build
npm run preview
```

The frontend runs on port **3000** (Vite dev) or **3001** (production via Express). The backend always runs on **3001**.

Run `npm test` to execute the backend test suite (`server/*.test.ts`, via `tsx --test`). The frontend has no test suite yet.

## Dev Credentials

- URL: `http://localhost:3001`
- Email: `admin@admin.com`
- Password: `admin123`

## Architecture

This is a **WiFi penetration testing dashboard** with two distinct runtime environments:

### Backend (`server/`)
- **Express.js + TypeScript** server run with `tsx` (no compilation step in dev)
- **`server/index.ts`**: Auth middleware, REST API routes (`/api/auth/*`, `/api/profile`, `/api/settings`), static file serving for production SPA
- **`server/database.ts`**: better-sqlite3 with WAL mode. Tables: `users`, `user_profiles`, `sessions`. All queries use prepared statements. Passwords hashed with bcrypt (12 rounds). Sessions are UUID tokens with expiry.
- The DB file `server/wifi_analyzer.db` is created automatically on first run.

### Frontend (`src/`)
Built on **Refine** framework (data-intensive admin panel framework) with **Ant Design** components.

**Data flow architecture**: The frontend does NOT store WiFi data itself. It acts as a UI that proxies commands to an external WiFi capture hardware device via its REST API. The device API URL is stored per-user in the backend DB and cached in `src/services/database.ts` (module-level cache).

Key layers:
- **`src/services/authProvider.ts`**: Refine `AuthProvider` implementation — bridges Refine's auth lifecycle (login/logout/check/identity) to `authApi.ts`
- **`src/services/authApi.ts`**: All calls to `localhost:3001/api/auth/*` and `/api/profile`. Stores session token in `localStorage` as `wifi_analyzer_token`. Always read it via `getToken()` — direct `localStorage.getItem('auth_token')` calls will silently return `null`.
- **`src/services/database.ts`**: Client-side settings/profile cache. `getSettings(userId)` is sync (cache-only); `getSettingsAsync(userId)` fetches from backend. All API service functions accept `userId` and call this to resolve the device's API URL.
- **`src/services/apiService.ts`**: Calls to the **external WiFi device** (not localhost) — fetches APs, probes, clients, handshakes, device info; sends scan/channel/hopping commands.
- **`src/services/attackApi.ts`**: Calls offensive-tool endpoints on the external device (deauth, beacon flood, WPS attacks, rogue AP management, etc.).

**WebSocket** (`src/contexts/WebSocketContext.tsx`): Connects to `{device_api_url}/ws/notifications` (not to localhost). Dispatches `CustomEvent('ws-notification')` on `window` for active pages to refresh, and shows Ant Design notifications. Reconnects automatically every 3s on disconnect. `StatusBar` component (`src/components/StatusBar.tsx`) polls device info and active attacks every 5 seconds.

**Routing**: Refine wraps React Router v7. All routes under `/` require authentication (`Authenticated` guard redirects to `/login`). Routes: `/` (dashboard), `/access-points`, `/access-points/:bssid`, `/clients`, `/clients/:clientMac`, `/probes`, `/handshakes`, `/offensive-tools`, `/rogue-ap`, `/settings`.

**Development mode (no hardware)**: Pages fall back to loading example JSON from `public/` (e.g., `ap_example.json`) when no device API URL is configured.

### TypeScript config
- Frontend (`tsconfig.json`): strict mode, `noEmit: true` (Vite handles bundling), `moduleResolution: bundler`
- Backend (`server/tsconfig.json`): separate config, emits to `dist/server/`
- `noUnusedLocals` and `noUnusedParameters` are both enabled — unused variables cause build errors.
