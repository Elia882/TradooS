'use strict';
/**
 * Single source of truth for the TradooS version number.
 *
 *   node scripts/bump-version.js            # show the current version
 *   node scripts/bump-version.js 1.8.0      # apply a new version everywhere
 *
 * Updates, in this order:
 *   1. package.json                -> "version"
 *   2. installer/installer.nsi     -> !define VERSION "x.y.z"  and  VIProductVersion "x.y.z.0"
 *   3. README-AR.md                -> any "x.y.z" occurrence that follows an
 *                                     إصدار / version marker (safe: only one
 *                                     version-like number lives in that file).
 *
 * Refuses to run on a malformed version so a typo can never poison a release.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PKG = path.join(ROOT, 'package.json');
const NSI = path.join(ROOT, 'installer', 'installer.nsi');
const README = path.join(ROOT, 'README-AR.md');

const arg = process.argv[2];

if (!arg) {
  const cur = JSON.parse(fs.readFileSync(PKG, 'utf8')).version;
  console.log(`current version: ${cur}`);
  console.log('usage: node scripts/bump-version.js <major.minor.patch>');
  process.exit(0);
}

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(arg)) {
  console.error(`error: "${arg}" is not a valid semver (expected e.g. 1.8.0)`);
  process.exit(1);
}

const changed = [];
function edit(file, fn) {
  if (!fs.existsSync(file)) {
    console.warn(`  skip  ${path.relative(ROOT, file)} (missing)`);
    return;
  }
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  if (after === before) {
    console.warn(`  skip  ${path.relative(ROOT, file)} (no version marker found)`);
    return;
  }
  fs.writeFileSync(file, after);
  changed.push(path.relative(ROOT, file));
  console.log(`  ok    ${path.relative(ROOT, file)}`);
}

console.log(`bumping version -> ${arg}`);

// 1. package.json — targeted text replace on the "version" line ONLY.
//    A JSON.parse/stringify round-trip would silently re-encode unrelated
//    escape sequences elsewhere in the file, so we never do one.
//    If the version already matches, the replace is a no-op and edit() skips.
edit(PKG, (s) => s.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, `$1${arg}$2`));

// 2. installer/installer.nsi — both the display version and the 4-part file version
edit(NSI, (s) => {
  let out = s.replace(/(!define\s+VERSION\s+")[^"]+(")/, `$1${arg}$2`);
  out = out.replace(/(VIProductVersion\s+")[^"]+(")/, `$1${arg}.0$2`);
  return out;
});

// 3. README-AR.md — ONLY the installer filename (`TradooS-Setup-x.y.z.exe`).
//    Deliberately narrow: the file also contains a changelog heading like
//    "الجديد في 1.1" which must never be rewritten by a version bump.
edit(README, (s) => s.replace(/(TradooS-Setup-)\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\.exe)/g,
  (_m, a, pre, ext) => `${a}${arg}${pre || ''}${ext}`));

if (!changed.length) {
  console.log('nothing to change — already at ' + arg);
} else {
  console.log(`\ndone. updated ${changed.length} file(s).`);
}
