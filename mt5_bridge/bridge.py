"""
TradooS <-> MetaTrader 5 bridge.

Started automatically by TradooS. Reads its config (token, port, optional
login) from stdin, connects to the MT5 terminal installed on this PC with the
official MetaTrader5 Python package, and serves a tiny JSON API on 127.0.0.1.

Requirements (once):  py -m pip install MetaTrader5
"""
import json
import sys
import time
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

try:
    import MetaTrader5 as mt5
except ImportError:
    sys.stderr.write("MetaTrader5 package not installed. Run: py -m pip install MetaTrader5\n")
    sys.exit(2)

CFG = json.loads(sys.stdin.readline() or "{}")
TOKEN = CFG.get("token") or ""
PORT = int(CFG.get("port") or 18765)

TF = {
    "1m": mt5.TIMEFRAME_M1, "3m": mt5.TIMEFRAME_M3, "5m": mt5.TIMEFRAME_M5,
    "15m": mt5.TIMEFRAME_M15, "30m": mt5.TIMEFRAME_M30, "1h": mt5.TIMEFRAME_H1,
    "2h": mt5.TIMEFRAME_H2, "4h": mt5.TIMEFRAME_H4, "6h": mt5.TIMEFRAME_H6,
    "12h": mt5.TIMEFRAME_H12, "1D": mt5.TIMEFRAME_D1, "1W": mt5.TIMEFRAME_W1,
    "1M": mt5.TIMEFRAME_MN1,
}


def init():
    kw = {}
    if CFG.get("path"):
        kw["path"] = CFG["path"]
    if CFG.get("login"):
        kw["login"] = int(CFG["login"])
        if CFG.get("password"):
            kw["password"] = CFG["password"]
        if CFG.get("server"):
            kw["server"] = CFG["server"]
    ok = mt5.initialize(**kw)
    CFG["password"] = None  # forget it as soon as possible
    if not ok:
        sys.stderr.write("MT5 initialize failed: %s\n" % (mt5.last_error(),))
        sys.exit(3)


def server_offset():
    """MT5 times are in broker server time; estimate offset to UTC from last tick."""
    try:
        t = mt5.symbol_info_tick("EURUSD") or mt5.symbol_info_tick("XAUUSD")
        if t:
            return round((t.time - time.time()) / 1800) * 1800
    except Exception:
        pass
    return 0


def ensure_symbol(sym):
    info = mt5.symbol_info(sym)
    if info is None:
        raise ValueError("UNKNOWN_SYMBOL " + sym)
    if not info.visible:
        mt5.symbol_select(sym, True)
    return info


def rates(q):
    sym = q["symbol"][0]
    tf = TF.get(q.get("tf", ["1m"])[0], mt5.TIMEFRAME_M1)
    count = min(int(q.get("count", ["500"])[0]), 5000)
    ensure_symbol(sym)
    off = server_offset()
    if "to" in q:
        to = int(q["to"][0]) + off
        from datetime import datetime, timezone
        data = mt5.copy_rates_from(sym, tf, datetime.fromtimestamp(to, tz=timezone.utc), count)
    else:
        data = mt5.copy_rates_from_pos(sym, tf, 0, count)
    if data is None:
        raise ValueError("NO_DATA %s" % (mt5.last_error(),))
    return [
        {"time": int(r["time"]) - off, "open": float(r["open"]), "high": float(r["high"]),
         "low": float(r["low"]), "close": float(r["close"]), "volume": int(r["tick_volume"])}
        for r in data
    ]


def tick(q):
    sym = q["symbol"][0]
    ensure_symbol(sym)
    t = mt5.symbol_info_tick(sym)
    return {"bid": t.bid, "ask": t.ask, "last": t.last or t.bid, "time": int(t.time) - server_offset()}


def account():
    a = mt5.account_info()
    if a is None:
        raise ValueError("NO_ACCOUNT")
    return {"currency": a.currency, "balance": a.balance, "equity": a.equity, "margin": a.margin,
            "free": a.margin_free, "pl": a.profit, "leverage": a.leverage, "server": a.server, "name": a.name}


def positions():
    out = []
    for p in mt5.positions_get() or []:
        out.append({"id": p.ticket, "symbol": p.symbol, "side": "buy" if p.type == 0 else "sell",
                    "amount": p.volume, "price": p.price_open, "pl": p.profit,
                    "sl": p.sl or None, "tp": p.tp or None})
    return out


def orders():
    names = {2: "limit", 3: "limit", 4: "stop", 5: "stop"}
    out = []
    for o in mt5.orders_get() or []:
        out.append({"id": o.ticket, "symbol": o.symbol, "side": "buy" if o.type in (0, 2, 4) else "sell",
                    "type": names.get(o.type, "pending"), "amount": o.volume_current, "price": o.price_open,
                    "sl": o.sl or None, "tp": o.tp or None})
    return out


def filling(info):
    fm = info.filling_mode
    if fm & 1:
        return mt5.ORDER_FILLING_FOK
    if fm & 2:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def send(req):
    r = mt5.order_send(req)
    if r is None:
        raise ValueError("ORDER_FAILED %s" % (mt5.last_error(),))
    if r.retcode not in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_PLACED, mt5.TRADE_RETCODE_DONE_PARTIAL):
        raise ValueError("REJECTED %s %s" % (r.retcode, r.comment))
    return {"ok": True, "id": r.order or r.deal}


def place(b):
    sym = b["symbol"]
    info = ensure_symbol(sym)
    side = b["side"]
    t = mt5.symbol_info_tick(sym)
    vol = float(b["amount"])
    req = {"symbol": sym, "volume": vol, "deviation": 20, "magic": 770077, "comment": "TradooS",
           "type_time": mt5.ORDER_TIME_GTC, "type_filling": filling(info)}
    if b.get("sl"):
        req["sl"] = float(b["sl"])
    if b.get("tp"):
        req["tp"] = float(b["tp"])
    if b["type"] == "market":
        req.update(action=mt5.TRADE_ACTION_DEAL, type=mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL,
                   price=t.ask if side == "buy" else t.bid)
    else:
        price = float(b["price"])
        if b["type"] == "limit":
            ot = mt5.ORDER_TYPE_BUY_LIMIT if side == "buy" else mt5.ORDER_TYPE_SELL_LIMIT
        else:
            ot = mt5.ORDER_TYPE_BUY_STOP if side == "buy" else mt5.ORDER_TYPE_SELL_STOP
        req.update(action=mt5.TRADE_ACTION_PENDING, type=ot, price=price, type_filling=mt5.ORDER_FILLING_RETURN)
    return send(req)


def close(b):
    ticket = int(b["ticket"])
    ps = mt5.positions_get(ticket=ticket)
    if not ps:
        raise ValueError("NO_POSITION")
    p = ps[0]
    info = ensure_symbol(p.symbol)
    t = mt5.symbol_info_tick(p.symbol)
    vol = float(b.get("volume") or p.volume)
    req = {"action": mt5.TRADE_ACTION_DEAL, "symbol": p.symbol, "volume": vol, "position": ticket,
           "type": mt5.ORDER_TYPE_SELL if p.type == 0 else mt5.ORDER_TYPE_BUY,
           "price": t.bid if p.type == 0 else t.ask, "deviation": 20, "magic": 770077,
           "comment": "TradooS close", "type_time": mt5.ORDER_TIME_GTC, "type_filling": filling(info)}
    return send(req)


def modify(b):
    ticket = int(b["ticket"])
    ps = mt5.positions_get(ticket=ticket)
    if ps:
        p = ps[0]
        return send({"action": mt5.TRADE_ACTION_SLTP, "position": ticket, "symbol": p.symbol,
                     "sl": float(b.get("sl") or 0), "tp": float(b.get("tp") or 0)})
    os_ = mt5.orders_get(ticket=ticket)
    if os_:
        if b.get("price"):
            pass
        o = os_[0]
        return send({"action": mt5.TRADE_ACTION_MODIFY, "order": ticket, "price": float(b.get("price") or o.price_open),
                     "sl": float(b.get("sl") or 0), "tp": float(b.get("tp") or 0), "type_time": mt5.ORDER_TIME_GTC})
    raise ValueError("NOT_FOUND")


def cancel(b):
    return send({"action": mt5.TRADE_ACTION_REMOVE, "order": int(b["ticket"])})


def symbols():
    return [s.name for s in (mt5.symbols_get() or [])]


_resolved = {}
ALIASES = {"XAUUSD": ["GOLD", "XAUUSD"], "XAGUSD": ["SILVER", "XAGUSD"], "US30": ["DJ30", "US30", "WS30", "DOW"], "NAS100": ["USTEC", "NAS100", "NDX100", "US100"], "SPX500": ["US500", "SPX500", "SP500"], "WTIUSD": ["USOIL", "WTI", "XTIUSD", "CL"], "BCOUSD": ["UKOIL", "BRENT", "XBRUSD"]}


def resolve(q):
    """Map a generic symbol (EURUSD, XAUUSD) to this broker's real name (EURUSDm, GOLD, EURUSD.r ...)."""
    want = q["symbol"][0].upper()
    if want in _resolved:
        return _resolved[want]
    names = [s.name for s in (mt5.symbols_get() or [])]
    upper = {n.upper(): n for n in names}
    cands = [want] + ALIASES.get(want, [])
    best = None
    for c in cands:
        if c in upper:
            best = upper[c]; break
    if not best:
        for c in cands:
            hits = sorted([n for n in names if n.upper().startswith(c)], key=len)
            if hits:
                best = hits[0]; break
    if not best:
        raise ValueError("UNKNOWN_SYMBOL " + want)
    _resolved[want] = best
    return best


def info(q):
    sym = q["symbol"][0]
    i = ensure_symbol(sym)
    return {"symbol": i.name, "digits": i.digits, "point": i.point, "contract": i.trade_contract_size,
            "tick_value": i.trade_tick_value, "tick_size": i.trade_tick_size, "vol_min": i.volume_min,
            "vol_step": i.volume_step, "vol_max": i.volume_max, "stops_level": i.trade_stops_level,
            "currency_profit": i.currency_profit}


def ticks(q):
    """1-second OHLC bars built from real ticks (for second timeframes)."""
    sym = q["symbol"][0]
    secs = min(int(q.get("seconds", ["3600"])[0]), 6 * 3600)
    ensure_symbol(sym)
    off = server_offset()
    from datetime import datetime, timezone
    end = int(q["to"][0]) + off if "to" in q else int(time.time()) + off + 5
    data = mt5.copy_ticks_range(sym, datetime.fromtimestamp(end - secs, tz=timezone.utc), datetime.fromtimestamp(end, tz=timezone.utc), mt5.COPY_TICKS_INFO)
    bars = []
    if data is None:
        return bars
    cur = None
    for t in data:
        px = float(t["bid"]) or float(t["last"])
        if not px:
            continue
        sec = int(t["time"]) - off
        if cur is None or sec != cur["time"]:
            if cur:
                bars.append(cur)
            cur = {"time": sec, "open": px, "high": px, "low": px, "close": px, "volume": 1}
        else:
            cur["high"] = max(cur["high"], px); cur["low"] = min(cur["low"], px); cur["close"] = px; cur["volume"] += 1
    if cur:
        bars.append(cur)
    return bars


def deals(q):
    """Closed/opened deals since `from` (unix sec) with the reason (SL / TP / manual)."""
    from datetime import datetime, timezone
    off = server_offset()
    frm = int(q.get("from", [str(int(time.time()) - 3600)])[0]) + off
    ds = mt5.history_deals_get(datetime.fromtimestamp(frm, tz=timezone.utc), datetime.fromtimestamp(int(time.time()) + off + 60, tz=timezone.utc)) or []
    reasons = {3: "sl", 4: "sl", 5: "tp", 6: "so"}
    out = []
    for d in ds:
        out.append({"id": d.ticket, "order": d.order, "position": d.position_id, "symbol": d.symbol, "time": int(d.time) - off,
                    "entry": {0: "in", 1: "out", 2: "inout", 3: "out_by"}.get(d.entry, "?"),
                    "side": "buy" if d.type == 0 else "sell" if d.type == 1 else "other", "volume": d.volume, "price": d.price,
                    "profit": d.profit, "reason": reasons.get(d.reason, "client"), "comment": d.comment})
    return out


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _auth(self):
        return hmac.compare_digest(self.headers.get("X-Token", ""), TOKEN)

    def _send(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _run(self, fn):
        if not self._auth():
            return self._send(403, {"error": "FORBIDDEN"})
        try:
            self._send(200, {"result": fn()})
        except Exception as e:  # noqa
            self._send(400, {"error": str(e)})

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        routes = {
            "/status": lambda: {"ok": True, "terminal": mt5.terminal_info()._asdict() if mt5.terminal_info() else None},
            "/rates": lambda: rates(q), "/tick": lambda: tick(q), "/account": account,
            "/positions": positions, "/orders": orders, "/symbols": symbols,
            "/resolve": lambda: resolve(q), "/info": lambda: info(q), "/ticks": lambda: ticks(q), "/deals": lambda: deals(q),
        }
        fn = routes.get(u.path)
        if not fn:
            return self._send(404, {"error": "NOT_FOUND"})
        self._run(fn)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        routes = {"/order": place, "/close": close, "/modify": modify, "/cancel": cancel}
        fn = routes.get(urlparse(self.path).path)
        if not fn:
            return self._send(404, {"error": "NOT_FOUND"})
        self._run(lambda: fn(body))


if __name__ == "__main__":
    init()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    print("TradooS MT5 bridge ready on 127.0.0.1:%d" % PORT, flush=True)
    try:
        srv.serve_forever()
    finally:
        mt5.shutdown()
