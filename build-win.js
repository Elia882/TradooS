'use strict';
/**
 * build-win.js — stage a packaged Windows app into out/TradooS-win32-x64.
 *
 * Invoked by:
 *   npm run build:win   ->  node build-win.js && electron-builder --win --x64 --prepackaged out/TradooS-win32-x64
 *   installer/build-installer.sh -> node build-win.js && makensis installer.nsi
 *
 * What it produces (both consumers depend on this exact layout):
 *   out/TradooS-win32-x64/
 *     TradooS.exe
 *     resources/
 *       app.asar            (src/**, package.json, production node_modules)
 *       mt5_bridge/         <- must live OUTSIDE the asar: Python reads it
 *       icon.ico            <- referenced by installer.nsi ($INSTDIR\resources\icon.ico)
 *
 * @electron/packager is used instead of electron-builder for this step so the
 * staging run stays fast and does not re-resolve the whole dependency tree.
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const OUT = path.join(ROOT, 'out');
const APP_DIR = path.join(OUT, `${pkg.productName || pkg.name}-win32-x64`);
const RES = path.join(APP_DIR, 'resources');

function die(msg, err) {
  console.error('\n[build:win] FAILED — ' + msg);
  if (err) console.error(err && err.stack ? err.stack : err);
  process.exit(1);
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, ent.name);
    const d = path.join(to, ent.name);
    if (ent.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function main() {
  console.log(`[build:win] ${pkg.productName} v${pkg.version} -> ${path.relative(ROOT, APP_DIR)}`);

  // --- 1. stage the Electron app ------------------------------------------
  let packager;
  try {
    packager = require('@electron/packager');
  } catch (e) {
    die('cannot load @electron/packager — run "npm install" first', e);
  }
  if (typeof packager !== 'function') packager = packager.default; // dual CJS/ESM export
  if (typeof packager !== 'function') die('@electron/packager has no callable export');

  let appPaths;
  try {
    appPaths = await packager({
      dir: ROOT,
      name: pkg.productName || pkg.name,
      appVersion: pkg.version,
      platform: 'win32',
      arch: 'x64',
      out: OUT,
      overwrite: true,
      asar: true,
      prune: true,                       // drop devDependencies from the bundle
      icon: path.join(ROOT, 'assets', 'icon.ico'),
      appCopyright: pkg.author || pkg.productName,
      // Everything below is build/dev-only and must not ship.
      ignore: [
        /^\/out(\/|$)/,
        /^\/dist(\/|$)/,
        /^\/installer(\/|$)/,
        /^\/test(\/|$)/,
        /^\/scripts(\/|$)/,
        /^\/docs(\/|$)/,
        /^\/\.git(\/|$)/,
        /^\/node_modules\/\.bin(\/|$)/,
        /^\/(?:PLAN\.md|README(?:-AR)?\.md|NOTICE\.txt|build-win\.js|package-lock\.json)$/,
      ],
    });
  } catch (e) {
    die('electron packager failed', e);
  }

  const staged = appPaths && appPaths[0];
  if (!staged || !fs.existsSync(path.join(staged, 'TradooS.exe'))) {
    die('packaging did not produce TradooS.exe (got: ' + JSON.stringify(appPaths) + ')');
  }
  if (path.resolve(staged) !== path.resolve(APP_DIR)) {
    // packager derived a different folder name — normalise it so the
    // downstream --prepackaged / installer.nsi paths keep working.
    fs.rmSync(APP_DIR, { recursive: true, force: true });
    fs.renameSync(staged, APP_DIR);
  }
  console.log(`[build:win] staged ${path.relative(ROOT, APP_DIR)}`);

  // --- 2. mt5_bridge must be a real directory outside the asar -------------
  const bridgeSrc = path.join(ROOT, 'mt5_bridge');
  if (!fs.existsSync(path.join(bridgeSrc, 'bridge.py'))) {
    die('mt5_bridge/bridge.py is missing — the MT5 integration would be broken');
  }
  const bridgeDst = path.join(RES, 'mt5_bridge');
  fs.rmSync(bridgeDst, { recursive: true, force: true });
  copyDir(bridgeSrc, bridgeDst);
  console.log('[build:win] copied mt5_bridge/ -> resources/mt5_bridge');

  // --- 3. icon.ico for installer.nsi shortcuts ----------------------------
  const icoSrc = path.join(ROOT, 'assets', 'icon.ico');
  if (fs.existsSync(icoSrc)) {
    fs.copyFileSync(icoSrc, path.join(RES, 'icon.ico'));
    console.log('[build:win] copied assets/icon.ico -> resources/icon.ico');
  } else {
    console.warn('[build:win] WARNING: assets/icon.ico missing — shortcuts will have no icon');
  }

  const size = fs.statSync(path.join(APP_DIR, 'TradooS.exe')).size;
  console.log(`[build:win] done. TradooS.exe ${(size / 1024 / 1024).toFixed(1)} MB`);
}

main().catch((e) => die('unexpected error', e));
