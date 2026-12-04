/**
 * Pure ESM Backtest Engine (no DOM, no network, no look-ahead).
 *
 * Signal function `onBar(bar, index, history)` is evaluated ONLY on closed bars
 * (`bar.final !== false`). Signals execute at the NEXT bar's open price to
 * prevent look-ahead bias.
 */

/**
 * @param {Array<object>} bars - ascending canonical candles
 * @param {(bar:object, i:number, bars:Array<object>) => ('buy'|'sell'|'close'|null|undefined)} onBar
 * @param {{
 *   initialCapital?: number,
 *   size?: number,
 *   commissionPct?: number,   // per side in % (e.g. 0.1 = 0.1%)
 *   slippageBps?: number,     // per side in bps (1 bps = 0.01%)
 * }} [opts]
 */
export function runBacktest(bars, onBar, opts = {}) {
  if (!Array.isArray(bars) || typeof onBar !== 'function') {
    throw new Error('BAD_BACKTEST_ARGS: bars array and onBar function are required');
  }

  const initialCapital = opts.initialCapital > 0 ? opts.initialCapital : 10000;
  const size = opts.size > 0 ? opts.size : 1;
  const commRate = Math.max(0, opts.commissionPct || 0) / 100;
  const slipRate = Math.max(0, opts.slippageBps || 0) / 10000;

  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  let pos = null; // { side: 'buy'|'sell', entryPrice, entryTime, size }
  let pendingSignal = null;
  const trades = [];

  const applySlip = (price, side, isEntry) => {
    const dir = (side === 'buy') === isEntry ? 1 : -1;
    return price * (1 + dir * slipRate);
  };

  const closePos = (exitBar, reason) => {
    if (!pos) return;
    const exitPrice = applySlip(exitBar.open, pos.side, false);
    const gross = pos.side === 'buy'
      ? (exitPrice - pos.entryPrice) * pos.size
      : (pos.entryPrice - exitPrice) * pos.size;
    const fee = (pos.entryPrice + exitPrice) * pos.size * commRate;
    const pnl = gross - fee;
    equity += pnl;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    if (dd > maxDrawdown) maxDrawdown = dd;
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    trades.push({
      side: pos.side,
      entryTime: pos.entryTime,
      exitTime: exitBar.time,
      entryPrice: pos.entryPrice,
      exitPrice,
      size: pos.size,
      pnl,
      reason,
    });
    pos = null;
  };

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    if (!bar || bar.final === false) continue;

    // Execute signal generated on the previous closed bar at this bar's open
    if (pendingSignal) {
      if (pendingSignal === 'close' && pos) {
        closePos(bar, 'signal');
      } else if (pendingSignal === 'buy' || pendingSignal === 'sell') {
        if (pos && pos.side !== pendingSignal) closePos(bar, 'reverse');
        if (!pos) {
          pos = {
            side: pendingSignal,
            entryPrice: applySlip(bar.open, pendingSignal, true),
            entryTime: bar.time,
            size,
          };
        }
      }
      pendingSignal = null;
    }

    // Only schedule next-bar execution if there is a following closed bar
    const sig = onBar(bar, i, bars);
    if (sig === 'buy' || sig === 'sell' || sig === 'close') {
      pendingSignal = sig;
    }
  }

  // Close any open position at the last closed bar's close
  const lastClosed = [...bars].reverse().find((b) => b && b.final !== false);
  if (pos && lastClosed) {
    closePos({ open: lastClosed.close, time: lastClosed.time }, 'eod');
  }

  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  for (const t of trades) {
    if (t.pnl >= 0) { wins++; grossProfit += t.pnl; }
    else { losses++; grossLoss += Math.abs(t.pnl); }
  }

  const totalTrades = trades.length;
  const netProfit = equity - initialCapital;
  const winRate = totalTrades > 0 ? wins / totalTrades : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : 0);
  const expectancy = totalTrades > 0 ? netProfit / totalTrades : 0;

  return {
    initialCapital,
    finalEquity: equity,
    netProfit,
    totalTrades,
    wins,
    losses,
    winRate,
    grossProfit,
    grossLoss,
    profitFactor,
    maxDrawdown,
    maxDrawdownPct,
    expectancy,
    trades,
  };
}
