"""A stand-in for the real package, so the bridge can be tested off Windows. Server clock: New York + 7."""
import time, math, zoneinfo, datetime
import collections
TIMEFRAME_M1, TIMEFRAME_M5, TIMEFRAME_M15, TIMEFRAME_M30, TIMEFRAME_H1, TIMEFRAME_D1 = 1, 5, 15, 30, 60, 1440
Sym = collections.namedtuple("Sym", "name digits description visible")
Tick = collections.namedtuple("Tick", "bid ask last time time_msc")
Info = collections.namedtuple("Info", "name company")
SYMS = [Sym("XAUUSD.r", 2, "Gold vs US Dollar", True), Sym("XAUEUR.r", 2, "Gold vs Euro", True), Sym("XAUUSD_Z26", 2, "Gold Dec", False), Sym("USTEC", 1, "Nasdaq 100", True), Sym("US500.cash", 1, "S&P 500", True), Sym("EURUSD.r", 5, "Euro vs US Dollar", True), Sym("EURUSDmicro", 5, "micro", True), Sym("GBPUSD.r", 5, "Pound", False)]
PX = {"XAUUSD.r": 4312.0, "XAUEUR.r": 3680.0, "XAUUSD_Z26": 4330.0, "USTEC": 25480.0, "US500.cash": 6920.0, "EURUSD.r": 1.1742, "EURUSDmicro": 1.1742, "GBPUSD.r": 1.34}
NY = zoneinfo.ZoneInfo("America/New_York")
def server(t):
    return t + datetime.datetime.fromtimestamp(t, NY).utcoffset().total_seconds() + 7 * 3600
def price(s, t):
    return PX[s] * (1 + 0.004 * math.sin(t / 9000) + 0.001 * math.sin(t / 700))
def initialize(): return True
def shutdown(): pass
def last_error(): return (1, "Success")
def terminal_info(): return Info("Fake terminal", "Fake Broker Ltd")
def symbols_get(): return SYMS
def symbol_select(s, on): return s in PX
def symbol_info_tick(s):
    if s not in PX: return None
    t = time.time(); p = price(s, t); return Tick(p, p * 1.00005, 0.0, int(server(t)), int(server(t) * 1000))
def _rows(s, tf, end, n):
    step = tf * 60; first = int(end // step) * step; out = []
    for k in range(n - 1, -1, -1):
        t = first - k * step
        u = t - (server(time.time()) - time.time())
        o, c = price(s, u), price(s, min(u + step, time.time()))
        out.append(dict(time=t, open=o, high=max(o, c) * 1.0002, low=min(o, c) * 0.9998, close=c, tick_volume=100 + k % 50, real_volume=0))
    return out
def copy_rates_from_pos(s, tf, start, n): return _rows(s, tf, server(time.time()), n) if s in PX else None
def copy_rates_from(s, tf, end, n): return _rows(s, tf, end, n) if s in PX else None
import numpy as np
COPY_TICKS_ALL = 1
def copy_ticks_range(s, a, b, flags):
    if s not in PX: return None
    shift = server(time.time()) - time.time(); ts = np.arange(a, min(b, server(time.time())), 0.4)
    out = np.zeros(len(ts), dtype=[("time", "i8"), ("bid", "f8"), ("ask", "f8"), ("last", "f8"), ("time_msc", "i8")])
    out["time"] = ts.astype("i8"); out["bid"] = [price(s, x - shift) for x in ts]; out["time_msc"] = (ts * 1000).astype("i8")
    return out
