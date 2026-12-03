# Dashboard UI / UX Improvement Roadmap

Generated 2026-12-01 from a full read of `wifi-analyzer-dashboard/src/` and a live Playwright
walkthrough of the dev build (fresh DB, then one enabled-but-unreachable device, desktop 1920px and
mobile 390px). Rogue-AP specific UX items stay in `ROGUE_AP_ROADMAP.md` / `IMPROVEMENT_TASKS.md`;
this file covers the rest of the app and the shared foundations.

Effort: **S** < ½ day · **M** 1–2 days · **L** 3+ days.
Every item that touches data must keep `device_id` flowing through `buildProxyUrl()` / the proxy's
`resolveDevice()`. Read views fan out across devices; write actions target exactly one device.

---

## What the audit found

**Measured in code**
- **Two Ant Design versions are bundled.** The app uses `antd@6.2.0`. `@refinedev/antd` pulls in
  `antd@5.29.3` plus `@ant-design/pro-layout` (which expects antd ≤5). `ThemedLayout`, the menu and
  the notification provider render with v5, and the pages render with v6. Theme tokens don't carry
  across the two, and the console warns `[antd: compatible] antd v5 support React is 16 ~ 18` and
  `Menu children is deprecated`.
- **No design system:** 573 inline `style={{…}}` blocks and 214 hard-coded hex colours (`#ff4d4f` ×29,
  `#52c41a` ×20, `#1890ff` ×14 next to `#1677ff` ×3…). `<ConfigProvider>` has no `theme`. There is
  no dark mode, and the chrome mixes a dark header (`#001529`) with a light sider.
- **antd v6 deprecations in the console on every page:** `Space direction`, `Statistic valueStyle`,
  `Modal destroyOnClose`, `Alert message`.
- **No shared data layer.** Refine is used only for layout and auth (no `dataProvider`), and
  `@tanstack/react-query` is installed but unused. Each page fetches and polls on its own:
  - `AppHeader` polls device info, hopping and ping for every device, plus active attacks, every 15 s.
  - The Dashboard polls the device list and info every 10 s. It also downloads the **full** AP,
    client, handshake and probe lists from every device every 10 s, only to count them.
  - `KbarActions`, Offensive Tools (5 s) and Spectrum have their own intervals.
  - The AP list refetches the whole table on every `new_access_point` WebSocket event. In a busy
    RF environment that becomes a continuous stream of refetches.
- **Device selection is fragmented.** `useSelectedDevice` is used by 4 list pages. The Dashboard
  has its own "control device" selector, Offensive Tools has another, and Rogue AP another.
- **Very large page files:** `defense/config.tsx` 1333 lines, `offensive-tools` 993,
  `access-points/detail` 934, `settings` 928, `dashboard` 922, `defense/alertDetail` 865.
- `src/index.css` patches mobile layout with `!important` attribute selectors
  (`div[style*="padding: 24"]`). That's fragile.

**Observed live**
- **"Offline" looks the same as "nothing found".** With the only device unreachable, the Dashboard
  still shows `Access Points 0 · Clients 0 · Handshakes 0 · Detected Attacks 0`, the last with a
  green check. The AP table says "0 access points found / No data", and the header says "0 attacks".
- **Offensive Tools lets you press "Start Attack" with the device offline.** The C3 fix only
  covered Rogue AP. The attack form is also the last thing on the page, below the stats, a large
  legal banner and the history table.
- **First run is poor.** With no devices, the Dashboard shows six zero tiles and two separate "no
  devices" cards ("Capture Devices" and "Device Status"), each with its own "Manage" button. The
  primary button is "Generate Report", with nothing to report.
- **Settings mixes three jobs:** user profile, device CRUD, and live device operation (capture,
  interfaces, channel hopping). Clicking a device pill in the header opens Settings.
- The Add Device modal has no "Test connection" step. You only learn the URL is wrong later, from
  the dashboard.
- **Header on mobile (390px):** the device pill is cut to "Sensor" with its own horizontal
  scrollbar, and the full email takes the remaining space. Tables put the **Actions** column first.
- "Logout" sits in the sidebar nav among the pages. The Cmd/Ctrl-K command palette exists but
  nothing in the UI mentions it.
- **Doc drift:** `wifi-analyzer-dashboard/CLAUDE.md` mentions `components/StatusBar.tsx`,
  `services/database.ts` and seeded `admin@admin.com / admin123` credentials. None exist; a fresh
  DB has no users. The login page also requests a missing `/favicon.ico` (404).

---

## Phase 0 — Foundations (unblocks everything else)

- [x] **F1 — Single antd version (M).** Replace `ThemedLayout` / `ThemedTitle` / `ErrorComponent` /
  `useNotificationProvider` from `@refinedev/antd` with a small in-house `AppLayout` (antd 6
  `Layout` + `Menu` fed by Refine's `useMenu()`), then remove `@refinedev/antd`. This drops
  antd 5 and pro-layout from the bundle and fixes the Menu deprecation.
  *Verify:* `npm ls antd` shows only 6.x, and no `[antd: compatible]` warning appears.
  **Done (2026-12-01):**
  - `src/components/layout/AppLayout.tsx` provides `AppLayout`, `AppTitle` and `useAppLayout()`.
    It has the same behaviour as ThemedLayout: a collapsible sider on ≥ lg with a drawer below,
    and the Logout item with the unsaved-changes guard. The menu is built with antd 6 `items`
    from Refine's `useMenu()`.
  - New: the collapsed state persists (`wifleet.sider.collapsed`), and on mobile a menu button in
    the header replaces Refine's floating drawer button, which used to overlap page content.
  - `layout/NotFound.tsx`: 404s now render inside the authenticated shell. The separate
    catch-all branch rendered without `WebSocketProvider`, so it couldn't show `AppHeader`.
  - `providers/notificationProvider.ts` uses antd 6 `App.useApp()`. The old provider resolved
    antd 5's App context and fell back to antd 5's static API.
  - Reset CSS now comes from `antd/dist/reset.css`. `index.css` mobile padding rule fixed: it
    targeted `.ant-layout-content > div`, which was the layout wrapper, so it never matched a
    page. It now targets `.app-content > div`.
  - Removed `@refinedev/antd`. `@ant-design/icons` turned out to be an *undeclared* transitive
    dependency (the app was on icons **5.6.1** via antd 5, alongside a nested icons 6.1.0 under
    antd 6). It is now a direct dependency, `^6.1.0` → 6.3.4, deduped with antd.
  - **Results:** `npm ls antd` shows only 6.2.0, and pro-layout is gone. JS bundle 3.15 MB → 2.53
    MB (gzip 963 → 757 KB, −21%); `vendor-refine` 687 → 265 KB. Dev mode across all 14 routes +
    404: **zero** `[antd:` warnings. The production build served by Express works (no chunk
    init-order errors). Checked: menu selection and open group, collapse persisting over a
    reload, 404, Ctrl+K palette, mobile drawer open → navigate closes it, logout from the drawer,
    `useLogin` error notification.
  - *Seen, left unchanged:* the login error notification shows the error name ("LoginError") as
    its body and repeats the inline Alert. The old provider did exactly the same, so it is kept
    for parity. Suggest making `authProvider` error names human-readable, or dropping the toast
    for auth errors.
- [x] **F2 — Theme and design tokens (M).** Add `src/theme/`: a `ConfigProvider` theme (brand
  colour, radius, font) and semantic helpers: `statusColor('online'|'offline'|'hopping')`,
  `severityColor()`, `securityColor()`, `signalColor(dbm)`. Make the header and sider one colour
  scheme. Replace hex literals as each file is touched (track the count; target 0).
  **Done (2026-12-01):** hard-coded colours outside `src/theme/` **214 → 0** (and no `rgba()`).
  - `src/theme/index.ts`: the `ConfigProvider` theme (primary unified on antd 6's `#1677ff`;
    the code also mixed in antd 4's `#1890ff`), plus brand constants (auth gradient, terminal
    log colours).
  - `src/theme/semantic.ts`: `Tone` (good/warning/serious/critical/info/neutral) →
    color/bg/border/Tag-preset, `Accent` for category identity, and domain mappings:
    `severityTone`, `securityTone` + `classifySecurity` (moved from the dashboard),
    `signalColor` (replaces `formatters.getSignalHexColor`), `congestionTone`,
    `SIGNAL_THRESHOLDS`, `seriesColor`. Exposed through the `useSemanticColors()` hook.
    Everything resolves through antd tokens (only numbered palette steps like `orange6`, which
    the dark algorithm regenerates), so F3 is mostly a toggle.
  - Header now follows the theme (was fixed navy `#001529` beside a light sider). New shared
    `components/SeverityIcon.tsx` replaces three copies.
  - **Charts (per the dataviz rules, palettes checked with its validator):**
    - Dashboard *Security posture*: the 5-slice green→red pie failed: the lightness band,
      plus a normal-vision ΔE of 14.0 between Open and WEP; with antd steps, lime/gold
      collapsed to ΔE 0.9 under deuteranopia. It is now labelled horizontal bars in a fixed
      WPA3→Open order with count and %. The status tone only reinforces.
    - Dashboard *Channel distribution*: the current channel was highlighted in **red**
      (reads as an error). It is now a darker primary step with a "current" text label.
    - AP/client detail signal charts: per-device lines use the validated categorical palette
      (`series(i)`; adjacent CVD ΔE ≥ 11.8 light / 10.1 dark; series 9+ fold to grey instead of
      cycling). The quality zones/thresholds are now neutral with text labels, because status
      hues beside categorical lines collided (old palette had green and orange in both).
    - Probes: removed the pie that duplicated the SSID bar chart with cycled recharts-default
      colours and percentages of the top 8 only. The bar chart is now full width, without the
      one-series legend.
    - Spectrum congestion: status tones, always shown with the `congestionLabel` text.
  - Stat tiles: numbers stay in text colour, and the accent moves to the icon. "Clients" no
    longer uses success-green (it read as status).
  - Verified in the browser with a mock agent serving sample data (dashboard, threats,
    spectrum): zero `[antd:` warnings. `tsc` clean, build OK, `npm test` 15/15.
  - *Seen, not changed:* the dashboard's 10 s refresh re-animates its charts and hides bar
    labels mid-animation (→ T2/F5). The alert-type label map misses `deauth_flood` (shows the raw
    key in Recent Activity / rogue alerts).
- [x] **F3 — Dark mode (S, after F2).** `theme.darkAlgorithm`, toggled from the user menu and
  stored in the profile. Useful for field and low-light work.
  **Done (2026-12-02):**
  - `src/theme/ThemeModeProvider.tsx`: Light / Dark / **System** (default, follows
    `prefers-color-scheme` live) with `theme.darkAlgorithm`. Cached in localStorage so the
    login page and first paint are already right, and saved to the profile; `ThemeProfileSync`
    adopts the profile value after sign-in, so the choice follows the user across browsers.
    Switcher in the header (sun / moon / monitor; moves to the avatar menu with U3).
  - `ThemeDocumentSync` sets `color-scheme` and `--wf-*` CSS variables on `<html>`.
    `index.css` uses them for what antd doesn't theme: recharts tick text, grid and axis lines,
    the default tooltip (inline styles → `!important`), legend text, page background.
  - Categorical series switch to the palette's dark steps automatically (`isDarkToken`).
  - **Server bug fixed along the way:** `POST /api/profile` overwrote every field. Saving the
    display name in Settings nulled the rest of the profile and reset `theme`. It is now a
    partial update (`server/profileHelpers.ts#mergeProfilePatch`, 6 new tests). `theme` is
    validated (`light|dark|system`, else 400).
  - Migration v1 (`PRAGMA user_version`): the `theme` column defaulted to `'dark'` but no
    client ever used it. Existing values are reset to `'system'` once, so nobody gets switched
    to dark unasked. Verified on a simulated old DB: dark → system, display name kept, and a
    later explicit `dark` survives restarts.
  - Verified in the browser with a mock agent: OS-dark login page; live OS switch; header
    choice → localStorage + profile; a profile value is adopted over a stale local cache;
    dashboard and threats in dark; recharts tooltip (#1f1f1f), ticks and grid themed. Zero
    `[antd:` warnings. `tsc` (front + server) clean, build OK, `npm test` 21/21.
  - *Not themed:* OpenStreetMap tiles on the AP/client maps stay light (a dark tile layer
    would need another tile provider).
- [x] **F4 — Clear antd v6 deprecations (S).** `direction`→`orientation`,
  `valueStyle`→`styles.content`, `destroyOnClose`→`destroyOnHidden`, `Alert message`→`title`.
  *Verify:* the console on every route shows no `[antd:` warnings.
  **Done (2026-12-01):** 28 `Space direction`, 18 `Statistic valueStyle`, 2 `Modal destroyOnClose`,
  21 `Alert message` (+ login `onClose`→`closable.onClose`), Timeline item `children`→`content`,
  InputNumber `addonAfter`→`suffix`. Found by scanning every `@deprecated` prop in antd 6's
  `.d.ts` files against `src/`. Verified by walking all 13 routes: the only `[antd:` warnings left
  are `Menu children` and the React-19 compatibility notice, both from antd 5 inside
  `@refinedev/antd` → fixed by **F1**.
  *Still deprecated but no runtime warning (kept for M1):* ~120 `<Descriptions.Item>` children
  (antd 6 wants `items`) and `List` (3 uses; deprecated, to be removed in antd 7).
  → Both gone with M1 (2026-12-03): 61 items → `items` in 6 files, `List` → plain list.
- [x] **F5 — Shared query layer (L).** *Done (2026-12-02), in three steps, see below.* Wrap the app in `QueryClientProvider` and add hooks in
  `src/hooks/`: `useDevices()`, `useDeviceStatus(id)`, `useAccessPoints(scope)`,
  `useClients(scope)`, `useActiveAttacks()`, … All of them key on `device_id` (or `'all'`).
  - Header, Dashboard, Kbar and pages then share one cache and one poll per resource.
  - Polling pauses when the tab is hidden (`refetchIntervalInBackground: false`).
  - `WebSocketContext` calls `queryClient.invalidateQueries(['aps', deviceId])` instead of
    dispatching `window` events. Invalidations are coalesced, at most one per 2 s per key.
  - *Agent follow-up:* add a `GET /api/stats` counts endpoint, with proxy fan-out and
    `_device_id` tagging, so the Dashboard stops downloading full lists to count them.
  **Step 1, device-level resources (2026-12-02):**
  - `@tanstack/react-query` is now a direct dependency (5.108.4, deduped with Refine's copy;
    two copies would mean two caches). One `QueryClient` (`services/queryClient.ts`: retry 1,
    5 s staleTime, no background polling) is passed to Refine, so both share one cache.
  - `hooks/queries.ts`: `qk` keys plus `useDevices`/`useEnabledDevices` (stable empty list),
    `useDeviceInfo`, `useDeviceInfos` (same keys, via `useQueries`), `useHoppingStatus`,
    `usePing`, `useActiveAttacks`.
  - **`listDevices()` went from 15 independent callers to 1** (Settings, which keeps optimistic
    local updates and now invalidates `qk.devices` / `qk.device(id)` after every mutation).
    Migrated: header pills, `useSelectedDevice` (4 list pages), WebSocket context, dashboard,
    Offensive Tools, threats, defense config, Rogue AP, spectrum, AP/client/alert detail, and
    the report modal.
  - Header, dashboard cards and Offensive Tools share one info / hopping / ping poll per device
    (15 s) and one active-attacks query (5 s while Offensive Tools is open). Offensive Tools'
    hand-rolled 15 s re-check and 5 s attack interval are gone; "unreachable" is now the info
    query's `isError`.
  - **Fixed along the way:** WebSocket connections synced only on mount, so a device added in
    Settings got no live notifications until a reload. They now follow the device query
    (connect new devices, drop removed or disabled ones, reconnect when the URL changes).
  - **Measured** (dashboard, mock agent, 35 s after load): device list **0** requests (cached;
    was ~5), device info **2** (was ~5), hopping / ping / attacks 2 each. Adding a device in
    Settings shows it in the header immediately, with status. Offensive Tools: agent stopped →
    Start disabled after 11.5 s; agent back → re-enabled after 7 s.
  **Step 2, capture lists + live invalidation (2026-12-02):**
  - `hooks/queries.ts`: `useAccessPoints` / `useClients` / `useProbes` / `useHandshakes`
    (key `[resource, scope]`, scope = device id or `'all'`), `useAlerts` /
    `useAlertsPerDevice`, `useQueryErrorToast` (one toast per failure, last data kept).
  - **WebSocket → cache.** `services/invalidation.ts#keysForEvent` maps `new_access_point` →
    APs + clients, `new_handshake` → handshakes, `rogue_alert_detected` → alerts, each for the
    sending device's scope and `'all'`. A coalescer refetches at most once per key per 2 s
    (leading + one trailing). Only queries some mounted component reads refetch. The `window`
    `ws-notification` event is gone; other consumers use `useWsEvent(type, handler)` (Rogue AP's
    hostapd refresh, now filtered to the device it controls).
  - Migrated: AP / client / probe / handshake lists, dashboard stats, Kbar, threats, defense
    config's detected APs, Rogue AP and Offensive Tools AP pickers, the spectrum channel table.
  - **Calmer tables:** a skeleton only on a scope's first load; live refreshes update rows in
    place (no spinner over the table); the Refresh button shows progress.
  - **Dashboard:** five fan-out lists every 10 s → shared queries polled every 30 s (paused when
    hidden), plus live updates for APs, handshakes and alerts. Clients / probes counts now
    lag up to 30 s (no agent event for them) until step 3.
  - **Kbar** fetched both lists every 30 s on every page; it now reads the cache only while the
    palette is open.
  - **Bugs fixed along the way:**
    - Threats never live-updated: it listened for `rogue_alert_detected`, which the WebSocket
      context never forwarded. It now updates on the event.
    - Since step 1 the cache outlived the session: a second user signing in in the same tab
      could briefly see the first user's devices. App query roots (`APP_QUERY_ROOTS`) are now
      removed on sign-in, register and sign-out.
    - `useSelectedDevice` resolves the default device during render, so a list page no longer
      fires a wasted `'all'` fetch before snapping to a device.
  - **Verified** with a mock agent that streams events (`/api/ws/notifications`): 1 AP event →
    1 refetch; 30 events in 3 s → 3 refetches, table 15 → 46 rows, no spinner. Dashboard, 35 s:
    each list fetched once (was ~4 × 5 lists), handshake / alert counts updated on their events.
    Threats showed a new alert without reload. Kbar: 0 list requests while closed, 1 each when
    opened, event-added APs searchable. Sign-out → sign-in as another user: no devices or
    alerts from the first user, 0 sockets left open. `tsc` clean, build OK, `npm test` 26/26.
  **Step 3, counts endpoint (2026-12-02):**
  - **Agent:** `GET /api/stats` (`src/web/stats.rs`) returns AP / client / probe / handshake /
    alert counts. The client count is the same set `GET /api/client` lists. With
    `?keys=true` it adds the IDs the proxy merges on: `[bssid, channel]`, client MAC,
    `[mac, ssid]`. Counting is a pure function with 3 unit tests; the agent suite passes 60/60.
  - **Proxy:** `GET /api/proxy/stats`. Across devices, APs / clients / probes are counted as
    the union of keys, the same as the merged lists. The key functions
    (`apKey` / `clientKey` / `probeKey`) are now shared by the list merges and the stats merge,
    so the two can't drift. Handshakes and alerts are summed, and each device's counts are
    listed in `devices`.
    - **Older agents:** an agent without `/api/stats` (404) is counted from its lists. The
      result is cached 25 s so such an agent costs what it did before.
  - **Bug fixed along the way (multi-device):** `/access-points`, `/clients`, `/probes`,
    `/handshakes` and `/rogue/alerts` ignored `?device_id` and always merged every device.
    - The list pages' device picker had no effect.
    - Threats asked each device for its alerts and got all of them each time, so totals were
      multiplied by the device count.
    - Alert detail could label an alert with the wrong device.
    - All of these routes, and `/stats`, now use `readScope` → `scopeDevices`. An unknown or
      disabled `device_id` gets 404.
  - **Dashboard:** counts come from `useStats` (every 10 s, plus live events: AP, handshake and
    alert events also invalidate `stats`). The client and probe lists are no longer downloaded
    at all. The AP / handshake / alert lists stay at 30 s: the charts, top-5 and activity feed
    need them.
  - **Verified** with two mock agents seeing the same 15 APs and overlapping probes, A with
    `/api/stats` and B without:
    - Merged stats: 15 / 3 / 3, equal to the merged list lengths (a sum would give 30 / 5 / 5).
    - `?device_id=2` scopes both stats and lists (clients `_detected_by` = {2}); an unknown id
      returns 404. With B offline: A's counts plus a warning.
    - The real agent binary serves `/api/stats` (and `?keys=true`).
    - Dashboard over 35 s: device A served 4 `/api/stats` calls and 0 client or probe list
      downloads. With the cache, old agent B gets the fallback about every 25 s.
    - The cards showed 16 APs (15 shared plus 1 from a live event).
    - `npm test` 35/35, `tsc` clean, build OK.
  - **Later (not F5):**
    - Still loading on their own: Rogue AP (info, active attacks), the Settings
      device-control card, client detail's deauth info, spectrum hopping, and the alert lookups
      on AP / alert detail.
    - `rogue_alert_detected` isn't logged to the notification bell.
    - The list merge doesn't de-duplicate the same alert seen by two devices (it keys on
      bssid + type + timestamp).
    - SIEM forwarding only runs when someone loads `/rogue/alerts`.
- [x] **F6 — `PageContainer` / `PageHeader` components (S).**
  **Done (2026-12-02):** `src/components/layout/PageContainer.tsx`.
  - `PageContainer`: page root, a column with a 24px gap (12px on phones) and no padding of
    its own. Pages used to add 24px on top of the shell's 24px.
  - `PageHeader`: `icon`, `title`, `subtitle`, `extra` (actions; always wrap), `back`, and
    `children` (content inside the header card, e.g. stat rows).
  - Migrated all 16 app pages: dashboard, AP/client list + detail, probes, spectrum,
    handshakes, threats, defense config, SIEM, offensive tools, rogue AP, reports, settings.
    Alert detail keeps its severity-accent header by design; it lost only the doubled
    padding, and its top row now wraps.
  - Removed the per-page `marginBottom` stacking (settings, SIEM, spectrum) and the
    `index.css` attribute-selector padding hack.
  - **Mobile, measured at 390px:** no page overflows horizontally any more (was: Offensive
    Tools 469px). Rogue AP's NAT/capture button rows now wrap (were 480px).
  - **Fixed along the way:**
    - *Header regression from F3:* the theme button made the header's right group wrap onto a
      second row that the fixed 56px header clipped, so the bell and account vanished on
      phones. The header no longer wraps; on mobile the attack count is badge-only and the
      account is an icon with an email tooltip. The device pill no longer gets its own
      scrollbar (also R1).
    - *Dark-mode gap from F2/F3:* the ~180 static `message.*` toasts rendered outside the
      themed tree (antd: "Static function can not consume context like dynamic theme"). Fixed
      in one place with `ConfigProvider.config({ holderRender })` in ThemeModeProvider;
      verified a dark toast, warning gone.
    - *AP signal chart:* the "Excellent / Good / Weak" threshold labels were clipped off the
      right edge. Since F2 they are the only carrier of the quality bands' meaning, so the chart
      now has a right margin (plus a wider Y axis so "dBm" doesn't wrap).
  - *Found during F6, fixed right after (U2):* AP detail treated a failed load as loading,
    so an offline device or unknown BSSID spun forever; see the U2 detail-page entry.

## Phase 1 — Device context and connection state (largest usability gain)

- [x] **U1 — One global device scope (M).** Add an "All devices / Sensor A / Sensor B" selector
  in the header, built on the existing `useSelectedDevice` storage key, and expose it through a
  context.
  - Read pages default to **All**, which fans out through the proxy and adds a *Device* column
    from `_device_name`.
  - Write actions (attacks, deletes, channel set, Rogue AP) need a specific device. If the scope
    is "All", the action asks which device to use.
  - Remove the per-page selectors: Dashboard "control device", Offensive Tools, Rogue AP and the
    4 list pages.
  **Done (2026-12-02):**
  - `contexts/DeviceScopeContext.tsx`: `useDeviceScope()` gives `scope`, `deviceId` (undefined
    for All), `device`, `setScope`, `devices`, `isMulti`, `deviceName()`.
    - Saved under the old selector's storage key, so existing choices carry over; new users
      start on All.
    - The scope is resolved during render, so no query fires for a stale device.
    - With exactly one enabled device the scope is that device: no picker, no "choose a
      device" step.
  - **Header:** `DeviceScopeSelect` ("All devices (n)" / each sensor; "All (n)" on phones)
    left of the pills. Pills outside the scope are dimmed.
  - **Read pages follow the scope:**
    - Dashboard: counts, charts, activity; the stats title says "· Sensor A" or "· all devices".
    - AP, Client, Probe and Handshake lists: no own picker; a Devices column only in All.
    - Threats: alerts and "Clear All".
  - **Device-only pages** (Offensive Tools, Rogue AP, the dashboard's Device Status card) show
    `ChooseDevice` while the scope is All. Choosing sets the global scope; they show the
    scoped device as a tag.
  - **Writes ([T4] for All):** shared `useScopeTargets` / `runOnDevices` / `groupByDevice`.
    - A device scope deletes from that device only.
    - In All, a row is deleted from every device that saw it (`_detected_by`), "Delete
      selected" is grouped per device, and "Delete all" covers every enabled device.
    - Confirmations name the devices; failures are reported per device by name.
  - **Removed:** `components/DeviceSelector.tsx` and the per-page selectors (4 list pages,
    Offensive Tools, Rogue AP, dashboard control device).
  - **Fixed along the way:** the proxy's probe merge didn't record which devices heard a probe,
    so the Probes "Devices" column always said "1 device". It now tags `_detected_by`.
  - **Verified** with two mock agents:
    - APs in All: 15 merged rows tagged "2 devices", and Delete All names both devices.
      Sensor B scope: column hidden, Sensor A pill dimmed, choice saved.
    - Offensive Tools in All shows the chooser; choosing Sensor A renders the tools and
      switches the header.
    - Dashboard: Sensor A 15/2/2 vs All 15/3/3, with the Device Status card asking in All.
    - Threats in All: 4 alerts (was 8 before the F5 fix).
    - At 390px the header fits ("All (2)", no overflow).
    - With one device: no picker or chooser; Offensive Tools and Rogue AP work directly.
    - `tsc` clean, build OK, `npm test` 35/35.
  - **Not covered (separate pickers on purpose):** Spectrum compares several devices, Defense
    Config edits one device's whitelist and config, and client detail's deauth device.
    Kbar searches every device.
- [x] **U2 — Distinguish "offline" from "empty" (M).** *Done (2026-12-02); see below.* Add a `DeviceHealthBanner` with
  "*Sensor A unreachable · last seen 3 min ago* [Retry] [Edit device]".
  - Stat tiles show "—" with a tooltip, not `0`, when a contributing device failed. The proxy's
    `buildWarnings` already reports which devices failed.
  - Table empty states say "Device offline" vs "No access points captured yet".
  - [x] Every start or launch action is disabled, with a tooltip, while the target device is
    offline. This applies Rogue AP's C3 rule everywhere.
    **Done:** Offensive Tools tracks `deviceUnreachable` (separate from "loading") and re-checks
    the selected device every 15 s in the background. All 5 Start buttons go through one
    `renderStartButton()` helper (disabled + tooltip). A warning banner with **Retry** (or
    **Open Settings** when no device is selected) appears, and the interface tiles show "—".
    The client-detail **Deauth Attack** button is gated on its `_best_device_id` sensor.
    Verified live: unreachable → disabled + banner; mock agent starts → re-enabled in <1 s
    with no refresh; agent stops → disabled again in ~7.5 s.
  - [x] **Banner, tiles and empty states (2026-12-02).** `components/DeviceHealth.tsx`.
    - `useDevicesHealth(ids)` (hooks/queries.ts) reads the header's shared ping and info
      queries, so it adds no requests. The server's ping decides online; "last seen" is the
      last successful info fetch, which the cache keeps while later fetches fail.
      `useScopeHealth()` covers the devices in the global scope (U1).
    - `DeviceHealthBanner`, rendered by `PageContainer` on every page:
      - amber "Some devices are unreachable: totals and lists only include the devices that
        answered", red when none answers;
      - one line per device: "Sensor B unreachable · last seen a minute ago";
      - **Retry** re-checks those devices and refetches the data they feed; **Edit device**
        opens Settings.
      - Offensive Tools' own unreachable alert is gone (it duplicated the banner); its Start
        buttons stay disabled with the reason in the tooltip.
    - Dashboard tiles come from the stats response's per-device `online`: "—" when no device
      in scope answered (Detected Attacks turns neutral instead of a green 0), the number plus
      a warning icon with "Partial: Sensor B didn't answer…" when some did.
    - Tables (APs, clients, probes, handshakes) explain their emptiness:
      - "Can't load access points: Sensor A, Sensor B are offline.";
      - "No access points match the search." when a filter hides rows;
      - otherwise a hint for the first capture.
    - **Verified** with two mock agents:
      - Both up: no banner.
      - B stopped: amber banner after ~2 s, tiles 15/2/2 with partial icons.
      - Both stopped: red banner listing both with last-seen times, every tile "—", the AP
        table says both are offline.
      - A restarted + Retry: back to amber (B only) and 15 rows within 1.5 s, without
        waiting for the 15 s poll.
      - Console: only failed network calls and WS reconnect backoff.
      - `tsc` clean, build OK, `npm test` 35/35.
    - *Limit:* when every device is offline the proxy answers lists with 200 + empty +
      `_warnings`, so the last rows aren't kept on screen; the banner and empty state explain
      why. Keeping stale rows would need the proxy to answer 502 when no device answered
      (as the detail routes do).
  - [x] **Detail pages: error states instead of endless spinners (2026-12-02).**
    - The proxy's AP/client detail routes now tell apart **404** "no device knows it" and
      **502** "no device answered", via `proxyHelpers.classifyLookup` (5 tests).
      `DeviceResult` carries the HTTP `status`, because the agent answers an unknown BSSID
      with a real HTTP 404, which `fanOut` used to record only as `ok:false`; without the
      status it would have been misread as "unreachable".
    - `fetchClient` throws `HttpError` (status + the server's `error` text) instead of a
      generic "Request failed: 404".
    - New `components/DetailLoadError.tsx` turns that into guidance with Retry and Back
      (warning for not found, error for unreachable). Used by AP and client detail.
    - A failed *refresh* keeps the data on screen and shows a toast. Client detail no longer
      blanks to a spinner on every refresh. Dropped the "Access point details loaded" toast
      that fired on every load.
    - Verified with the mock agent: known AP → data; unknown BSSID → "Access point not found";
      agent stopped + Refresh → data kept + toast; reload with agent stopped → "No capture
      device could be reached"; client detail likewise.
- [x] **U3 — Header redesign (M).**
  - Replace the scrolling device pills with one "Devices 1/2 online" dropdown that lists each
    device with status, channel and latency, and links to the device page.
  - The attack badge opens the **Active Operations drawer** (W3).
  - Put the user email behind an avatar menu (Profile, Theme, Logout), and remove Logout from
    the sidebar.
  - Show a "⌘K" search hint.
  **Done (2026-12-02):**
  - **Header layout:**
    - left: ☰ (phones), the U1 scope picker, and **Devices n/m online**;
    - right: **Search ⌘K** (Ctrl K off macOS; an icon on phones), the operations badge
      ("4 running"), the bell, and the avatar.
  - **Devices dropdown** (`components/HeaderDevicesMenu.tsx`) replaces the scrolling pills.
    - The button's colour dot shows all, some or no devices online, from the shared ping /
      info polls.
    - Each row shows status · channel · hopping · latency, a "Show only this device" toggle
      (sets the U1 scope) and settings, plus a **Manage devices** footer. The device page link
      waits for U4's `/devices/:id`.
    - Channel and hopping details are fetched only while the list is open, so hopping status
      is no longer polled per device on every page.
  - **Active Operations drawer** (`components/ActiveOperationsDrawer.tsx`) opens from the badge
    (the W3 core, see W3).
  - **Avatar menu:** "Signed in as …", Profile & settings, a Theme submenu (Light / Dark /
    System with a check), Logout (keeps the unsaved-changes guard). The separate theme button
    and the sidebar Logout are gone.
  - **Verified** with a capture mock (A) and an operations mock (B) running deauth, MANA, DHCP
    and tcpdump:
    - The dropdown shows both devices with channel / hopping / latency; "Show only Sensor B"
      switched the scope and closed the list.
    - The drawer listed all four, and each Stop reached its own route on B with the right
      body; the badge went to 0.
    - Theme → Dark applied and was saved; Logout cleared the session.
    - At 390px the header fits with no overflow, and the drawer is full-width.
    - No `[antd:` warnings: the deprecated antd `List` was replaced in the drawer.
    - `tsc` clean, build OK, `npm test` 35/35.
- [x] **U4 — Split Settings; add `/devices` (M).**
  - `/devices` holds the device list (CRUD) and `/devices/:id` the live controls: capture,
    interfaces, channel and hopping, all moved from `settings/DeviceControlCard`.
  - `/settings` keeps profile and preferences: theme, default refresh rate, table density,
    notification mutes.
  - Add a **Test connection** button to the Add/Edit Device modal using the existing
    `pingDevice()`, showing latency and agent version before saving.
  **Done (2026-12-02):**
  - **`/devices`** (`pages/devices/index.tsx`, sidebar "Devices"): name (links to the device),
    URL, enable switch, live status, and actions (Controls, check now, Edit, Remove).
    - Status comes from the shared ping / info polls: "Online · 3 ms", or the probe's reason
      ("Connection refused") with the fix in a tooltip and last seen.
    - It reads the shared device query; the old page kept a local copy and pinged on its own.
  - **`/devices/:id`** (`detail.tsx`): back link, status, URL, "Show only this device" (U1
    scope), Edit; then the controls from `DeviceControls.tsx` (moved as-is from Settings,
    where they were collapsed panels).
    - An unreachable device gets an alert with the reason and hint; a disabled one says how
      to enable it; an unknown id shows "Device not found".
  - **`/settings`:** Profile, Appearance (Light / Dark / System, also in the avatar menu), and a
    link to Capture devices.
  - **Test connection** in `DeviceFormModal`: `POST /api/devices/test` probes the URL + key
    before saving.
    - Editing with a blank key tests the stored key (`device_id`, owner-checked).
    - Same URL rules as saving (http/https only); no more reach than saving and pinging gave.
    - Success: "Online · 12 ms · agent 0.1.0 · pi-sensor · 1 monitor interface", plus a warning
      when no interface is in monitor mode.
    - Failure: the reason plus what to change (404 → URL lacks `/api`, 401 → API key, refused →
      agent not running or `AGENT_BIND` is loopback, timeout, unknown host).
    - The result clears when the URL or key changes; saving doesn't require a passing test.
  - **Server:** `server/deviceProbe.ts` (`probeAgent`, `describeFailure`, `summarizeInfo`, 8
    tests) now backs both the test route and `GET /api/devices/:id/ping`, so the header,
    Devices and the device page show the same reasons.
  - **Agent:** `GET /api/info` now includes `agent_version` (crate version).
  - **Links updated:** setup card, dashboard device cards and Device Status ("All controls" →
    `/devices/:id`), health banner ("Open device"), header devices menu (row → device page,
    footer → `/devices`), the choose-a-device card, the report modal.
  - **Verified** with a mock agent (A), nothing on B's port, and the API:
    - Test endpoint: OK / 404 hint / refused hint; `file://` → 400; foreign device_id → 404;
      no session → 401.
    - UI: Devices shows A "Online · 3 ms" and B "Connection refused".
    - Add Sensor C: the `/api`-less URL gets the hint; after the fix, "Online · 1 ms · agent
      0.1.0 · mock-sensor · 1 monitor interface"; saved, and the header went to "2/3 online"
      at once.
    - `/devices/1` shows the controls, `/devices/2` the unreachable alert, `/devices/999`
      "Device not found"; Settings shows Profile + Appearance.
    - `tsc` clean, build OK, `npm test` 43/43, agent tests 60/60.
  - *Not done:* the roadmap's other preferences (default refresh rate, table density,
    notification mutes) need features that don't exist yet. `DeviceControls` still polls device
    info itself (an F5 leftover).
- [x] **U5 — First-run onboarding (S).** With zero devices, the Dashboard shows a single setup card
  (① run the agent ② add a device ③ test the connection) instead of zero tiles and two redundant
  cards. "Generate Report" is disabled until there is data.
  **Done (2026-12-01):** `pages/dashboard/SetupCard.tsx` replaces the stats, charts, device
  cards and Device Status card when `!devicesLoading && allDevices.length === 0`. Generate Report
  is disabled with the tooltip "Add a capture device first". Verified on a fresh DB.
- [x] **U6 — Fix seed and docs (S).** Either seed a dev user on an empty DB (dev only) or correct
  the CLAUDE.md credentials. Remove the `StatusBar.tsx` / `database.ts` references and add a
  favicon.
  **Done (2026-12-01):** chose *not* to seed a default account (no built-in credentials in a tool
  that may be network-exposed). The dashboard CLAUDE.md now says to sign up on first run.
  Rewrote its data-flow / services / WebSocket / routing sections to match the code, and fixed
  the same drift in the root CLAUDE.md.
  Also found and fixed: the docs claimed pages fall back to `public/*_example.json`. Nothing
  loads those files, so they are now described as reference samples, in both CLAUDE.md files and
  the dashboard README. The root README told users to register `http://<ip>:8080`, but the
  proxy appends `/info` etc. directly and the agent serves under `/api`, so it now says
  `http://<ip>:8080/api`.
  Added `public/favicon.svg` and linked it in `index.html` (was a 404).

## Phase 2 — Workflows and navigation

- [x] **W1 — Act from where the data is (M).** The AP detail page already deep-links to
  `/offensive-tools?bssid=&ssid=&channel=&attack=`. Extend that pattern:
  - A row action menu (⋯) on the AP and Client tables: *Deauth*, *Clone as Rogue AP*,
    *Watch for handshakes*, *Copy MAC*.
  - Rogue AP accepts the same prefill query (this is the entry point for roadmap U1/U2
    "Quick Start").
  - The deep link carries the row's `_device_id` so the attack targets the sensor that saw the AP.
  **Done (2026-12-03):**
  - **⋯ row menu** on the AP and Client tables (`components/EntityActions.tsx`), in an
    Actions column that moved to the end of the row (part of T3).
    - AP rows: View details, *Deauth clients…*, *Clone as rogue AP…*, *Watch for handshakes*,
      Copy BSSID, Delete… (confirmation names the devices).
    - Client rows: View details, *Deauth from its AP…* (disabled when the client isn't
      associated), Copy MAC, Delete….
  - **Acting device:** the scoped device or, in "All", the row's `_best_device_id` (the sensor
    that hears it best). Each item names it ("… on Sensor B").
  - **Deep links** (`utils/deepLinks.ts`) carry `device_id`; Offensive Tools and Rogue AP switch
    the global scope to it on arrival (with a toast), then fill their forms once a device is
    chosen, and clear the query string.
    - Offensive Tools also takes `client=` (the deauth client MAC).
    - Rogue AP now takes `bssid / ssid / channel / security` (clone): it opens the Config tab
      with SSID, channel and mapped security. The security mapper moved to `deepLinks.ts`.
    - AP detail's "Launch attack" now carries the best device too.
  - **Watch for handshakes** asks first ("Sensor B will stay on channel 36 … hopping stops"),
    then stops hopping and locks the device's monitor interface to the AP's channel (and
    band), and opens Handshakes filtered to that AP (`?bssid=`, a removable tag).
  - **Fixed along the way:** the deep link filled forms of attack tabs that weren't mounted
    yet (antd warned "useForm is not connected"); the attack tabs now render up front.
  - **Verified** with two mock agents (B 5 dB stronger, so "best"):
    - Watch on HomeNetwork_5G: B received `hopping/stop` then `channel 36 / 5GHz`, A nothing;
      Handshakes opened filtered, and a handshake event from B appeared in it live.
    - Clone OfficeWiFi: scope switched to Sensor B; Rogue AP Config showed BSSID, SSID,
      channel 6, WPA3-SAE.
    - Client deauth: Offensive Tools Deauthentication with the AP BSSID and client MAC.
    - A full link (`attack=wps … device_id=1`) opened the WPS tab prefilled on Sensor A.
    - Console clean.
- [x] **W2 — Rework the Offensive Tools layout (M).**
  - Put the launcher first: a vertical list of attack types with a one-line description and the
    required interface mode, and the form beside it.
  - Pin running attacks as a compact sticky strip with Stop buttons, and collapse the history
    below. Shrink the legal banner to a dismissible line once acknowledged, as on the Dashboard.
  - Before starting, show a summary of target, device, interface and duration. This is an
    outward RF action, so it needs explicit confirmation.
  **Done (2026-12-03):**
  - **Launcher:** a vertical list of the five attacks (name, one-line purpose, a "monitor"
    tag that turns amber when the device has no monitor-mode interface) beside the selected
    attack's form. Every form stays mounted (hidden when not selected), so deep links can fill
    any of them and switching keeps what was typed; this replaced the tabs + `forceRender`.
  - **Running now:** a sticky strip under the header, capped at 30% of the screen and
    scrolling beyond. Each row: type, target, device, running time, Stop.
    - It is a wrapping list rather than a table, so Stop stays reachable on phones.
    - Rogue-AP-family operations are listed too, with "→ Rogue AP", so the count matches
      the header badge.
    - Stop uses each type's own route (`stopOperation`, shared with the operations drawer).
      The page used to stop a packet capture with the generic route, which skips its
      cleanup.
  - **History:** finished and failed attacks in a collapsed section, with Clear.
  - **Legal notice:** in full with "I understand" until acknowledged (per browser), then one
    line.
  - **Confirmation:** Start validates the form first (missing interface / BSSID are shown,
    nothing starts), then summarizes Device, Interface, Target (SSID · BSSID → client, or
    "every client" / "every AP in range" / N fake APs), Channel and Duration ("Continuous,
    until you stop it", N packets, or until the WPS PIN is found). The attack starts only on
    "Start attack".
  - **Verified** with mock agents:
    - The packet-capture Stop reached `/capture/tcpdump/stop` with its interface.
    - An empty Start showed both field errors and no dialog.
    - A deep-linked deauth with a client showed the full summary; confirming sent
      `/attack/deauth {interface, bssid, client_mac, reason}` to Sensor B only, and it
      appeared in the strip.
    - The strip stayed at top 0 when scrolled.
    - At 390px: no horizontal overflow, Stop buttons on screen.
    - Console clean.
- [x] **W3 — Global Active Operations drawer (S).** Opens from the header badge. It lists running
  attacks, Rogue AP and captures across all devices, with Stop buttons, so you don't have to
  leave the current page.
  **Done with U3 (2026-12-02):** `components/ActiveOperationsDrawer.tsx`.
  - Lists every registry operation on every device (attacks, MANA / evil twin, DHCP server,
    packet capture) with a readable label, device, interface, target and start time. It polls
    every 5 s while open.
  - Stop asks for confirmation (naming the device), then uses each type's own route: MANA →
    `/attack/mana/stop`, DHCP → `/dhcp/stop` (new `stopDhcpServer` client), tcpdump →
    `/capture/tcpdump/stop`, others → `/attack/stop`. The agent's generic stop only kills the
    process, which would skip the interface / iptables cleanup.
  - Also marks the entry stopped in Offensive Tools' local attack history.
  - *Left:* a page that keeps its own copy of the history (Offensive Tools) shows the change
    after a remount.
- [x] **W4 — More command palette actions (S).** Add *Switch device*, *Start/stop scan*, *Jump to
  AP by SSID/BSSID*, *Stop all attacks on device…*.
  **Done (2026-12-03):** `components/KbarActions.tsx`, section "Devices & actions":
  - *Switch device scope…* → All devices / each device (current marked); shown with 2+
    devices.
  - *Start or stop capture…* → "Start / Stop capture on X": finds the device's
    monitor-mode interface and starts or stops capture on all bands.
  - *Stop everything running on a device…* → each device with "N running". It confirms with
    the list, then stops each operation through its own route (`stopOperation`) and
    reports failures.
  - *Open X* (the device page), and *Change theme…* (Light / Dark / System).
  - Jump to AP / client by SSID, BSSID or MAC already existed (the palette searches the
    cached lists).
  - **Verified:**
    - "stop everything" → Sensor B (4 running) → confirmation listed them → B received
      `attack/stop` ×2, `attack/mana/stop`, `dhcp/stop`, and nothing was left running.
    - "Start capture on Sensor A" sent `scan/start {interface: wlan0mon, band: all}` to A.
    - "Switch device scope" showed the current scope and switched it.
- [x] **W5 — Navigation and information architecture (S).**
  - Rename "Offensive Tools" to "Attacks".
  - Add breadcrumbs on detail pages: AP → client → alert.
  - Use themed 404s.
  - Link related entities, e.g. AP detail shows its handshakes and alerts.
  **Done (2026-12-03):**
  - **Renamed** "Offensive Tools" to **Attacks**: menu label, page title, route `/attacks`.
    `/offensive-tools` redirects and keeps the query string, so old deep links and bookmarks
    still work. `attackLink` and the operations drawer use the new path.
  - **Breadcrumbs:** `PageHeader` takes `breadcrumb` (linked items; replaces `back`).
    - AP detail: Access points › AP.
    - Client detail: Clients › MAC, or Access points › AP › MAC when opened from the AP's
      client list (passed in router state).
    - Alert detail: Threats › AP (linked) › alert type.
    - Device page: Devices › name.
  - **Related entities:** AP detail has a **Handshakes** tab (count badge; the shared cached
    list filtered to the AP; "Open in Handshakes" → `/handshakes?bssid=`; the empty state
    points to "Watch for handshakes"), next to its existing Rogue Alerts tab.
  - **404s** were already themed (antd `Result`, F1); detail pages have their own not-found
    states (U2, U4).
  - **Fixed along the way:** an antd warning on AP and client detail (a `Descriptions` item
    with `span={3}` doesn't fit the 2-column layout); now `span="filled"`.
  - **Verified:**
    - `/offensive-tools?attack=wps&bssid=…&device_id=1` → `/attacks` with WPS selected and the
      BSSID filled; the sidebar shows "Attacks".
    - AP detail: breadcrumb, and "Handshakes 1" listing the captured one.
    - Client opened from the AP: Access points › AP › MAC with working links.
    - Alert, device and 404 pages as above.

## Phase 3 — Data tables

- [x] **T1 — Shared `DataTable` (M).**
  - Persisted page size (today it's 10, 15 or 20 depending on the page), column visibility and
    density toggles, sticky header.
  - Filter chips for band, security and channel next to the text search.
  - Filters synced to the URL, so views can be shared and reloaded.
  - CSV and JSON export (covers roadmap D20).
  **Done (2026-12-03):** `components/DataTable.tsx`, used by the AP, Client, Probe and
  Handshake lists.
  - **Toolbar:** search, the page's bulk actions, a column picker, density
    (Compact / Default) and Export.
  - **Remembered per table** (`wifleet.table.<id>`): page size (default 20; 10/20/50/100),
    hidden columns, density. The header is sticky.
  - **Filter chips** (OR within a group, AND across groups), built from the data so only
    present values appear:
    - APs: band, security level, channel;
    - clients: associated / not, randomized / real MAC;
    - probes: directed / broadcast, band, 802.11ac / n / legacy (replacing that column's
      own filter);
    - handshakes: full / partial, MIC, has PMKID.
  - **URL:** search and chips are synced to the query string (`?q=…&band=5&security=WPA3`),
    alongside other parameters (Handshakes keeps its `?bssid=`). A reload or shared link
    shows the same view.
  - **Empty states:** "No X match the filters" with Clear filters, else the page's own
    offline / nothing-yet text. The count reads "2 of 15 access points" when filtered.
  - **Export** (`utils/exportRows.ts`): the filtered rows (all pages) as CSV or JSON, as flat
    readable fields (band, devices by name, …), named `access-points-2026-12-03T09-05.csv`.
    Covers roadmap D20.
  - **Verified:**
    - APs: 5 GHz + WPA3 → "2 of 15", `?band=5&security=WPA3`, same after reload.
    - Hiding Bandwidth was saved and the column removed.
    - The CSV had the 2 filtered rows with header and devices "Sensor A; Sensor B".
    - Clients (associated), Probes (broadcast) and Handshakes (full) chips filter and set
      the URL.
- [x] **T2 — Calm live updates (S, needs F5).** New rows go into a "+12 new · show" pill instead of
  re-sorting the table under the cursor, and a *Pause live updates* toggle stops polling. Use this
  on the AP, Client and Probe tables.
  **Done (2026-12-03):** `DataTable`'s `live` mode, on the AP, Client and Probe tables.
  - **Pill:** rows that arrive after the view was drawn (live events refetch the list) wait
    behind a **"+N new · Show"** pill instead of being inserted under the cursor. Existing
    rows still update in place; removed rows disappear. New rows the current filters would
    hide join silently.
  - **Live / Paused switch:** paused freezes the view entirely (no inserts, no value
    changes) while the pill keeps counting; resuming shows everything. There is no polling to
    stop on these pages (live events drive them), so the view is what pauses.
  - **Fresh view:** a new device scope or a Refresh click shows every current row
    (`liveResetKey`). The snapshot is taken when the first load ends (`isPending`, so a
    briefly disabled query doesn't make everything "new").
  - **Verified with live events from a mock agent:**
    - 3 new APs → "+3 new · Show", table still at 15; Show → 18.
    - Paused, 2 more → still 18 with "+2 new"; resumed → 20, no pill.
    - 1 more then Refresh → 21, no pill.
- [x] **T3 — Consistent cells (S).** Signal bars with dBm, MAC address with OUI vendor
  (`utils/oui.ts` exists) and copy button, band tag, and relative time with an absolute-time
  tooltip. Move the Actions column to the end, and make icon-only actions a ⋯ menu.
  **Done (2026-12-03):** `components/cells.tsx`.
  - `SignalCell`: four bars (by the shared signal scale) + "-63 dBm", with an accessible label
    ("-63 dBm, good signal").
  - `MacCell`: MAC with a copy button (it doesn't open the row), and the vendor (agent's, else
    the bundled OUI table) or "Randomized MAC" underneath.
  - `BandTag`: 2.4 / 5 / 6 GHz with the MHz on hover.
  - Times use `RelativeTime` (absolute time on hover) and sort; probes switched from "HH:mm:ss"
    to relative times, newest first.
  - **Applied:**
    - APs: BSSID cell, Band replaces Frequency, signal bars.
    - Clients: one Client cell (MAC + vendor / randomized) replaces the MAC, Vendor and
      Randomized columns.
    - Probes: client cell, signal, band, relative time.
    - Handshakes: AP and client MAC cells.
  - **Actions:** last in every table, in a ⋯ menu (APs / clients since W1; handshakes now
    Download capture / Delete…, with confirmation naming the device). Identity columns have
    widths, and long SSIDs ellipsize with a tooltip.
  - **Verified:**
    - All four tables render the new cells; the handshake ⋯ menu shows Download / Delete.
    - BSSIDs stay on one line with their copy button.
    - Console clean.
- [x] **T4 — Scope-aware destructive actions (S).** "Delete All" names the device ("Delete all
  APs on *Sensor A*"). When the scope is "All", it requires picking one device or confirming
  each.
  **Done (2026-12-01):** the AP and Client lists name the selected device in the
  "Delete all" and "Delete N selected" confirmations ("Other devices are not affected"), and
  disable the buttons when no device is selected. Those pages have no "All" scope yet; when U1
  adds one, keep these per-device.
  Defense → Threats "Clear All" (clears every enabled device) now lists the devices in the
  confirmation. It used to report success even when some devices failed (`allSettled`
  results ignored); it now warns with the names of the devices that failed.

## Phase 4 — Responsive and accessibility

- [x] **R1 — Mobile header (S, comes with U3).** *Partly done in F6: the header never wraps or
  clips; the attack count and account compact on phones. The device-pill dropdown is still U3.*
  **Done with U3 (2026-12-02):** on phones the header is ☰, the scope picker ("All (2)"), a
  compact "2/2" devices dropdown, then search / operations / bell / avatar icons; no overflow
  at 390 px.
- [x] **R2 — Mobile tables (M).** Below 576 px, render rows as compact cards (primary field,
  signal, ⋯) instead of a horizontally scrolling table.
  **Done (2026-12-03):** `DataTable`'s `mobileRow` prop.
  - Below the `sm` breakpoint each row becomes a card: title, a monospace subtitle, tags,
    signal bars on the right, and the row's ⋯ menu.
    - APs: SSID, BSSID, band, channel, security, devices.
    - Clients: MAC, vendor or "Randomized MAC", APs, last seen.
    - Probes: SSID or "(Broadcast)", MAC, band, time.
    - Handshakes: SSID, client → AP, capture, MIC, PMKID, time, and the ⋯ menu.
  - Cards open the detail page (also by Enter / Space; focus is visible). The ⋯ menu doesn't
    open the card.
  - The toolbar (search, chips, Live, export) and paging stay. Bulk selection is desktop
    only; "Delete all" remains available.
  - Plain markup with antd `Pagination` (antd 6 deprecates `List`).
  - **Verified at 390 px:**
    - APs 20 cards; clients 3, probes 3, handshakes 1; no horizontal overflow on any.
    - ⋯ opened the menu and stayed on the list; tapping a card opened the AP.
    - At 1440 px the table is back.
    - Console clean.
- [x] **R3 — Accessibility pass (S).** *Done (contrast check 2026-12-03, below).*
  - [x] `aria-label` and a tooltip on every icon-only button (e.g. the AP list eye and delete).
    **Done:** 19 icon-only buttons across 9 files. A scan of every self-closing or empty
    `<Button icon=…>` in `src/` now finds none without an accessible name.
  - [x] Clickable `div`s (DevicePill, attack badge) become `button`s so they work with the
    keyboard. **Done:** DevicePill, the attack counter and the bell are now `<button
    type="button">` with descriptive labels (e.g. "Sensor A: offline. Open device settings").
    Verified they are focusable (`tabIndex 0`).
  - [x] Status is never shown by colour alone: add text next to dots. **Already true:** the
    device pill and dashboard device cards show "offline" / "Unreachable" text next to the dot.
  - [x] `autocomplete` attributes on the login and signup inputs. **Done:** `email`,
    `current-password`, `new-password`.
  - [x] Check contrast in both themes (`design:accessibility-review`, WCAG 2.1 AA 1.4.3 /
    1.4.11). **Done (2026-12-03):** measured in the browser. Every visible text element's
    colour is composited over its real background (transparent layers blended, opacity
    applied); disabled controls are exempt.
    - **Before**, on antd defaults, the failures came from tokens rather than single pages:

      | Text | Light | Dark |
      |---|---|---|
      | Secondary / description grey | 3.35:1 | |
      | `#1677ff` as text, and white on it | 4.1:1 | |
      | White on `#ff4d4f` badges, red "Delete All" text | 3.27:1 | |
      | Success "Connected" | 2.27:1 | |
      | Tag presets (green / orange / volcano / …) | 3.3–4.4:1 | |
      | Placeholders, and white on the unchecked Switch | 1.83:1 | |
      | Blue text (links, selected menu, tabs) | | 2.5–3.55:1 |
      | White on red | | 4.24:1 |
      | Purple / geekblue tags and accents | | 2.2–4.2:1 |

      The Switch track also failed 1.4.11 (non-text): 1.8:1 against white.
    - **Fixes, all in `src/theme`** (no page-level colours):
      - `LIGHT_A11Y` / `DARK_A11Y` token sets merged per mode by `ThemeModeProvider`:
        - light: blue-7 / red-7 seeds, -8 success / warning text, 60–65% greys, 55%
          placeholders;
        - dark: blue / red split into a fill shade (white on it ≥ 5.2:1) and a text shade
          (≥ 6.5:1), with Menu / Tabs / Radio / Pagination drawing the text shade;
        - a darker unchecked Switch track; legible table empty text.
      - Tag preset text per mode via `--wf-tag-*` (`TAG_TEXT_LIGHT` / `TAG_TEXT_DARK`).
      - Outlined / ghost primary and danger buttons use the text shade in dark mode.
      - `toneColor` uses antd's `*Text` variants (tones colour text, icons and dots).
      - Accents take one shade lighter in dark mode.
      - Choose-a-device buttons became default buttons.
    - **After:** every text element passes on 14 pages in both themes (≈1,100 per theme):
      dashboard, APs, clients, probes, handshakes, spectrum, attacks, rogue AP, devices,
      threats, defense config, SIEM, reports, settings. Shades were picked from antd's
      palettes by computed ratio, not by eye.
    - *Not covered by this pass:* charts' categorical series (validated separately in F2;
      legends and labels carry identity), and decorative icons beside text labels (exempt).

## Phase 5 — Maintainability (do these while touching each file)

- [x] **M1 — Split oversized pages** into section components, as was done for Rogue AP (B4):
  `defense/config`, `offensive-tools`, `access-points/detail`, `settings`, `dashboard`,
  `defense/alertDetail`.
  **Done (2026-12-03), in five commits:**
  - `settings`: already small since U4 (104 lines).
  - `offensive-tools`: 1088 → 486 lines.
    - `AttackForms.tsx`: the five forms.
    - `AttackPanels.tsx`: running strip, launcher, history.
    - `startSummary.ts` and `history.ts`: pure, 10 unit tests.
  - `defense/config`: 1324 → a 56-line shell.
    - `WhitelistTab.tsx` and `DetectionTab.tsx`: each owns its data.
    - `detectionCatalog.tsx`: detector catalogue and `DetectionRow`.
    - **Bug found while verifying:** the proxy's whitelist add / update / delete ignored
      `device_id`.
      - "Add to Sensor A" also added to every other device.
      - "Add to all devices" added N copies per device.
      - Edit and delete failed for entries not on the first device (entry ids are per
        agent).
      - Fix: they now act on the named device only, and keep the fan-out when none is
        named.
      - Verified per device with mock agents: one add each; edit / delete only on the
        entry's device; unknown device 404.
  - `access-points/detail`: 975 → 239 lines (header, loading, tab labels).
    - `ApOverviewTab.tsx`: stats, basic information, traffic.
    - `ApSignalTab.tsx`: RSSI chart, map / scatter and its toggle.
    - `ApRelatedTabs.tsx`: alerts, handshakes, clients, capabilities.
  - `dashboard`: 905 → 281 lines (queries, scope, layout).
    - `DashboardPanels.tsx`: stat tiles, charts, top APs + activity, rogue alerts,
      capture devices, device status.
    - `dashboardData.ts`: pure derivations, 9 unit tests.
    - The band tile counted 6 GHz APs as 5 GHz; it now shows 6 GHz separately when
      there are any.
  - `defense/alertDetail`: 863 → 137 lines (data, dismiss / delete, layout).
    - `AlertDetailSections.tsx`: header, overview, mitigations, related alerts.
    - `alertMetrics.tsx`: the per-type metrics view.
    - `alertGroups.ts` (6 unit tests): grouping one attack across sensors.
      - Threats and alert detail had diverging copies of the grouping. Opened from a link,
        a detail could show a different severity or status than its Threats card.
      - Detail now reads the shared `useAlertsPerDevice` queries, not its own fetch, and a
        dismiss refetches them.
      - Related alerts are grouped too (one row per attack, not one per sensor).
    - **Bug:** the AP enrichment never worked.
      - The page stored the whole `/access-points/:bssid` response as the AP, so Channel /
        Security / Vendor came only from the alert's own fields.
      - Fix: it reads `access_point`.
  - **Deprecated antd APIs** (left over from F1, deferred to M1):
    - 61 `<Descriptions.Item>` children → `items` in 6 files, converted by script.
      - Same labels and values before / after on AP detail, client detail, the dashboard
        and alert detail.
      - The metrics card was compared against the old code on flood and generic alerts.
    - NotificationCenter's `List` → a plain list.
      - Each row is a `<button>`, so notifications are reachable by keyboard (Tab + Enter
        verified).
  - Totals: 70 web tests (+25), smoke test, build.
    - Every page in M1's list is now under 500 lines.
    - Still large: `rogue-ap` (909, split earlier in B4) and `clients/detail` (740); neither
      is on M1's list.
- [x] **M2 — Frontend tests.** Use Vitest and React Testing Library for the new shared pieces
  (`PageContainer`, device-scope context, `DataTable`, offline and empty states). Add a Playwright
  smoke script that repeats this audit: sign up, add an unreachable device, visit every route,
  and assert there are no console `[antd:` warnings and that start buttons are disabled.
  **Done (2026-12-03):**
  - **Vitest + React Testing Library + jsdom** (`vitest.config.ts`; `src/test/setup.ts` adds
    jest-dom, `matchMedia` / `ResizeObserver` stubs and cleanup). `npm test` now runs the
    server suite and the web suite; `test:server`, `test:web` and `test:e2e` run them
    separately.
  - **45 frontend tests:**
    - CSV / JSON export helpers.
    - Deep links (attack / clone / handshakes, `device_id` parsing, security mapping).
    - Live-event invalidation (`keysForEvent`, the 2 s coalescer with fake timers).
    - Signal levels and Wi-Fi bands.
    - `DataTable`: chips filter and set the URL; filters and search restore from the URL;
      the filtered empty state with Clear; remembered hidden columns; the live pill holding
      a new row until Show.
    - The device scope (All by default with 2+ devices; always the device with one; falls
      back from a stale id; remembers a choice).
  - **Playwright smoke test** (`e2e/smoke.spec.ts`, `playwright.config.ts`):
    - Signs up through the UI, adds an unreachable device (Test connection must say
      "Connection refused"), then visits all 14 routes: each renders, with no 404 or crash
      screen.
    - Expects the offline banner and disabled Start buttons on Attacks, and fails on any
      `[antd:` console warning.
    - Reuses running dev servers, or starts its own on a throwaway database (new
      `WIFLEET_DB_PATH` override in `server/database.ts`).
    - Passes in both modes (~17 s).
  - *Note:* the test's first draft used port 9 for the unreachable agent. Node's fetch
    blocks that port and antd's URL rule wants 2+ digit ports, so it uses 59999.

---

## Suggested order

1. **Quick wins (1–2 days):** F4, U5, U6, R3, T4, and disabling start buttons when offline (part
   of U2).
2. **Foundation sprint:** F1 → F2 → F6 → F5. F5 is the riskiest, so migrate one resource first:
   the header and dashboard device status.
3. **Device UX:** U1 → U2 → U3 → U4.
4. **Workflows:** W1 → W2 → W3, then the Rogue AP Quick Start (roadmap U1/U2) on top of W1.
5. **Tables and responsive:** T1 → T2 → T3 → R2.
6. **F3 dark mode and M1/M2:** alongside the above.

---

## Change log

- **2026-12-01 — Quick wins.** F4, U5, U6, T4 done; the start-button part of U2 done; R3 done
  except the contrast check. `tsc --noEmit` clean, `npm run build` OK, `npm test` 15/15.
  Checked in the browser on a fresh DB, with an unreachable device and with a mock agent on
  `127.0.0.1:8080`. Committed one item per commit (`7bbdddd`..`3561554`).
- **2026-12-01 — F1.** `@refinedev/antd` replaced by an in-house antd 6 shell; a single antd
  version; bundle −21% gzip; zero dev-mode antd warnings. `tsc` clean, build OK, `npm test` 15/15.
- **2026-12-01 — F2.** Theme module + semantic colours; 214 → 0 hard-coded colours outside
  `src/theme/`; charts reworked to pass the dataviz validator; header follows the theme.
- **2026-12-02 — F3.** Light / dark / system theme with profile persistence; partial-update
  fix for `POST /api/profile`; one-time theme-default migration.
- **2026-12-02 — F6.** PageContainer/PageHeader on all pages; no horizontal overflow at 390px;
  mobile header clipping fixed; static antd toasts themed; AP signal threshold labels visible.
- **2026-12-02 — U2 (detail pages).** 404 vs 502 for detail lookups; `HttpError`;
  `DetailLoadError` replaces the endless spinner; refresh failures keep data.
- **2026-12-02 — F5 step 1.** Shared QueryClient; device list / info / hopping / ping / active
  attacks are shared queries; listDevices() 15 → 1 caller; WS follows device changes.
- **2026-12-02 — F5 step 2.** Capture lists are shared queries; WebSocket events invalidate
  them (coalesced 2 s); dashboard / Kbar stop re-downloading lists; Threats live updates
  fixed; query cache cleared on sign-in/out.
- **2026-12-02 — F5 step 3 (F5 done).** Agent `GET /api/stats` + proxy `/stats` (cross-device
  de-duplication, fallback for older agents); dashboard stops downloading client / probe
  lists; list routes now honour `?device_id` (device picker and Threats totals fixed).
- **2026-12-02 — U1.** Global device scope in the header; per-page device pickers removed;
  device-only pages ask for a device in "All"; scope-aware deletes; probe merge tags devices.
- **2026-12-02 — U2.** Offline-device banner on every page (Retry / Edit device, last seen),
  "—" / partial dashboard tiles, offline-aware table empty states.
- **2026-12-02 — U3 + W3.** Header redesign: Devices n/m dropdown, Search ⌘K, Active
  Operations drawer with per-type Stop, avatar menu (Profile / Theme / Logout).
- **2026-12-02 — U4.** `/devices` + `/devices/:id` split from Settings; Test connection with
  specific hints (server `deviceProbe.ts`, shared with ping); agent reports `agent_version`.
- **2026-12-03 — W1.** ⋯ row menus on AP / client tables (deauth, clone as rogue AP, watch
  for handshakes, copy, delete) acting on the best or scoped device; deep links carry
  `device_id`; Rogue AP accepts clone links; Handshakes `?bssid=` filter.
- **2026-12-03 — W2.** Offensive Tools: attack launcher + form, sticky "Running now" strip
  (per-type stop), collapsed history, acknowledged legal notice, confirmation summary before
  any start.
- **2026-12-03 — W4.** Command palette: switch scope, start / stop capture per device, stop
  everything on a device (confirmed, per-type stop), open device, theme.
- **2026-12-03 — W5.** "Attacks" (with `/offensive-tools` redirect), breadcrumbs on detail
  pages, AP detail Handshakes tab, Descriptions span fix.
- **2026-12-03 — T1.** Shared `DataTable`: URL-synced search + filter chips, remembered page
  size / columns / density, sticky header, CSV / JSON export; AP, client, probe, handshake
  lists.
- **2026-12-03 — T2.** Calm live updates: "+N new · Show" pill and Live / Paused switch on the
  AP, client and probe tables.
- **2026-12-03 — T3.** Consistent cells (signal bars, MAC + vendor + copy, band tag,
  relative time) on the four capture tables; handshake actions in a ⋯ menu.
- **2026-12-03 — R1 / R2.** R1 ticked (done by U3). Capture lists render as compact cards on
  phones.
- **2026-12-03 — R3.** Contrast pass: per-theme token overrides, tag / button text shades,
  tones on `*Text` variants; WCAG AA text contrast on 14 pages in light and dark.
- **2026-12-03 — M2.** Vitest + RTL (45 tests: helpers, DataTable, device scope) and a
  Playwright smoke test (sign up → unreachable device → every route, no antd warnings,
  offline gating).
- **2026-12-03 — M1.** Oversized pages split into sections (Attacks, Defense Config, AP detail,
  dashboard, alert detail; 25 new unit tests). Fixes found on the way: whitelist add / edit /
  delete ignored `device_id`; one alert grouping for Threats and alert detail; alert detail AP
  enrichment; 6 GHz band count. Deprecated `Descriptions.Item` / `List` removed. **All roadmap
  items are now done.**
