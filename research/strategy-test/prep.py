"""Turn raw downloads into one clean format: base bars with bid and ask sides, and signal bars built from them."""
import numpy as np, pandas as pd

NY = "America/New_York"
FLAT = 16 * 60 + 55                      # every trade is closed by 16:55 New York, before the daily break
LAST_ENTRY = 16 * 60 + 30
# All-in costs of a normal retail CFD account, in price units: full spread, slippage on each market or stop fill.
COST = {"GOLD": (0.30, 0.05), "US500": (0.50, 0.05), "US100": (1.50, 0.25)}

class Base: pass

def clean_spikes(d, sec):
    """Remove single bad prints: an open/high/low far outside everything around it that the close does not confirm."""
    o, h, l, c = (d[k].to_numpy(float).copy() for k in "ohlc")
    rng = pd.Series(h - l).rolling(200, min_periods=20).median().bfill().to_numpy()
    pc = np.r_[c[0], c[:-1]]; n = 0
    for i in range(1, len(c)):
        lim = max(12 * rng[i], 0.004 * c[i])
        top, bot = max(pc[i], c[i]), min(pc[i], c[i])
        if abs(o[i] - pc[i]) > lim and abs(o[i] - c[i]) > lim and abs(c[i] - pc[i]) < 0.35 * abs(o[i] - pc[i]):
            bad = o[i]; o[i] = pc[i]; n += 1
            if h[i] >= bad > top: h[i] = max(top, o[i])
            if l[i] <= bad < bot: l[i] = min(bot, o[i])
    d = d.copy(); d["o"], d["h"], d["l"], d["c"] = o, np.maximum.reduce([h, o, c]), np.minimum.reduce([l, o, c]), c
    return d, n

def make_base(d, sec, market, ask=None, cost=None, gold_days=None):
    """d: t,o,h,l,c,v (UTC seconds). `ask`: same columns for the ask side; otherwise a fixed spread is applied."""
    sp, slip = cost or COST[market]
    ts = pd.to_datetime(d.t, unit="s", utc=True).dt.tz_convert(NY)
    mod = (ts.dt.hour * 60 + ts.dt.minute).to_numpy(); wd = ts.dt.dayofweek.to_numpy()
    day = (ts + pd.Timedelta(hours=6)).dt.tz_localize(None).dt.normalize()           # trading day rolls at 18:00 New York
    keep = ~((mod >= 1020) & (mod < 1080)) & ~((wd == 5) | ((wd == 4) & (mod >= 1020)) | ((wd == 6) & (mod < 1080)))
    if gold_days is not None: keep &= day.isin(gold_days).to_numpy()
    b = Base(); b.market, b.sec, b.slip, b.spread = market, sec, slip, sp
    b.t = d.t.to_numpy("i8")[keep]; b.mod = mod[keep].astype("i4"); b.v = d.v.to_numpy(float)[keep]
    b.o, b.h, b.l, b.c = (d[k].to_numpy(float)[keep] for k in "ohlc")               # chart prices (used for signals)
    if ask is None:
        b.bo, b.bh, b.bl, b.bc = (x - sp / 2 for x in (b.o, b.h, b.l, b.c)); b.ao, b.ah, b.al, b.ac = (x + sp / 2 for x in (b.o, b.h, b.l, b.c))
    else:
        b.bo, b.bh, b.bl, b.bc = b.o, b.h, b.l, b.c; b.ao, b.ah, b.al, b.ac = (ask[k].to_numpy(float)[keep] for k in "ohlc")
    dn = day[keep].to_numpy().astype("datetime64[D]").astype("i8")
    b.sess = np.r_[0, np.cumsum(dn[1:] != dn[:-1])].astype("i4"); b.date = dn
    b.sm = ((b.mod - 1080) % 1440).astype("i4")                                       # minutes since 18:00
    # last base bar a position may still be open in
    ok = (b.sm + sec / 60 <= (FLAT - 1080) % 1440 + (5 if sec >= 3600 else 0)); n = len(b.t); last = np.full(n, -1, "i4"); cur = -1
    for i in range(n - 1, -1, -1):
        if i == n - 1 or b.sess[i] != b.sess[i + 1]: cur = -1
        if ok[i] and cur < 0: cur = i
        last[i] = cur if ok[i] else -1
    b.last = last
    return b

class Sig: pass

def make_sig(b, tf):
    """Aggregate base bars to `tf` seconds and find where a signal at each bar's close would be filled."""
    key = b.t // tf; cut = np.flatnonzero(np.r_[True, (key[1:] != key[:-1]) | (b.sess[1:] != b.sess[:-1])]); end = np.r_[cut[1:], len(key)]
    s = Sig(); s.tf, s.market, s.base = tf, b.market, b
    s.t = key[cut] * tf; s.o = b.o[cut]; s.c = b.c[end - 1]
    s.h, s.l, s.v = np.maximum.reduceat(b.h, cut), np.minimum.reduceat(b.l, cut), np.add.reduceat(b.v, cut)
    s.sess = b.sess[cut]; s.date = b.date[cut]; s.a, s.z = cut.astype("i4"), (end - 1).astype("i4")
    off = (s.t - b.t[cut]) // 60                                                      # bar start may precede its first base bar
    s.sm = b.sm[cut] + off.astype("i4"); s.mod = (s.sm + 1080) % 1440
    s.endsm = s.sm + tf // 60                                                         # minute (since 18:00) at which the bar closes
    e = end.copy(); nb = len(b.t); e[e >= nb] = nb - 1
    good = (end < nb) & (b.sess[e] == s.sess) & (b.t[e] - (s.t + tf) <= max(b.sec, 120)) & (b.t[e] >= s.t + tf) & (b.last[e] >= 0)
    if b.sec < 3600: good &= b.sm[e] <= (LAST_ENTRY - 1080) % 1440
    s.e = np.where(good, e, -1).astype("i4")
    return s
