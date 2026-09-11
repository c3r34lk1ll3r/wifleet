# Code Quality & Cleanup Log

Living record of the clean-code effort (readability/maintainability only — no new features).
Each iteration: **analyze → plan → implement → re-analyze**.

Verification gates used throughout: `cargo fmt --check`, `cargo clippy`, `cargo check`
(agent); `tsc --noEmit` for both TS configs and `npm test` (dashboard).

---

## Iteration 1 — Repository hygiene & GitHub readiness ✅

**Analysis:** Source was reasonably modular, but the *repository* was not publishable: committed SQLite DBs / pcaps / generated reports (credential & real-data leak), ~45 screenshots, a 196 MB abandoned `web/wifilogger` Vue app, ~40 scattered AI-generated status-report docs, scratch files, a junk 3-commit git history in `agent/` only, no root README/LICENSE/.gitignore, and a stale `agent/CLAUDE.md`.

**Implemented:** Fresh monorepo git history at the root; root `README.md`, GPL-3.0 `LICENSE`, comprehensive `.gitignore` (build output, `node_modules`, all runtime data); deleted screenshots/presentation/abandoned app/scratch; consolidated docs into `docs/`, `agent/docs/`, `wifi-analyzer-dashboard/docs/`; refreshed `agent/CLAUDE.md` to the real module layout.

**Manual step (needs sudo, still pending):** `sudo rm -rf agent/captures agent/data` — git-ignored so they will never be published, but should be cleared locally.

## Iteration 2 — Agent lint, format & dead code ✅

**Analysis:** `cargo clippy` reported 22 warnings: 19 mechanical readability (collapsible `if`, `map_or`) and 3 genuine dead-code items.

**Implemented:** Auto-fixed the 19 readability lints; removed dead code (`HostapdCtrl::poll_sta`, `HostapdCtrl::stop_ap`, `StationInfo::parse_all_public`, unread `StopManaRequest.pid`); ran `cargo fmt`. **Result: clippy is warning-clean.**

## Iteration 3 — Type-safe error handling (frontend) ✅

**Analysis:** 235 `any` across `src` (strict-TS project); 29 `catch (e: any)` accessing `.message`; `errorFields` form-validation checks duplicated ad-hoc.

**Implemented:** Added `src/utils/errors.ts` (`getErrorMessage`, `isFormValidationError`); converted 29 catch blocks to `catch (e: unknown)`; unified the inline `errorFields` checks. **Frontend `any` dropped 235 → 65; `tsc` clean.**

## Iteration 4 — Type-safe errors & debug logging (backend) ✅

**Analysis:** The Express backend mirrored the same smells: 34 `catch (e: any)` and verbose per-request proxy `console.log` tracing that would spam production.

**Implemented:** Added `server/errors.ts` and `server/logger.ts` (server mirrors of the frontend helpers); converted all 34 catches to `unknown` + `getErrorMessage` (preserving each fallback string) with safe guards for `error.code` / `res.destroy(Error)`; gated the proxy traces behind `debugLog`. **Both `tsc` configs clean; 10/10 tests pass.**

## Iteration 5 — Documentation accuracy & final consistency ✅

**Analysis:** Re-reading the docs against the code surfaced a factual defect: root and dashboard docs claimed "no test runner / no tests", but `npm test` runs 10 passing backend tests. The root `CLAUDE.md` also still described `beacon.rs`/`web.rs` as single files and claimed the backend "does not proxy WiFi data" (it hosts the multi-device proxy).

**Implemented:** Corrected the test claims (root + dashboard `CLAUDE.md`, root `README` dev table now lists `npm test`); fixed the stale `beacon.rs`/`web.rs` and "does not proxy" statements; fixed the misleading `agent/README` link.

---

## Final re-evaluation — GitHub readiness

**Verified state (all green):** agent `fmt` clean & **0 clippy warnings**; frontend & backend `tsc` **0 errors**; **10/10 backend tests pass**. The repository now has a clean single history, a root README, a GPL-3.0 license with an authorized-use disclaimer, a `.gitignore` that keeps all sensitive runtime data out, and docs that match the code.

**Verdict: ready to publish** once the one pending sudo cleanup is run.

---

## Iteration 6 — Security hardening: agent authentication ✅

**Deep analysis finding (the real top risk):** the agent served its full
capture/attack API on `0.0.0.0:8080` with **no authentication** and permissive
CORS. The packet parser (0 `unwrap` on the frame path, every slice guarded),
concurrency (169 `lock_or_recover`, 0 raw `lock().unwrap()`), command exec (no
shell; args as separate `Vec<String>`), input validation (`is_valid_interface_name`,
`is_valid_mac` at handler entry), and SQL (prepared statements) were all already
sound — so the one gap that mattered was auth.

**Implemented (see [SECURITY.md](SECURITY.md)):**
- Bind-aware API-key auth: default `127.0.0.1:8080` needs no key; network binds
  require `Authorization: Bearer` (HTTP) or a short-lived single-use `?ticket=`
  (WebSocket), constant-time compared. Key from env / `0600` file / auto-generated
  256-bit, never in source or VCS.
- Dashboard WS authenticates via backend-minted tickets (long-lived key stays
  server-side). `CatchPanicLayer` added (panic → 500).

**Verified by runtime smoke test** (loopback open; network 401/200; WS upgrade
101 with valid ticket/`api_key`, 401 without / reused / bogus; auto-gen key
256-bit `0600`) plus clippy clean, both `tsc` clean, 10/10 tests.

**Re-analysis verdict:** the agent-auth grade moves **D → A−**; the earlier
"argument injection" and "panic" findings were, on inspection, already mitigated
by the existing hardening (the net addition was `CatchPanicLayer`).

---

---

## Iteration 7 — CI and tests ✅

**Analysis:** nothing mechanically guarded the clean state, and the agent had
**zero** tests despite being the security-critical component.

**Implemented:**
- `.github/workflows/ci.yml` — two jobs: **Agent** (`cargo fmt --check`,
  `cargo clippy --all-targets -D warnings`, `cargo test`) and **Dashboard**
  (`npm install --legacy-peer-deps`, strict `tsc` for both configs, `npm test`).
- Agent unit tests (first in the crate): `auth.rs` (constant-time compare,
  query-param parsing incl. a regression guard, percent-decoding, single-use
  tickets) and `beacon/parser.rs` (EAPOL detection, message-type, ANonce and
  PMKID — proving **no panic on short/malformed frames** plus correct
  extraction). Writing these found and fixed a latent `query_param` bug (a
  valueless pair aborted the search).
- Backend `server/errors.test.ts` for `getErrorMessage`.

**Verified:** agent `cargo test` 10/10; backend `npm test` 15/15; clippy
`--all-targets` clean; both `tsc` clean.

---

**Deliberately deferred (future work, higher risk / not "clean-code" scope):**
- ~65 remaining frontend `any` and server data-shape `any`s (proper API response typing).
- Large modules worth splitting for readability: `agent/src/beacon/parser.rs` (~2.1k LOC), `agent/src/rogue.rs` (~1.7k), `agent/src/web/mana/mod.rs` (~1.2k), dashboard `pages/defense/config.tsx` (~1.3k).
- No frontend test suite yet (no in-browser/component runner). The shared `errors.ts` logic is covered on the backend via its mirror; adding Vitest for component/util tests is the natural next step.
