#!/usr/bin/env node
// Build one VSIX per VS Code platform target, each with the ExifTool package
// that platform needs.
//
// npm installs only the current machine's exiftool-vendored.exe (Windows) or
// exiftool-vendored.pl (macOS/Linux), so a single `vsce package` ships
// ExifTool for one family only (issues #5 and #6). This script reinstalls the
// dependencies for each target with `npm ci --os --cpu`, checks that the right
// ExifTool package is present, packages it with `vsce package --target`, and
// finally restores node_modules for the machine it runs on.
//
// Usage: node scripts/package-targets.js [target ...]
// Output: dist/<name>-<version>-<target>.vsix
// Publish: npx vsce publish --packagePath dist/*.vsix

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));

// target -> [npm --os, npm --cpu]
const TARGETS = {
    'win32-x64': ['win32', 'x64'],
    'win32-arm64': ['win32', 'arm64'],
    'darwin-x64': ['darwin', 'x64'],
    'darwin-arm64': ['darwin', 'arm64'],
    'linux-x64': ['linux', 'x64'],
    'linux-arm64': ['linux', 'arm64'],
    'linux-armhf': ['linux', 'arm'],
    'alpine-x64': ['linux', 'x64'],
    'alpine-arm64': ['linux', 'arm64'],
};

const requested = process.argv.slice(2);
const unknown = requested.filter(t => !(t in TARGETS));
if (unknown.length) {
    console.error(`Unknown target(s): ${unknown.join(', ')}. Known: ${Object.keys(TARGETS).join(', ')}`);
    process.exit(1);
}
const targets = requested.length ? requested : Object.keys(TARGETS);

function run(cmd, args) {
    console.log(`\n> ${cmd} ${args.join(' ')}`);
    const result = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
    if (result.status !== 0) {
        throw new Error(`${cmd} ${args.join(' ')} failed with exit code ${result.status}`);
    }
}

function exists(rel) {
    return fs.existsSync(path.join(root, rel));
}

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });

let failed = false;
try {
    for (const target of targets) {
        const [os, cpu] = TARGETS[target];
        run('npm', ['ci', `--os=${os}`, `--cpu=${cpu}`, '--no-audit', '--no-fund']);

        const want = os === 'win32' ? 'exiftool-vendored.exe' : 'exiftool-vendored.pl';
        const notWant = os === 'win32' ? 'exiftool-vendored.pl' : 'exiftool-vendored.exe';
        if (!exists(`node_modules/${want}`)) {
            throw new Error(`${target}: node_modules/${want} is missing after npm ci`);
        }
        if (exists(`node_modules/${notWant}`)) {
            throw new Error(`${target}: node_modules/${notWant} should not be installed for this target`);
        }

        const out = path.join('dist', `${pkg.name}-${pkg.version}-${target}.vsix`);
        run('npx', ['--no-install', 'vsce', 'package', '--target', target, '--out', out]);
    }
} catch (error) {
    failed = true;
    console.error(`\n${error.message}`);
} finally {
    // Leave node_modules as it was: installed for this machine.
    run('npm', ['ci', '--no-audit', '--no-fund']);
}
process.exit(failed ? 1 : 0);
