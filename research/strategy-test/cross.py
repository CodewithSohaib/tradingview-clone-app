"""Cross-market ideas. Part 1: signals on one market that need a second one (SMT divergence, laggard, ratio).
Part 2: real pair trades, long one market and short the other, both costs paid."""
import sys, json, os, time; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from numba import njit
import prep, signals, signals2, engine, run, run2
from core import *
from signals import I, state

def library3(s, p):
    """p: the other market's bars. Only bars with the same timestamp are compared."""
    np.seterr(all="ignore"); j = np.searchsorted(p.t, s.t); j = np.minimum(j, len(p.t) - 1); ok = p.t[j] == s.t; g = lambda x: np.where(ok, x[j], np.nan)
    h, l, c = s.h, s.l, s.c; A = atr(h, l, c); ph, pl, pc = g(p.h), g(p.l), g(p.c); PA = g(atr(p.h, p.l, p.c)); out = []
    def add(n, x): out.append(("cross-market", n, np.asarray(x, "i1")))
    for n in (10, 20, 50):
        H, L, PH, PL = sh(hh(h, n)), sh(ll(l, n)), g(sh(hh(p.h, n))), g(sh(ll(p.l, n)))
        add(f"SMT divergence {n}: own extreme, other market holds", I((l < L) & (pl > PL), (h > H) & (ph < PH))); add(f"SMT divergence {n}, closes back inside", I((l < L) & (pl > PL) & (c > L), (h > H) & (ph < PH) & (c < H)))
        add(f"strong one {n}: other market breaks, this one holds", I((l > L) & (pl < PL), (h < H) & (ph > PH))); add(f"laggard {n}: follow the other market's breakout", I((h < H) & (pc > PH), (l > L) & (pc < PL))); add(f"both break {n} together", I((c > H) & (pc > PH), (c < L) & (pc < PL)))
    r = np.log(c / pc); r = pd.Series(r).ffill().to_numpy()
    for n in (50, 100, 200, 500):
        z = (r - sma(r, n)) / std(r, n)
        for k in (2.0, 3.0): add(f"ratio {n} beyond {k:g} SD, fade", state(z < -k, z > k))
    for n in (1, 3, 6):
        d = (pc - g(sh(p.c, n))) / PA - (c - sh(c, n)) / A
        for k in (0.5, 1.0): add(f"catch-up after {n} bars, gap {k:g} ATR", I(onset(np.nan_to_num(d) > k), onset(np.nan_to_num(d) < -k)))
    return out

@njit(cache=True)
def pair_trades(z, ea, ok, a_o, b_o, ca, cb, k, zx, zs, flat, hold):
    """Enter at the next bar's open when |z| > k, leave when z is back at zx, at the stop zs, after `hold` bars or at the end of the day."""
    res = []; pos = 0; n = len(z); i0 = 0; pa = 1.0; pb = 1.0
    for i in range(1, n - 1):
        if pos != 0:
            out = z[i] * pos >= -zx or flat[i] or i - i0 >= hold or (zs > 0 and z[i] * pos <= -zs)
            if out: res.append((pos * ((a_o[i + 1] / pa - 1) - (b_o[i + 1] / pb - 1)) * 1e4 - ca / pa * 1e4 - cb / pb * 1e4, i0)); pos = 0
        elif ok[i] and not flat[i] and abs(z[i]) > k and abs(z[i - 1]) <= k:
            pos = -1 if z[i] > 0 else 1; pa = a_o[i + 1]; pb = b_o[i + 1]; i0 = i
    return res

if __name__ == "__main__":
    root, outdir = sys.argv[1], sys.argv[2]; kind = sys.argv[3]; tfs = [int(x) for x in sys.argv[4].split(",")]; os.makedirs(outdir, exist_ok=True)
    B = {m: run.load(root, f"{kind}_{m}") for m in ("US500", "US100", "GOLD")}; nmin = 20 if kind[0] == "y" else 50
    if kind[0] == "y":
        raw, _ = prep.clean_spikes(pd.read_parquet(f"{root}/yahoo/SI_{5 if kind == 'y5' else 1}m.parquet"), 300 if kind == "y5" else 60); B["SILVER"] = (prep.make_base(raw, 300 if kind == "y5" else 60, "GOLD", cost=(0.02, 0.005)), None, None)
    full = run2.full_library
    for tf in tfs:
        for m, o in (("US100", "US500"), ("US500", "US100"), ("GOLD", "SILVER")):
            if o not in B or m not in B: continue
            peer = prep.make_sig(B[o][0], tf * 60); run2.full_library = lambda s: library3(s, peer); b, dc, cuts = B[m]; run2.run(b, tf * 60, dc, cuts, f"{outdir}/{kind}_{m}_{tf}", nmin)
        a, b_ = (prep.make_sig(B[m][0], tf * 60) for m in ("US100", "US500")); t = np.intersect1d(a.t, b_.t); i, j = np.searchsorted(a.t, t), np.searchsorted(b_.t, t); ca, cb = (B[m][0].spread + 2 * B[m][0].slip for m in ("US100", "US500"))
        r = np.log(a.c[i] / b_.c[j]); flat = a.endsm[i] >= 1350; rows = []
        for n in (20, 50, 100, 200):
            z = (r - sma(r, n)) / std(r, n)
            for k in (1.5, 2.0, 2.5, 3.0):
                for zx in (0.0, 0.5, 1.0):
                    for zs in (0.0, k + 1.5):
                        x = pair_trades(np.nan_to_num(z), 0, np.isfinite(z), a.o[i], b_.o[j], ca, cb, k, zx, zs, flat, 10**9)
                        if len(x) >= 20: p = np.array([q[0] for q in x]); rows.append((n, k, zx, zs, len(p), (p > 0).mean(), p.mean(), p.mean() / p.std() * np.sqrt(len(p))))
        d = pd.DataFrame(rows, columns="lookback entry exit stop n win net t".split()); d.to_parquet(f"{outdir}/pairs_{kind}_{tf}.parquet")
        if len(d): print(f"   pair trade US100/US500 {tf}m: {len(d)} set-ups, profitable after both costs {int((d.net > 0).sum())}, with 80%+ wins {int((d.win >= .8).sum())} (profitable {int(((d.win >= .8) & (d.net > 0)).sum())}); best t {d.t.max():.2f}, average net {d.net.mean():+.2f} bps", flush=True)
