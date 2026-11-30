<!--
Thanks for contributing! Please read CONTRIBUTING.md first.
Do NOT include secrets, captured traffic, credentials, keys, or real SSIDs/MACs.
Security vulnerabilities go through docs/SECURITY.md, NOT a public PR.
The Rogue AP / Karma feature lives in a separate repo — not here.
-->

## Summary

<!-- What does this change do, and why? -->

## Related issue

<!-- e.g. Fixes #123 -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / cleanup
- [ ] Docs / tooling

## Checklist

**Agent (if touched)**
- [ ] `cargo fmt --check` clean
- [ ] `cargo clippy --all-targets -- -D warnings` clean
- [ ] `cargo test` passes

**Dashboard (if touched)**
- [ ] `npx tsc --noEmit` passes (frontend, strict)
- [ ] `npx tsc -p server/tsconfig.json --noEmit` passes (backend, strict)
- [ ] `npm test` passes

**General**
- [ ] Multi-device architecture respected (`device_id` flows correctly through the proxy)
- [ ] No secrets, captures, credentials, keys, or real traffic committed
- [ ] Docs / roadmaps updated to match the change
- [ ] This change is for authorized security testing, research, or defensive use
