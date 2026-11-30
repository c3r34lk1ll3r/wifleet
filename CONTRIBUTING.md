# Contributing

Thanks for your interest in improving **WiFleet**, the self-hosted WiFi
monitoring and authorized penetration-testing platform. This document explains
how to propose changes and what the project expects from contributions.

> ⚠️ **This is a dual-use security tool.** By contributing you agree that your
> contribution is intended for **authorized** security testing, research, and
> education only. Do not submit code, examples, or documentation whose primary
> purpose is to make unauthorized attacks easier, to evade detection for
> malicious ends, or to target people or networks you have no permission to
> test. See [Legal & Ethics](README.md#legal--ethics).

## Scope of this repository

The **Rogue AP / Karma** feature (the patched `hostapd` build and its
integration) is maintained in a **separate project** and is *not* developed
here — see the callout in the [README](README.md#-rogue-ap--karma-feature-lives-in-a-separate-repository).
Please open Karma/rogue-AP issues and pull requests against that repository,
not this one. This repo covers monitoring, analysis, detection/defensive
features, and the non-Karma attacks.

## Ways to contribute

- **Report a bug** — open a *Bug report* issue.
- **Suggest a feature** — open a *Feature request* issue.
- **Report a security vulnerability** — **do not** open a public issue; follow
  [`docs/SECURITY.md`](docs/SECURITY.md) (private disclosure).
- **Send a pull request** — small, focused PRs are easiest to review. For a
  large change, open an issue first so we can agree on the approach.

## Development setup

This is a monorepo with two independent sub-projects. See
[`README.md`](README.md) for prerequisites and
[`agent/DEPENDENCIES.md`](agent/DEPENDENCIES.md) for the system tools the agent
shells out to.

### Agent (Rust, `agent/`)

```bash
cd agent
cargo build            # debug build
cargo test             # run the test suite
cargo clippy --all-targets -- -D warnings
cargo fmt              # format (CI runs `cargo fmt --check`)
```

### Dashboard (TypeScript/React, `wifi-analyzer-dashboard/`)

```bash
cd wifi-analyzer-dashboard
npm install --legacy-peer-deps      # --legacy-peer-deps is required
npm run dev:all                     # frontend :3000 + backend :3001
npm test                            # backend tests
npx tsc --noEmit                    # frontend type-check (strict)
npx tsc -p server/tsconfig.json --noEmit   # backend type-check (strict)
```

Each sub-project has its own `CLAUDE.md` with deeper architecture notes.

## Before you open a pull request

CI (`.github/workflows/ci.yml`) runs on every PR and must pass. Run the same
checks locally first:

**Agent**
- [ ] `cargo fmt --check` is clean
- [ ] `cargo clippy --all-targets -- -D warnings` is clean
- [ ] `cargo test` passes

**Dashboard**
- [ ] `npx tsc --noEmit` passes (frontend, strict — unused vars fail the build)
- [ ] `npx tsc -p server/tsconfig.json --noEmit` passes (backend, strict)
- [ ] `npm test` passes

Also:
- [ ] Changes respect the **multi-device** architecture — the dashboard manages
      several agents and the proxy resolves `device_id`; make sure that still
      flows correctly through anything you touch.
- [ ] No secrets, captures, credentials, private keys, API keys, or real
      traffic are committed. Runtime/captured data and key material are
      `.gitignore`d — keep it that way.
- [ ] Docs and any relevant roadmap under `docs/` are updated to match the change.

## Commit and PR guidelines

- Write clear, imperative commit messages ("Add X", "Fix Y"), explaining *why*
  in the body when it isn't obvious.
- Keep unrelated changes in separate commits/PRs.
- Reference the issue a PR addresses (e.g. "Fixes #123").
- Fill in the pull-request template.

## Reporting security issues

Security vulnerabilities must be reported **privately**, not as public issues.
See [`docs/SECURITY.md`](docs/SECURITY.md) for how to report and the project's
security model.

## License

This project is licensed under the **GNU General Public License v3.0**
(see [`LICENSE`](LICENSE)). By contributing, you agree that your contributions
are licensed under the same GPL-3.0 terms.
