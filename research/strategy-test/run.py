"""Run the whole library x filters x exits on one dataset and one timeframe. Saves one big table of results."""
import sys, time, os, json; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from numba import njit, prange
import prep, signals, engine

@njit(cache=True)
def baseline(X, P, bucket, seg, nseg):
    """Result of entering on every bar: what the exit rule alone gives, without any strategy."""
    R = np.zeros((5, nseg, 4))
    for i in range(len(X)):
        if X[i] < 0: continue
        for j in range(2):
            r = R[bucket[i] if j else 0, seg[i]]; r[0] += 1; r[1] += P[i] > 0; r[2] += P[i]; r[3] += P[i] * P[i]
    return R

def segments(s, cuts):
    """Split by trading day. cuts: fractions of the sessions, or explicit dates."""
    if isinstance(cuts[0], str): edges = [int(np.datetime64(c, "D").astype("i8")) for c in cuts]; return np.searchsorted(edges, s.date, side="right").astype("i1")
    u = np.unique(s.date); edges = [u[int(len(u) * f)] for f in cuts]; return np.searchsorted(edges, s.date, side="right").astype("i1")

def run(b, tf, daily, cuts, out=None, lib=None, quiet=False):
    t = time.time(); s = prep.make_sig(b, tf); lib = lib or signals.library(s); t1, t2, bk = signals.context(s, daily)
    seg = segments(s, cuts); nseg = len(cuts) + 1; ptr, idx, sd = engine.sparse(lib); R, B, names = [], [], []
    for nm, XL, PL, XS, PS in engine.exits(s):
        R.append(engine.evaluate(ptr, idx, sd, s.e, t1, t2, bk, seg, nseg, XL, PL, XS, PS)); names.append(nm)
        B.append(np.stack([baseline(XL, PL, bk, seg, nseg), baseline(XS, PS, bk, seg, nseg)]))
    R = np.stack(R); B = np.stack(B)                                                 # exit, signal, inverted, trend filter, session, side, segment, stat
    meta = dict(market=b.market, tf=tf, exits=names, signals=[(f, n) for f, n, _ in lib], days=[int(len(np.unique(s.date[seg == g]))) for g in range(nseg)],
                start=str(np.datetime64(int(s.date[0]), "D")), end=str(np.datetime64(int(s.date[-1]), "D")), bars=len(s.c), atr_bps=float(np.nanmedian(signals.atr(s.h, s.l, s.c) / s.c) * 1e4), cost_bps=float((np.median(b.ao - b.bo) + b.slip) / np.median(s.c) * 1e4))
    if out: np.save(out + ".npy", R); np.save(out + "_base.npy", B); json.dump(meta, open(out + ".json", "w"))
    if not quiet: print(f"{os.path.basename(out or b.market)} {tf//60}m: {len(s.c)} bars, {R[...,0,0].size:,} backtests, {time.time()-t:.0f}s", flush=True)
    return R, B, meta

def daily_close(root, sym):
    d = pd.read_parquet(f"{root}/yahoo/{sym}_1d.parquet"); x = pd.Series(d.c.to_numpy(), pd.to_datetime(d.t, unit="s", utc=True).dt.tz_convert(prep.NY).dt.tz_localize(None).dt.normalize()); return x[~x.index.duplicated()]

def load(root, name):
    """Datasets by name -> base bars, daily closes, split points."""
    sym = {"GOLD": "GC", "US500": "ES", "US100": "NQ"}; kind, market = name.split("_"); dc = daily_close(root, sym[market])
    if kind in ("y5", "y1", "y60"):
        sec = {"y5": 300, "y1": 60, "y60": 3600}[kind]; raw, n = prep.clean_spikes(pd.read_parquet(f"{root}/yahoo/{sym[market]}_{sec//60}m.parquet"), sec)
        raw = raw[raw.t < raw.t.max()]                                               # the last row can be an unfinished bar
        if kind == "y60": raw = raw[(raw.t % 3600 == 0) & ~((raw.v == 0) & (raw.h == raw.l))].reset_index(drop=True)
        return prep.make_base(raw, sec, market), dc, (0.5, 0.75)
    tok = {"GOLD": "PAXGUSDT", "US500": "SPYBUSDT", "US100": "QQQBUSDT"}[market]; raw = pd.read_parquet(f"{root}/binance/{tok}_1m.parquet")
    lo, cuts = {"GOLD": ("2025-01-01", ("2026-01-01", "2026-07-01")), "US500": ("2026-07-08", (0.5, 0.75)), "US100": ("2026-07-01", (0.5, 0.75))}[market]
    raw = raw[(raw.t >= pd.Timestamp(lo, tz="UTC").timestamp()) & (raw.t < pd.Timestamp("2027-01-01", tz="UTC").timestamp())].reset_index(drop=True); raw, n = prep.clean_spikes(raw, 60)
    k = {"GOLD": 1.0, "US500": 1 / 10.09, "US100": 1 / 41.45}[market]; sp, sl = prep.COST[market]
    return prep.make_base(raw, 60, market, cost=(sp * k, sl * k), gold_days=dc.index), dc, cuts

if __name__ == "__main__":
    root, outdir = sys.argv[1], sys.argv[2]
    for job in sys.argv[3:]:
        name, tfs = job.split(":"); b, dc, cuts = load(root, name)
        for tf in tfs.split(","): run(b, int(tf) * 60, dc, cuts, f"{outdir}/{name}_{tf}")
