# Releasing

How to build and publish Image Metadata Inspector.

## Rules
- **Build one package per platform.** npm installs only the current machine's
  ExifTool package (`exiftool-vendored.exe` on Windows, `exiftool-vendored.pl`
  on macOS/Linux), so a plain `npm run package` ships ExifTool for one platform
  family only. That caused issues #5 and #6. Always release with
  `npm run package:targets`.
- **Change the version only when the owner says so** (see `CLAUDE.md`).
- **Test builds** use a version like `0.2.1-rc.1` and go out as a GitHub
  pre-release. The Marketplace refuses versions with a `-rc` suffix, but VS
  Code installs them from a VSIX, and semver orders `0.2.1-rc.1` below `0.2.1`.

## Test build (release candidate)
1. Set the version: `npm version 0.2.1-rc.1 --no-git-tag-version`, then commit
   it on the fix branch and push.
2. Build the targets that need testing, for example
   `node scripts/package-targets.js darwin-arm64 darwin-x64`.
3. Write checksums: `cd dist && sha256sum <files> > SHA256SUMS-<version>.txt`.
4. Create the pre-release on the pushed commit, using the full commit hash:
   `gh release create v<version> --prerelease --target <full-sha> <files> SHA256SUMS-<version>.txt`.
5. Link it from the issue, say what was and wasn't tested, and ask for the
   extension's output log.

## Release
1. Merge the pull request into `main`.
2. Set the version: `npm version <x.y.z> --no-git-tag-version`.
3. In `CHANGELOG.md`, move the `[Unreleased]` entries under `## [x.y.z] - <date>`.
4. Commit, tag `v<x.y.z>` and push.
5. Build every target: `npm run package:targets`. Packages go to `dist/`. The
   script reinstalls `node_modules` for each target and restores it at the end.
6. Publish: `npx vsce publish --packagePath dist/*.vsix`.
7. Create the GitHub release `v<x.y.z>` with the changelog entry and attach the
   packages.
8. Reply on the issues the release fixes.

## Targets
`scripts/package-targets.js` builds:

- `win32-x64`, `win32-arm64`: Windows ExifTool. The arm64 package is assumed
  to run under x64 emulation; this is untested.
- `darwin-x64`, `darwin-arm64`: Perl ExifTool, run with the system Perl.
- `linux-x64`, `linux-arm64`, `linux-armhf`, `alpine-x64`, `alpine-arm64`:
  Perl ExifTool.

Platforms not listed (for example VS Code for the Web) get no package.
