/**
 * Mandatory pre-trade Risk Engine + Audit Log (pure ESM, no DOM/Electron).
 *
 * Every live or paper order passes through `evaluate(order, state)` before execution.
 */

const DEFAULT_LIMITS = {
  maxSize: 10,              // max units / lots per order
  maxDailyLoss: 500,        // max realized+unrealized daily loss (positive number)
  maxOpenTrades: 5,         // max concurrent open positions
  maxSpreadPct: 0.5,        // max bid-ask spread in % of mid price
  requireFinalCandle: true, // reject signals from unclosed bars (final !== true)
  maxAuditEntries: 500,
};

/**
 * @param {Partial<typeof DEFAULT_LIMITS> & { now?: () => number }} [opts]
 */
export function createRiskEngine(opts = {}) {
  const limits = { ...DEFAULT_LIMITS, ...opts };
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  let killSwitch = !!opts.killSwitch;
  const auditLog = [];

  function record(allowed, reason, order) {
    const entry = {
      time: now(),
      allowed,
      reason: reason || 'OK',
      symbol: order && order.symbol ? String(order.symbol) : '',
      side: order && order.side ? String(order.side) : '',
      size: order && Number.isFinite(Number(order.size)) ? Number(order.size) : 0,
      paper: !!(order && order.paper),
    };
    auditLog.push(entry);
    if (auditLog.length > limits.maxAuditEntries) {
      auditLog.splice(0, auditLog.length - limits.maxAuditEntries);
    }
    return entry;
  }

  function reject(reason, order) {
    const entry = record(false, reason, order);
    return { allowed: false, reason, entry };
  }

  return {
    getLimits() { return { ...limits }; },
    isKilled() { return killSwitch; },
    setKillSwitch(active) {
      killSwitch = !!active;
      record(!killSwitch, killSwitch ? 'KILL_SWITCH_ON' : 'KILL_SWITCH_OFF', null);
      return killSwitch;
    },
    getAuditLog(limit = 100) {
      return auditLog.slice(-Math.max(1, limit));
    },
    clearAuditLog() { auditLog.length = 0; },

    /**
     * Evaluate whether an order may be sent.
     * @param {{ symbol:string, side:'buy'|'sell', size:number, reduceOnly?:boolean, paper?:boolean }} order
     * @param {{
     *   dailyLoss?: number,      // positive loss amount today
     *   openTrades?: number,
     *   stale?: boolean,
     *   spreadPct?: number,
     *   candle?: { final?: boolean },
     * }} [state]
     */
    evaluate(order, state = {}) {
      if (!order || !order.symbol) return reject('INVALID_ORDER', order);

      const size = Number(order.size);
      if (!Number.isFinite(size) || size <= 0) return reject('INVALID_SIZE', order);

      if (killSwitch && !order.reduceOnly) return reject('KILL_SWITCH_ACTIVE', order);
      if (state.stale === true) return reject('STALE_DATA', order);

      if (limits.requireFinalCandle && state.candle && state.candle.final !== true && !order.reduceOnly) {
        return reject('UNCLOSED_CANDLE', order);
      }

      if (Number.isFinite(state.spreadPct) && state.spreadPct > limits.maxSpreadPct && !order.reduceOnly) {
        return reject('SPREAD_TOO_HIGH', order);
      }

      if (size > limits.maxSize && !order.reduceOnly) {
        return reject('MAX_SIZE_EXCEEDED', order);
      }

      if (!order.reduceOnly) {
        const dailyLoss = Number(state.dailyLoss || 0);
        if (Number.isFinite(dailyLoss) && dailyLoss >= limits.maxDailyLoss) {
          return reject('DAILY_LOSS_LIMIT', order);
        }

        const openTrades = Number(state.openTrades || 0);
        if (Number.isFinite(openTrades) && openTrades >= limits.maxOpenTrades) {
          return reject('MAX_OPEN_TRADES', order);
        }
      }

      const entry = record(true, 'OK', order);
      return { allowed: true, reason: 'OK', entry };
    },
  };
}
