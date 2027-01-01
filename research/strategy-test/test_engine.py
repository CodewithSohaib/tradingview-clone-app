"""Second implementation in plain Python, written as a bar-by-bar state machine, compared trade by trade with the fast engine."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
import prep, signals, engine

def wilder_atr(h, l, c, n=14):
    out = [None] * len(c); s = None
    for i in range(len(c)):
        t = h[i] - l[i] if i == 0 else max(h[i], c[i - 1]) - min(l[i], c[i - 1])
        s = t if s is None else s + (t - s) / n
        if i >= n - 1: out[i] = s
    return out

def naive(b, s, sig, atr_, tp, sl, side, hold=None, trail=None):
    """sig: signal per signal bar. Walk base bars once; decide at each open using only bars already closed."""
    half, slip = b.spread / 2, b.slip; flat_sm = (16 * 60 + 55 - 1080) % 1440; bar_min = b.sec // 60
    due = {}                                                                     # base index -> signal bar that closed just before it
    for i in range(len(s.c)):
        j = int(s.z[i]) + 1
        if j < len(b.t) and b.sess[j] == b.sess[j - 1] and b.t[j] - (s.t[i] + s.tf) <= max(b.sec, 120) and b.sm[j] <= (16 * 60 + 30 - 1080) % 1440: due[j] = i
    res = []; pos = None; lastexit = -1
    for k in range(len(b.t)):
        if pos is None and k in due and k > lastexit:
            i = due[k]; d = int(sig[i])
            if d != 0 and (side == 0 or d == side) and atr_[i]:
                px = b.o[k] + half + slip if d > 0 else b.o[k] - half - slip
                pos = dict(i=i, d=d, px=px, a=atr_[i], tp=px + d * tp * atr_[i] if tp else None, sl=px - d * sl * atr_[i] if sl else None, k=k, best=px)
        if pos is None: continue
        d = pos["d"]; o, h, l, c = (x - d * half for x in (b.o[k], b.h[k], b.l[k], b.c[k]))   # the side we can close at
        out = None
        if pos["sl"] is not None and ((d > 0 and l <= pos["sl"]) or (d < 0 and h >= pos["sl"])):
            out = (min(pos["sl"], o) if d > 0 else max(pos["sl"], o)) - d * slip
        elif pos["tp"] is not None and ((d > 0 and h >= pos["tp"]) or (d < 0 and l <= pos["tp"])): out = pos["tp"]
        else:
            last = k + 1 >= len(b.t) or b.sess[k + 1] != b.sess[k] or b.sm[k + 1] + bar_min > flat_sm
            timeup = hold is not None and (k + 1 >= len(b.t) or b.t[k + 1] >= b.t[pos["k"]] + hold * s.tf)
            if last or timeup: out = c - d * slip
        if out is None and trail:
            pos["best"] = max(pos["best"], h) if d > 0 else min(pos["best"], l); q = pos["best"] - d * trail * pos["a"]
            pos["sl"] = max(pos["sl"], q) if d > 0 else min(pos["sl"], q)
        if out is not None:
            res.append((pos["i"], d, k, d * (out - pos["px"]) / pos["px"] * 1e4)); pos = None; lastexit = k
    return res

if __name__ == "__main__":
    ROOT = sys.argv[1]; tot = 0; worst = 0.0; rs = np.random.default_rng(7)
    for market, file, sec, tf in (("US100", "yahoo/NQ_5m.parquet", 300, 900), ("GOLD", "yahoo/GC_5m.parquet", 300, 300), ("US500", "yahoo/ES_1m.parquet", 60, 60), ("GOLD", "yahoo/GC_1m.parquet", 60, 1800)):
        raw, _ = prep.clean_spikes(pd.read_parquet(f"{ROOT}/{file}"), sec); b = prep.make_base(raw, sec, market); s = prep.make_sig(b, tf); lib = signals.library(s); t1, t2, bk = signals.context(s)
        A = wilder_atr(s.h.tolist(), s.l.tolist(), s.c.tolist())
        cases = [("TP 0.5 SL 3", 0.5, 3, None, None), ("TP 2 SL 1", 2, 1, None, None), ("TP 0.25 SL 10", 0.25, 10, None, None), ("TP none SL 1.5", None, 1.5, None, None), ("TP 1 SL none", 1, None, None, None),
                 ("hold 6 bars SL 3", None, 3, 6, None), ("hold 12 bars", None, None, 12, None), ("trail 2", None, 2, None, 2), ("trail 5", None, 5, None, 5)]
        ex = {n: r for n, *r in engine.exits(s, {c[0] for c in cases})}
        for q in rs.choice(len(lib), 40, replace=False):
            f, n, x = lib[q]; idx = np.flatnonzero(x).astype("i4"); sd = x[idx]
            for nm, tp, sl, hold, tr in (cases[j] for j in rs.choice(len(cases), 3, replace=False)):
                mode = int(rs.integers(3)); side = (1, -1, 0)[mode]
                fast = engine.trades(idx, sd, s.e, t1, t2, bk, *ex[nm], 0, 0, 0, mode); slow = naive(b, s, x, A, tp, sl, side, hold, tr)
                assert len(fast) == len(slow), (market, tf, n, nm, mode, len(fast), len(slow), [(a, z) for a, z in zip(fast, slow) if a[:3] != z[:3]][:2])
                for a, z in zip(fast, slow):
                    assert (a[0], a[1], a[2]) == (z[0], z[1], z[2]) and abs(a[3] - z[3]) < 2e-3, (market, tf, n, nm, a, z)
                    worst = max(worst, abs(a[3] - z[3]))
                # the summary table must agree with the trade list
                ptr = np.array([0, len(idx)], "i8"); R = engine.evaluate(ptr, idx, sd, s.e, t1, t2, bk, np.zeros(len(s.c), "i1"), 1, *ex[nm])[0, 0, 0, 0, mode, 0]
                p = np.array([a[3] for a in fast]); assert R[0] == len(p) and R[1] == (p > 0).sum() and abs(R[2] - p.sum()) < 0.05 + 1e-4 * np.abs(p).sum(), (n, nm, R, len(p), p.sum())
                tot += len(slow)
        print(f"{market} {tf//60}m ok")
    print(f"identical trades in both implementations: {tot}, largest difference {worst:.5f} bps")
