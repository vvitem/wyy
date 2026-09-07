# Release Rules
<!-- last-analyzed: 2026-09-07T08:05:00Z -->

## Version Sources
- `package.json` → `"version"`
- `src-tauri/Cargo.toml` → `version =`
- `src-tauri/tauri.conf.json` → `"version"`
- Keep all three in sync. Git tag format: `vX.Y.Z`.

## Release Trigger
1. Bump the three version sources, commit, push to `main`.
2. Create annotated tag `vX.Y.Z` and push it.
3. Create a GitHub Release for that tag (required before Windows CI upload — workflow runs `gh release view` then `gh release upload`).
4. Tag push / `workflow_dispatch` runs `.github/workflows/release-windows.yml`.

## Test Gate
- Local: `pnpm exec tsc --noEmit` (and optional `pnpm tauri build` for packaging).
- CI: Windows job builds NSIS; no separate test job.

## Registry / Distribution
- GitHub Releases only (not npm).
- macOS: build locally (`pnpm tauri build`), upload `WYYYY-X.Y.Z-macos-<arch>.dmg` + `.app.zip`.
- Windows: CI builds NSIS and uploads `WYYYY-X.Y.Z-windows-x64-setup.exe` into the existing release.

## Release Notes Strategy
- GitHub Release body (Chinese), user-facing bullets. Pattern from v0.1.0.

## CI Workflow Files
- `.github/workflows/release-windows.yml` — on `v*` tag push or workflow_dispatch.

## First-Time Setup Gaps
- none (macOS signing not configured; Gatekeeper note in release notes).
