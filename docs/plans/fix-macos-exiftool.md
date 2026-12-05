---
plan name: fix-macos-exiftool
plan description: Fix "Inspect Image Metadata" doing nothing on macOS (issue #6)
plan status: in progress (waiting for reporter test of 0.2.1-rc.1)
---

## Idea
Issue #6: on macOS, "Inspect Image Metadata" does nothing. A second reporter's
log (extension 0.2.0, VS Code 1.150.0-insider, darwin arm64) ends at
"Reading metadata with vendored ExifTool: …png" with no result and no error.

## Findings (2026-12-05)
- **The Marketplace 0.2.0 package has no macOS/Linux ExifTool.** It contains
  507 files from `exiftool-vendored.exe` and none from `exiftool-vendored.pl`.
- **Cause:** `exiftool-vendored.pl` is marked `"os": ["!win32"]` and
  `exiftool-vendored.exe` is `"os": ["win32"]`, so npm installs only the
  current machine's package. A package built on Windows ships ExifTool for
  Windows only; one built on Linux ships it for macOS/Linux only (the issue #5
  problem in reverse).
- **Why nothing happens:** with no `.pl` package and no `exiftool` on PATH,
  `exiftool-vendored` 35.19.0 creates the `ExifTool` instance fine, but
  `read()` never resolves or rejects (reproduced on Linux: still pending after
  30 s). Creating the instance starts nothing, so the extension's fallback to a
  system `exiftool` never ran.
- **File permissions:** VS Code applies each file's stored permissions when it
  installs a VSIX (`modeFromEntry` in `src/vs/base/node/zip.ts`). The
  Windows-built package stores 0666, so the Perl script would not be
  executable; a Linux-built package stores 0775.
- **Permission errors crash:** if the ExifTool script is not executable or is
  missing, `exiftool-vendored` throws an unhandled `spawn … EACCES`/`ENOENT`
  error. With `ignoreShebang: true` (run as `perl exiftool`), a non-executable
  script reads fine.

## Implementation
- `ad3c0ab` (`src/extension.ts`):
  - Start ExifTool at initialization with `version()` and a 20 s limit; fall
    back to a system `exiftool` if that fails.
  - Limit each read to 30 s.
  - Use `ignoreShebang: true` on macOS/Linux.
  - Give native `exiftool` calls the same limits and a larger output buffer.
- `5f223d9`: `scripts/package-targets.js` (`npm run package:targets`) builds
  one VSIX per VS Code target into `dist/`. For each target it runs
  `npm ci --os --cpu`, checks that the right ExifTool package is present and
  the other absent, and runs `vsce package --target`. Docs updated.
- `a763db5`: version `0.2.1-rc.1` for the test build.

## Verification
- **Compiled extension, run on Linux with a stub `vscode` module:**

  | Case | Result |
  |---|---|
  | Normal install | Metadata in about 0.2 s |
  | No `.pl` package, no system `exiftool` | Clear error after 20 s |
  | No `.pl` package, system `exiftool` on PATH | Metadata shown |

- **All 9 target packages built on Linux:**
  - The 2 `win32-*` packages contain only the `.exe` ExifTool.
  - The 7 `darwin-*`/`linux-*`/`alpine-*` packages contain only the `.pl`
    ExifTool, with the script at mode 0775.
  - Each manifest records its target platform.
- **Test build:** pre-release
  [v0.2.1-rc.1](https://github.com/Gerkinfeltser/image-metadata-display/releases/tag/v0.2.1-rc.1)
  with the `darwin-arm64` and `darwin-x64` packages. I downloaded both back
  from GitHub and they match `SHA256SUMS-0.2.1-rc.1.txt`. Reporters were asked
  to test it in
  [#6](https://github.com/Gerkinfeltser/image-metadata-display/issues/6#issuecomment-7441954671).

## Not verified
- Nothing has been run on a real Mac or inside VS Code; the owner currently
  has neither a Mac nor a working dev PC.
- Whether macOS 26 still ships `/usr/bin/perl`; reporters were asked to check.
- Whether the Windows ExifTool works on ARM Windows (`win32-arm64`, assumed to
  run under x64 emulation).
- Running `scripts/package-targets.js` on Windows.
- Whether VS Code auto-updates a VSIX-installed 0.2.1-rc.1 to the Marketplace
  0.2.1.

## Release checklist
Follow [RELEASING.md](../RELEASING.md). For this release:
- [ ] A reporter confirms the rc works on macOS (or the remaining problem is
      fixed and another rc is published).
- [ ] Mark the pull request ready and merge it (closes #6).
- [ ] Set the version to `0.2.1` (owner's go-ahead).
- [ ] Move the Unreleased changelog entries under `[0.2.1]`, and add the
      missing 0.1.7, 0.1.8 and 0.2.0 entries from the git history.
- [ ] Build with `npm run package:targets` and publish all packages.
- [ ] Create the GitHub release `v0.2.1` and reply on #6.
- [ ] Optional: remove the duplicate nested `exiftool-vendored.pl` (drop the
      `optionalDependencies` pins) and confirm both platform families still
      package correctly.
- [ ] Move this plan to `docs/plans/archive/`.

## Required Specs
<!-- SPECS_START -->
<!-- SPECS_END -->
