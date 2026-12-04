# TradooS

> **TradooS — the Future is yours.** A desktop charting, technical analysis, and multi-broker trading platform built with Electron, Lightweight Charts, and CCXT.

> 📖 **النسخة العربية:** راجع [README-AR.md](README-AR.md) لدليل التشغيل باللغة العربية.

---

## Features

### Charting & Workspace
- **Full-Screen Charting:** Auto-hiding floating sidebars (double-click an icon to pin).
- **Multi-Chart Layouts:** 1, 2, 3, 4, 6, or 8 charts with synchronized symbol, timeframe, and crosshair, plus save/load layout presets.
- **Detachable Tabs:** Open any chart tab in a separate window for multi-monitor setups.
- **All Timeframes:** Seconds (`1s`, `5s`, `10s`, `15s`, `30s`), standard intervals, and custom timeframes (e.g., `7m`, `3h`).
- **Themes & Localization:** Dark/Light mode and English / Arabic (`EN / ع`) UI switching.

### Drawing Tools
- **Lines & Channels:** Trendline, ray, extended line, arrow, horizontal line/ray, vertical line, and parallel channel.
- **Fibonacci:** Retracement and extension.
- **Shapes & Annotations:** Rectangle, circle, brush, text, measurement tool, and Long/Short position tools with R:R calculation.
- **Controls:** Magnet snap, lock, hide, right-click context menu (settings, clone, lock, line alert, delete), and double-click to edit.

### Watchlists
- **TradingView Compatible:** Import and export watchlists in TradingView `.txt` format (`###Section,BINANCE:BTCUSDT,...`).
- **Quick Populate:** One-click import of all active Binance or OKX Spot pairs.
- **Organization:** Multiple watchlists, collapsible sections, color tags, column sorting, and drag-and-drop reordering.

### Indicators & AI Analysis
- **Built-in Indicators:** MA, EMA, WMA, Hull, Bollinger Bands, VWAP, Supertrend, Ichimoku, Volume, RSI, MACD, Stochastic, ATR, CCI, ADX, OBV.
- **Custom JavaScript Indicators:** Built-in editor with starter templates (FVG, Engulfing, EMA Cross, RSI). Custom indicators run in an isolated sandbox with no access to your accounts or the internet.
- **AI Chart Analysis:** Draws potential market direction on-chart using Support & Resistance, Market Structure, Auto Fibonacci, Time Cycles, Gann Angles, and Elliott Waves.

### Multi-Source Data & Trading
- **Crypto Exchanges (via CCXT):** Binance, OKX, Bybit, Bitget, KuCoin, Gate, MEXC, HTX, Kraken, Coinbase, BingX, Bitfinex, Crypto.com.
- **Forex, Metals & Indices:** MetaTrader 5 (supports multiple brokers/terminals), OANDA, Twelve Data, Yahoo Finance, and Stooq.
- **Stocks (`STOCK:`):** Global equities (e.g., `AAPL`, `2222.SR`).
- **On-Chart Trading:** Quick `Sell | Lot | Buy` bar, Market/Limit/Stop orders, risk-percentage lot sizing, multiple Take Profit targets (price, R:R, or Fibonacci-based), trailing stop, draggable SL/TP lines (MT5 & OANDA), partial close (50%), and **Close All**.

---

## Security

- **Encrypted Vault:** API keys and credentials are encrypted with **AES-256-GCM** using keys derived via **Argon2id** (64 MB) through `hash-wasm`.
- **OS-Level Binding:** The vault file is wrapped with **Windows DPAPI**, preventing decryption if copied to another machine—even with the master password.
- **Strict Isolation:** Secrets never leave the protected process and are never exposed to the UI (only the last 4 characters are shown for identification).
- **Tamper & Brute-Force Protection:** Integrity verification rejects modified vault files, repeated wrong passwords are automatically throttled, and an auto-lock timer + wipe-all option are included.
- **Local MT5 Bridge:** Binds exclusively to `127.0.0.1` and authenticates every request with a fresh per-session random token.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| Type any letter | Symbol search |
| Type a number + `Enter` | Change timeframe (e.g., `15`) |
| `Ctrl+K` | Search |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo drawings |
| `Alt+T` | Trendline |
| `Alt+H` | Horizontal line |
| `Alt+F` | Fibonacci |
| `Alt+A` | New alert |
| `/` | Open indicators |
| `Delete` | Delete selected drawing |
| `Esc` | Return to cursor |

---

## Getting Started (Development)

### Prerequisites
- **Node.js** (LTS recommended) & **npm**
- **Windows** (for Windows DPAPI vault wrapping, NSIS/portable builds, and MetaTrader 5)
- **Python** *(optional, required only for MetaTrader 5 bridge)*:
  ```bash
  py -m pip install MetaTrader5
  ```

### Installation & Scripts
```bash
# Install dependencies
npm install

# Build core bundle and launch Electron
npm start

# Run test suite
npm test

# Watch core bundle during development
npm run watch:core
```

### Building for Windows
```bash
# Build NSIS installer (dist/TradooS-Setup-1.7.5.exe)
npm run dist

# Build portable executable
npm run dist:portable

# Package with custom Windows build script
npm run build:win
```

---

## Tech Stack

- **Desktop Runtime:** Electron `38.8.6`
- **Charting:** Lightweight Charts `5.3.0`
- **Exchange Connectivity:** CCXT `4.5.94`
- **Cryptography:** `hash-wasm` `4.13.0` (Argon2id) + Node `crypto` (AES-256-GCM) + Windows DPAPI
- **Bundler:** `esbuild`

---

## Notes & Disclaimer

- User data (settings, watchlists, drawings, encrypted vault) is stored locally in `%APPDATA%\TradooS`.
- Trading involves significant risk. Built-in indicators and AI analysis are analytical tools only and do not constitute financial advice.

## License

`UNLICENSED` — Private / Proprietary (`TradooS`).
