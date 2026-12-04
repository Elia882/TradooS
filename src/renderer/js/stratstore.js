'use strict';
/**
 * Lazy loader for the strategy library (strategies-data.js — ~940 KB / 416 entries).
 *
 * Why a script tag and not fetch():
 *   The renderer is served over file:// (see main.js `win.loadFile(...)`) with
 *   webSecurity:true, so fetch()/XHR of a sibling JSON file is blocked as a
 *   cross-origin file request. Injecting a <script src="js/strategies-data.js">
 *   is allowed by the page CSP (`script-src 'self'`) exactly like the 31
 *   parser-inserted scripts already are, and it just sets TDS.STRATS.
 *
 * Why not always load it at boot:
 *   TDS.STRATS is only read when a strategy indicator is actually rendered
 *   (strategies.js:10, chartview.js:635/641, indicators.js:278) or when the
 *   strategies tab of the indicators dialog is opened (ui.js:108/114).
 *   Every persisted source of those indicators lives in localStorage under the
 *   `tds.` prefix, and a strategy instance is the only place a `stratId` key
 *   appears — so we can tell up front whether the data is needed at all.
 *
 * Boot contract (app.js): `TDS.strats.boot()` is awaited BEFORE the Workspace is
 * constructed, so a restored chart can never render a strategy while
 * TDS.STRATS is still undefined.
 */
(function () {
  const SRC = 'js/strategies-data.js';
  const STRAT_KEY = '"stratId"'; // only ever present in persisted strategy instances
  let pending = null;            // in-flight promise (or null)
  let failed = 0;                // consecutive load failures (back-off guard)

  function have() {
    return Array.isArray(TDS.STRATS) && TDS.STRATS.length > 0;
  }

  /** Inject strategies-data.js once; resolves with TDS.STRATS. */
  function load() {
    if (have()) return Promise.resolve(TDS.STRATS);
    if (pending) return pending;
    if (failed >= 3) return Promise.reject(new Error('STRATS_LOAD_FAILED'));
    pending = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SRC;
      s.async = true;
      s.onload = () => {
        pending = null;
        if (have()) resolve(TDS.STRATS);
        else { failed++; reject(new Error('STRATS_EMPTY')); }
      };
      s.onerror = () => {
        pending = null;
        failed++;
        s.remove();
        reject(new Error('STRATS_LOAD_FAILED'));
      };
      (document.head || document.documentElement).appendChild(s);
    });
    return pending;
  }

  /** True when any persisted workspace/layout holds a strategy indicator. */
  function needed() {
    if (have()) return true;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.indexOf('tds.') !== 0) continue;
        const v = localStorage.getItem(k);
        if (v && v.indexOf(STRAT_KEY) > -1) return true;
      }
    } catch { /* private mode / storage disabled: fall back to loading */ }
    return false;
  }

  /**
   * Boot-time gate. Starts the download immediately (so it overlaps the vault
   * refresh and DOM build) and resolves once the data is usable — or right
   * away when nothing in this session will need it.
   */
  function boot() {
    if (!needed()) return Promise.resolve(false);
    return load().then(() => true).catch((e) => {
      console.warn('[strats] preload failed:', e.message);
      return false;
    });
  }

  /** For code that opens the strategies UI: guarantee data before rendering. */
  function ensure() {
    return have() ? Promise.resolve(TDS.STRATS) : load();
  }

  /** Count for the tab label — undefined-safe before the data arrives. */
  function count() {
    return have() ? String(TDS.STRATS.length) : '…';
  }

  TDS.strats = { have, load, needed, boot, ensure, count };
})();
