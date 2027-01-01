"""Dukascopy raw files -> one parquet per market -> base bars.
Bid candles exist for every day, ask candles for every ninth day: those give the spread pattern (time of day x volatility).
Usage: duka.py RAWDIR OUTDIR MARKET"""
import sys, os, lzma, glob, datetime as dt; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from concurrent.futures import ProcessPoolExecutor
import numpy as np, pandas as pd

REC = np.dtype([("s", ">i4"), ("o", ">i4"), ("c", ">i4"), ("l", ">i4"), ("h", ">i4"), ("v", ">f4")])
NAMES = {"GOLD": "XAUUSD", "US500": "USA500IDXUSD", "US100": "USATECHIDXUSD"}; NY = "America/New_York"
# today's retail cost in basis points of price: full spread, slippage per market or stop fill (the dollars of prep.COST at today's prices)
TODAY = {"GOLD": (0.30 / 3590 * 1e4, 0.05 / 3590 * 1e4), "US500": (0.50 / 7300 * 1e4, 0.05 / 7300 * 1e4), "US100": (1.50 / 27400 * 1e4, 0.25 / 27400 * 1e4)}

def read(p):
    raw = open(p, "rb").read(); return np.frombuffer(lzma.decompress(raw), REC) if raw else np.zeros(0, REC)

def day(p):
    d = dt.datetime.strptime(os.path.basename(p)[:8], "%Y%m%d").replace(tzinfo=dt.timezone.utc); t0 = int(d.timestamp())
    try: b = read(p)
    except Exception as e: return p, None
    b = b[b["v"] > 0]; o = {"t": t0 + b["s"].astype("i8"), **{k: b[k] / 1000.0 for k in "ohlc"}, "v": b["v"].astype("f8"), "a": np.full(len(b), np.nan)}; q = p.replace("_BID", "_ASK")
    if os.path.exists(q) and len(b):
        try: a = read(q); a = a[a["v"] > 0]; _, i, j = np.intersect1d(b["s"], a["s"], return_indices=True); o["a"][i] = a["c"][j] / 1000.0
        except Exception: pass
    return p, pd.DataFrame(o)

def build(raw, out, market):
    fs = sorted(glob.glob(f"{raw}/{NAMES[market]}/*_BID.bi5"))
    with ProcessPoolExecutor(2) as ex: res = list(ex.map(day, fs, chunksize=40))
    bad = [os.path.basename(p) for p, x in res if x is None]; d = pd.concat([x for _, x in res if x is not None and len(x)], ignore_index=True).sort_values("t").drop_duplicates("t").reset_index(drop=True)
    d.to_parquet(f"{out}/{market}.parquet"); y = pd.to_datetime(d.t, unit="s").dt.year; sp = d.a - d.c
    print(f"{market}: {len(d):,} minutes from {len(fs)} files, unreadable {len(bad)} {bad[:3]}"); print(pd.DataFrame({"minutes": y.value_counts().sort_index(), "days": pd.Series(d.t // 86400).groupby(y).nunique(), "median spread": sp.groupby(y).median().round(3), "95% spread": sp.groupby(y).quantile(.95).round(3), "first": d.c.groupby(y).first(), "last": d.c.groupby(y).last()}).to_string(), flush=True)

def spread_model(d):
    """Typical relative spread per quarter, and the factor by which it widens at each minute."""
    ts = pd.to_datetime(d.t, unit="s", utc=True).dt.tz_convert(NY); tod = ((ts.dt.hour * 60 + ts.dt.minute) // 15).to_numpy(); q = ts.dt.tz_localize(None).dt.to_period("Q"); rel = (d.a - d.c) / d.c; rel = rel.where(rel > 0)
    typ = rel.groupby(q).median(); typ = typ.reindex(pd.period_range(q.min(), q.max(), freq="Q")).interpolate(limit_direction="both"); ty = q.map(typ).to_numpy(float); ratio = rel.to_numpy() / ty
    f1 = pd.Series(ratio).groupby(tod).median().reindex(range(96)).interpolate(limit_direction="both").to_numpy(); r = ((d.h - d.l) / d.c); nrm = r.rolling(1380, min_periods=200).median().bfill(); z = np.clip(np.nan_to_num(np.log2(np.maximum(r / nrm, 0.25))), -2, 5); bin_ = np.round(z).astype(int)
    f2 = pd.Series(ratio / f1[tod]).groupby(bin_).median().reindex(range(-2, 6)).interpolate(limit_direction="both").to_numpy(); f2 = np.maximum.accumulate(f2)
    wide = np.clip(f1[tod] * f2[bin_ + 2], 0.5, 15); return ty, np.maximum(wide, np.r_[wide[0], wide[:-1]]), f1, f2                     # the entry also pays the spread quoted in the bar before

def load(out, market, since=None, until=None, mult=1.0, actual=False):
    """mult: cost multiplier. actual=True: that period's own spread instead of today's."""
    import prep
    d = pd.read_parquet(f"{out}/{market}.parquet"); ty, wide, _, _ = spread_model(d); mid = 1 + ty * np.minimum(wide, 6) / 2; m = pd.DataFrame({"t": d.t, "v": d.v, **{k: d[k] * mid for k in "ohlc"}}); m["h"] = m[["o", "h", "l", "c"]].max(axis=1); m["l"] = m[["o", "l", "c"]].min(axis=1)
    sb, sl = TODAY[market]; half = (0.5 * (ty * 1e4 if actual else sb) * wide + sl) * mult / 1e4; ok = np.ones(len(m), bool)
    if since: ok &= (m.t >= pd.Timestamp(since, tz="UTC").timestamp()).to_numpy()
    if until: ok &= (m.t < pd.Timestamp(until, tz="UTC").timestamp()).to_numpy()
    m, half = m[ok].reset_index(drop=True), half[ok]; m, n = prep.clean_spikes(m, 60); b = prep.make_base(m, 60, market, cost=(0.0, 0.0)); hs = half[np.isin(m.t.to_numpy(), b.t)]
    for k in "ohlc": x = getattr(b, k); setattr(b, "b" + k, x * (1 - hs)); setattr(b, "a" + k, x * (1 + hs))
    b.spikes, b.spread = n, np.nan; return b

if __name__ == "__main__": build(sys.argv[1], sys.argv[2], sys.argv[3])
