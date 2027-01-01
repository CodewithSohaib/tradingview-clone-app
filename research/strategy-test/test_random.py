"""Two tests on made-up prices.
1. Pure random walk: no strategy can have an edge, so results must equal theory (win rate = SL/(TP+SL), average = -cost).
2. Same data with an edge planted after one signal: the engine must find it."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
import prep, signals, engine, run

def calendar(days, start="2024-01-01"):
    t = pd.date_range(start, periods=days * 1440, freq="1min", tz=prep.NY, ambiguous=True) if False else pd.date_range(start, periods=days * 1440, freq="1min", tz="UTC")
    l = t.tz_convert(prep.NY); m = l.hour * 60 + l.minute; w = l.dayofweek
    return t[~((m >= 1020) & (m < 1080)) & ~((w == 5) | ((w == 4) & (m >= 1020)) | ((w == 6) & (m < 1080)))]

def walk(n, rs, vol=0.55, sub=40, p0=3600.0):
    x = rs.standard_normal((n, sub)) * vol / np.sqrt(sub); p = p0 + np.cumsum(x.ravel()).reshape(n, sub); o = np.r_[p0, p[:-1, -1]]
    return o, np.maximum(p.max(1), o), np.minimum(p.min(1), o), p[:, -1]

seed, mode = int(sys.argv[1]), sys.argv[2]; rs = np.random.default_rng(seed); t = calendar(260); n = len(t)
d = pd.DataFrame(dict(zip("ohlc", walk(n, rs)))); d["t"] = (t.as_unit("s").asi8).astype("i8"); d["v"] = rs.integers(20, 200, n).astype(float)
TF = 300
if mode == "null":
    for cost in ((0.0, 0.0), (0.30, 0.05)):
        b = prep.make_base(d, 60, "GOLD", cost=cost); R, B, meta = run.run(b, TF, None, (0.5, 0.75), quiet=True); ex = meta["exits"]
        tot = R.sum(-2); N, W, S, Q = (tot[..., k] for k in range(4)); ok = N >= 100; mean = S[ok] / N[ok]; sd = np.sqrt(np.maximum(Q[ok] / N[ok] - mean ** 2, 1e-9)); tt = mean / sd * np.sqrt(N[ok])
        print(f"seed {seed} cost {cost}: backtests with 100+ trades {ok.sum():,}; average net per trade {S[ok].sum()/N[ok].sum():+.3f} bps (cost {(cost[0]+cost[1])/3600*1e4:.2f} bps + stop slippage); share with t>2: {(tt>2).mean()*100:.2f}%  t<-2: {(tt<-2).mean()*100:.2f}%")
        if cost[0] == 0:
            for nm in ("TP 0.5 SL 2", "TP 0.5 SL 4", "TP 1 SL 1", "TP 2 SL 0.5", "TP 0.25 SL 3"):
                r = B[ex.index(nm), :, 0].sum((0, 1)); a, z = float(nm.split()[1]), float(nm.split()[3]); print(f"   {nm:14s} win rate {r[1]/r[0]*100:5.1f}%  theory {z/(a+z)*100:5.1f}%  average {r[2]/r[0]:+.3f} bps")
        wr = W / np.maximum(N, 1); hi = (N >= 100) & (wr >= 0.8); print(f"   random data: {hi.sum():,} backtests show an 80%+ win rate; {(hi & (S > 0)).sum():,} of them also show a profit")
else:
    b = prep.make_base(d, 60, "GOLD"); s = prep.make_sig(b, TF); lib = signals.library(s); k = [n_ for _, n_, _ in lib].index("RSI 2 under 5 / over 95"); sig = lib[k][2]; A = signals.atr(s.h, s.l, s.c)
    push = np.zeros(len(b.t)); hit = np.flatnonzero((sig != 0) & (s.e >= 0) & ~np.isnan(A))
    for i in hit: push[s.e[i]:s.e[i] + 15] += sig[i] * 0.5 * A[i] / 15                                                     # half an ATR of drift over 15 minutes
    add = np.cumsum(push); d2 = pd.DataFrame({"t": b.t, "v": b.v, "o": b.o + np.r_[0, add[:-1]], "c": b.c + add}); d2["h"] = np.maximum(np.maximum(b.h + np.r_[0, add[:-1]], d2.o), d2.c); d2["l"] = np.minimum(np.minimum(b.l + np.r_[0, add[:-1]], d2.o), d2.c)
    b2 = prep.make_base(d2, 60, "GOLD", cost=(0.05, 0.0)); s2 = prep.make_sig(b2, TF); lib2 = signals.library(s2); R, B, meta = run.run(b2, TF, None, (0.5, 0.75), quiet=True, lib=lib2)
    tot = R.sum(-2); N, S, Q = tot[..., 0], tot[..., 2], tot[..., 3]; m = S / np.maximum(N, 1); t_ = np.where(N >= 200, m / np.sqrt(np.maximum(Q / np.maximum(N, 1) - m * m, 1e-9)) * np.sqrt(N), 0)
    best = np.argsort(t_.ravel())[::-1][:5]
    for j in best: e, g, inv, tf, sf, md = np.unravel_index(j, t_.shape); print(f"planted edge -> found: {meta['signals'][g][1]} | {meta['exits'][e]} | inverted {inv} | t={t_.ravel()[j]:.1f} n={int(N.ravel()[j])}")
