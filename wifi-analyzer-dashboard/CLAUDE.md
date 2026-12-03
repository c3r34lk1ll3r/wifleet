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

Tests ([M2]):
- `npm test` runs both suites: `test:server` (`server/*.test.ts`, node:test via tsx) and `test:web` (Vitest + React Testing Library, `src/**/*.test.{ts,tsx}`, jsdom; setup in `src/test/setup.ts`).
- `npm run test:e2e` runs the Playwright smoke test (`e2e/smoke.spec.ts`): sign up, add an unreachable device, visit every route, no `[antd:` warnings, offline banner, Start disabled. It reuses running dev servers or starts its own on a throwaway DB (`WIFLEET_DB_PATH`). Browsers: `npx playwright install chromium`, or `PLAYWRIGHT_CHROMIUM_PATH=/usr/bin/chromium`.

## Dev Account

No user is seeded (deliberately — no default credentials in a tool that may be network-exposed). On a fresh DB, open `/signup` and create an account; the first login lands on a setup card that walks through adding a device.

A device's API URL must include the agent's `/api` prefix, e.g. `http://127.0.0.1:8080/api` — the proxy appends paths like `/info` directly.

## Architecture

This is a **WiFi penetration testing dashboard** with two distinct runtime environments:

### Backend (`server/`)
- **Express.js + TypeScript** server run with `tsx` (no compilation step in dev)
- **`server/index.ts`**: Auth middleware, REST API routes (`/api/auth/*`, `/api/profile`, `/api/settings`), static file serving for production SPA
- **`server/database.ts`**: better-sqlite3 with WAL mode. Tables: `users`, `user_profiles`, `sessions`. All queries use prepared statements. Passwords hashed with bcrypt (12 rounds). Sessions are UUID tokens with expiry.
- The DB file `server/wifi_analyzer.db` is created automatically on first run (`WIFLEET_DB_PATH` overrides the location).

### Frontend (`src/`)
Built on **Refine** core (auth lifecycle, router bindings, resources → `useMenu()`, kbar) with **Ant Design 6** components. The app shell is in-house: `src/components/layout/AppLayout.tsx` (sider/drawer/content, `useAppLayout()` for the header's mobile menu button), `NotFound.tsx`, and `src/providers/notificationProvider.ts`. Do **not** reintroduce `@refinedev/antd`: it pins antd 5 + `@ant-design/pro-layout`, which put a second antd version in the bundle. `@ant-design/icons` is a direct dependency (v6).

**Data flow architecture**: The frontend does NOT store WiFi data itself. All WiFi calls go to the Express backend's multi-device proxy (`/api/proxy/*`), which resolves `device_id` and forwards to the right agent (read endpoints fan out across all enabled devices when no `device_id` is given). Devices (name, API URL, optional API key) are stored per-user in the backend DB.

Key layers:
- **`src/services/authProvider.ts`**: Refine `AuthProvider` implementation — bridges Refine's auth lifecycle (login/logout/check/identity) to `authApi.ts`
- **`src/services/authApi.ts`**: All calls to `localhost:3001/api/auth/*` and `/api/profile`. Stores session token in `localStorage` as `wifi_analyzer_token`. Always read it via `getToken()` — direct `localStorage.getItem('auth_token')` calls will silently return `null`.
- **Read scope**: list routes (`/access-points`, `/clients`, `/probes`, `/handshakes`, `/rogue/alerts`, `/stats`) cover the device in `?device_id=N` (404 if it isn't one of the user's enabled devices), otherwise every enabled device (`readScope` → `scopeDevices`).
- **`src/services/fetchClient.ts`**: `API_BASE`, `authHeaders()`, and `buildProxyUrl(path, deviceId?)` — the one place `device_id` is attached to proxy URLs.
- **`src/services/deviceApi.ts`**: Device CRUD, `pingDevice()`, `testDeviceConnection()`, and WS ticket fetching.
- **Devices vs Settings** ([U4]): `/devices` (`pages/devices/index.tsx`) lists and edits devices; `/devices/:id` holds a device's live controls (`DeviceControls.tsx`); `/settings` is profile + appearance only. Add/Edit uses `DeviceFormModal` with **Test connection** (`POST /api/devices/test` → `server/deviceProbe.ts#probeAgent`, which the device ping also uses): it reports latency, agent version, hostname and monitor interfaces, or an error plus a hint (404 → URL lacks `/api`, 401 → API key, refused → agent not running / `AGENT_BIND`).
- **`src/services/apiService.ts`**: Capture data via the proxy — APs, probes, clients, handshakes, device info; scan/channel/hopping commands. Takes an optional `deviceId`.
- **`src/services/attackApi.ts`**: Offensive-tool endpoints via the proxy (deauth, beacon flood, WPS, rogue AP, etc.).
- **Device scope** (`src/contexts/DeviceScopeContext.tsx`, `src/components/DeviceScope.tsx`): one app-wide scope, "All devices" or one sensor, picked in the header (`DeviceScopeSelect`, shown with 2+ enabled devices; with one device the scope is always that device). Pages read `useDeviceScope()` — `deviceId` is `undefined` for "All" — and never keep their own device picker. Read pages pass `deviceId` to the list/stat hooks and show a Devices column (`DevicesTag`) only in "All". Pages that act on one device render `<ChooseDevice what="…" />` when `deviceId` is undefined (it sets the global scope). Offline is not empty ([U2], `src/components/DeviceHealth.tsx`): `PageContainer` renders `DeviceHealthBanner` (unreachable in-scope devices, last seen, Retry / Edit device; opt out with `health={false}`); `useScopeHealth()` gives `offline` / `allOffline` / `partial` from the header's ping + info polls (`useDevicesHealth`, no extra requests); tables set `locale={{ emptyText }}` via `offlineEmptyText(health, what)`; totals show "—" when no device answered and a warning icon when partial — never a bare 0. Write actions go through `useScopeTargets()` + `runOnDevices()`: a device scope acts on that device only; "All" acts on every device that saw the row (`_detected_by`) or, for "delete all", every enabled device — and confirmations name the devices.

**Lists** ([T1]): capture lists render `src/components/DataTable.tsx` (search + filter chips synced to the URL, remembered page size / hidden columns / density, sticky header, CSV / JSON export via `utils/exportRows.ts`). Give every column a `key` (`actions` can't be hidden), pass `filters` built from the data and an `exportRow` with flat readable fields.

**Acting on rows** ([W1]): AP / client tables end with a ⋯ menu (`src/components/EntityActions.tsx`). Actions run on the scoped device or, in "All", the row's `_best_device_id`. Cross-page actions are deep links built in `src/utils/deepLinks.ts` (`attackLink`, `cloneAsRogueApLink`, `handshakesForApLink`) and carry `device_id`; the target page switches the scope to it, fills its form once mounted, then clears the query string.

**WebSocket** (`src/contexts/WebSocketContext.tsx`): The one direct browser→agent connection — one socket per enabled device to its `ws_url` (`{api_url}/ws/notifications`, with a short-lived ticket when the device has an API key). Logs notifications to the bell (`NotificationCenter`) and invalidates the shared list queries an event affects (`keysForEvent` in `src/services/invalidation.ts`: the sending device's scope and `'all'`, at most one refetch per key per 2 s). Pages never listen for list events; anything else subscribes with `useWsEvent(type, (notif, deviceId) => …)` and filters on the device id. Reconnects with exponential backoff. **Header** (`src/components/AppHeader.tsx`, [U3]): device scope picker, a "Devices n/m online" dropdown (`HeaderDevicesMenu`: status / channel / latency per device, "show only this device", settings), a Search button that opens the command palette (⌘K / Ctrl K), the active-operations badge that opens `ActiveOperationsDrawer` (running attacks, rogue AP, DHCP, captures on every device, with Stop — each type goes to its own stop route because the generic `/attack/stop` only kills the process), the bell, and the avatar menu (Profile & settings, Theme, Logout — the sidebar has no Logout). Device status and active attacks poll every 15 s.

**Routing**: Refine wraps React Router v7. All routes under `/` require authentication (`Authenticated` guard redirects to `/login`). Routes: `/` (dashboard), `/access-points[/:bssid]`, `/clients[/:clientMac]`, `/probes`, `/spectrum-analysis`, `/handshakes`, `/attacks` (old `/offensive-tools` links redirect, query kept), `/rogue-ap`, `/defense/{threats,alerts/:alertId,config,siem}`, `/reports`, `/devices[/:id]`, `/settings`. Pages are lazy-loaded in `App.tsx`.

**No hardware**: there is no demo-data fallback. With no device the dashboard shows a setup card; with an unreachable device pages show empty/offline states. The `public/*_example.json` files are API response samples for reference only — nothing loads them.

**UI roadmap**: `../docs/roadmaps/UI_UX_ROADMAP.md` tracks usability/UI work — tick items there when done.

### Data fetching (shared query cache)
Device-level data goes through `src/hooks/queries.ts` (TanStack Query; one `QueryClient` in `src/services/queryClient.ts`, shared with Refine via `options.reactQuery.clientConfig`): `useDevices` / `useEnabledDevices`, `useDeviceInfo(s)`, `useHoppingStatus`, `usePing`, `useActiveAttacks`. Don't call `listDevices()` or poll device info / active attacks with `setInterval` in a page — read the hook (one cache entry and one poll per resource, paused while the tab is hidden). Keys live in `qk`; device-scoped keys include the device id. After changing devices (Devices page / `DeviceFormModal`), invalidate `qk.devices` and `qk.device(id)`. Capture lists use `useAccessPoints` / `useClients` / `useProbes` / `useHandshakes` (scope = device id, or `undefined` → `'all'` fan-out) and `useAlerts` / `useAlertsPerDevice`; they don't poll by default (live events invalidate them; pass `{ poll: POLL.lists }` on overview pages). Show a skeleton only while `isLoading` (first load of a scope); refreshes update rows in place, and the Refresh button shows `isFetching`. After a mutation, invalidate the resource root (e.g. `['aps']`) so every scope refetches. For totals use `useStats(scope)` (`GET /api/proxy/stats` → agent `GET /api/stats`, polled every 10 s), never a list's length: across devices it de-duplicates APs / clients / probes with the same keys as the list merges (`apKey` / `clientKey` / `probeKey` in `server/proxyHelpers.ts`; change them only there), and sums handshakes and alerts. Agents older than `/api/stats` are counted from their lists by the proxy (cached 25 s). `useQueryErrorToast(query, msg)` toasts each failure once and keeps the last data. App query roots are listed in `APP_QUERY_ROOTS`, which the auth provider removes on sign-in/out — add new roots there.

### Page scaffolding
Every page renders `<PageContainer>` as its root and opens with `<PageHeader icon title subtitle extra back>` (both in `src/components/layout/PageContainer.tsx`). Don't add root padding (the shell's `.app-content` pads 24px / 12px on phones) or `marginBottom` between top-level sections (the container's gap spaces them). Detail pages pass `breadcrumb={[{ title, to }]}` (replaces `back`; e.g. Access points › AP › client, carried via `navigate(..., { state: { fromAp } })`). Header actions go in `extra`, which always wraps on narrow screens; content that belongs in the header card (stat rows, notices) goes in `PageHeader`'s children. `defense/alertDetail.tsx` keeps its own severity-accent header by design.

**Page size** ([M1]): a page file holds data loading, actions and layout; sections and tabs live beside it (e.g. `access-points/ApOverviewTab.tsx`, `dashboard/DashboardPanels.tsx`, `defense/WhitelistTab.tsx`) and derived data in pure, unit-tested `*.ts` modules (`dashboard/dashboardData.ts`, `offensive-tools/history.ts`). Rogue alerts are grouped across sensors (same type + BSSID) only by `pages/defense/alertGroups.ts#consolidateAlerts`, which Threats and alert detail share. antd APIs: use `<Descriptions items={[…]} />` (not `Descriptions.Item` children) and no `List` (deprecated); clickable rows are buttons, so they work from the keyboard.

### Colours (theme)
No hex/rgba colours in pages or components: they all live in `src/theme/` (a check: `grep -rnE "#[0-9a-fA-F]{3,6}\b" src --include=*.tsx` should only hit `src/theme/`). Use, in order:
1. antd semantics — Tag/Badge presets (`color="blue"`, `"success"`), `Text type="danger"`, `Alert type`.
2. `useSemanticColors()` from `src/theme/semantic.ts` for meaning — `tone("good"|"warning"|"serious"|"critical"|"info"|"neutral")`, `toneBg`/`toneBorder`, `severity()`, `security()`/`securityTone()`, `signal(dbm)`, `accent()` for category identity, `series(i)` for per-device chart series, `toneTagColor()` for Tag presets.
3. `theme.useToken()` for neutrals (borders, fills, secondary text).
Dark mode: `src/theme/ThemeModeProvider.tsx` (`useThemeMode()` → light/dark/system; Theme submenu in the header's avatar menu). The choice is cached in localStorage (`wifleet.theme`) and saved to the profile (`theme` column; `POST /api/profile` is a partial update — only sent fields change). Things antd doesn't theme (recharts axes/grid/tooltip, page background) read `--wf-*` CSS variables that ThemeDocumentSync sets on `<html>` (see `index.css`). Status colours always sit next to a text label or icon. **Contrast** ([R3]): text meets WCAG AA in both themes. The fixes are tokens in `src/theme/index.ts` (`LIGHT_A11Y` / `DARK_A11Y`, merged per mode; in dark, blue and red have a fill shade and a text shade), tag text via `--wf-tag-*`, and `toneColor` on antd's `*Text` variants. Don't pass a raw fill colour (`colorSuccess`, `colorPrimary` in dark) as text; use a tone, a `*Text` token, or Typography `type`. Chart series use `series(i)` (validated categorical palette, never cycled; scatter/map views are only validated for 3 series). Everything resolves through antd tokens, so it follows dark mode.

### TypeScript config
- Frontend (`tsconfig.json`): strict mode, `noEmit: true` (Vite handles bundling), `moduleResolution: bundler`
- Backend (`server/tsconfig.json`): separate config, emits to `dist/server/`
- `noUnusedLocals` and `noUnusedParameters` are both enabled — unused variables cause build errors.
