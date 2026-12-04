/**
 * Renderer bundle entry (esbuild: --format=iife).
 *
 * Everything reachable from the browser is exposed on `TDS.core`, preserving
 * the app's existing `window.TDS` contract (index.html still loads classic,
 * non-module scripts and `sandbox: true` rules out require()/import in the
 * renderer).
 *
 * Node tests import the leaf modules directly instead of this file, so the
 * DOM/global touch below never runs under Node.
 *
 *   npm run build:core    -> src/renderer/js/core.js
 *   npm run watch:core    -> rebuild on change
 */

import * as candles from './data/normalizer.js';
import * as rateLimit from './data/rateLimit.js';
import * as registry from './data/registry.js';
import * as candleStore from './data/candleStore.js';
import * as quality from './data/quality.js';
import * as riskEngine from './risk/riskEngine.js';
import * as backtest from './strategies/backtest.js';
import { createBinanceProvider } from './data/providers/binance.js';
import { createOkxProvider } from './data/providers/okx.js';
import { createYahooProvider } from './data/providers/yahoo.js';
import { createStooqProvider } from './data/providers/stooq.js';
import { createIpcProvider } from './data/providers/ipcProvider.js';

const providers = {
  createBinanceProvider,
  createOkxProvider,
  createYahooProvider,
  createStooqProvider,
  createIpcProvider,
};

const root = typeof window !== 'undefined'
  ? window
  : (typeof globalThis !== 'undefined' ? globalThis : null);

if (root) {
  root.TDS = root.TDS || {};
  root.TDS.core = root.TDS.core || {};
  Object.assign(root.TDS.core, {
    candles,
    rateLimit,
    registry,
    candleStore,
    quality,
    riskEngine,
    backtest,
    providers,
  });
}

export {
  candles,
  rateLimit,
  registry,
  candleStore,
  quality,
  riskEngine,
  backtest,
  providers,
  createBinanceProvider,
  createOkxProvider,
  createYahooProvider,
  createStooqProvider,
  createIpcProvider,
};
