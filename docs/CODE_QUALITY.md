# Code Quality & Cleanup Log

Living record of the clean-code effort (readability/maintainability only — no new features).
Each iteration: **analyze → plan → implement → re-analyze**.

---

## Iteration 1 — Repository hygiene & GitHub readiness ✅

**Analysis:** Source was reasonably modular, but the *repository* was not publishable: committed SQLite DBs / pcaps / generated reports (credential & real-data leak), ~45 screenshots, a 196 MB abandoned `web/wifilogger` Vue app, ~40 scattered AI-generated status-report docs, broken symlinks and scratch files, a junk 3-commit git history in `agent/` only, no root README/LICENSE/.gitignore, and a stale `agent/CLAUDE.md`.

**Implemented:**
- Fresh monorepo git history at the repo root (old `agent/.git` discarded).
- Root `README.md`, GPL-3.0 `LICENSE`, comprehensive `.gitignore` (excludes build output, `node_modules`, and all runtime data: DBs, pcaps, `reports_storage/`, logs).
- Deleted screenshots, `presentation/`, `slideshow/`, abandoned `agent/web/`, scratch/log/resume files, broken `eaphammer` symlink.
- Consolidated docs into `docs/`, `agent/docs/`, `wifi-analyzer-dashboard/docs/`; deleted redundant `*_SUMMARY/*_FEATURE/*_IMPLEMENTATION` reports.
- Updated `agent/CLAUDE.md` to the current module layout (`beacon/`, `web/`, `rogue.rs`, `db.rs`, …).
- Verified `cargo check` passes (3 pre-existing dead-code warnings noted for a later iteration).

**Manual step still required (needs sudo):** remove root-owned runtime dirs:
`sudo rm -rf agent/captures agent/data` — they are git-ignored so will not be published, but should be cleared locally.

**Re-analysis → feeds Iteration 2:** The code itself now needs attention. Candidates spotted: dead code (clippy/`cargo check` warnings), large files (`beacon/parser.rs` ~2.1k LOC, `rogue.rs` ~1.7k, dashboard `defense/config.tsx` ~1.3k), likely duplicated fetch/proxy logic in the dashboard, and inconsistent error handling. Iteration 2 will start from a fresh lint/scan pass.
