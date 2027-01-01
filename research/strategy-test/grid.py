"""Grid, averaging-down and martingale systems: the usual source of advertised 90%+ win rates.
Open a basket, add to it every `step` ATR against us, close the whole basket at a small profit over the average price.
Positions are held across days until the target is hit or the account is gone. Equity is marked at the worst price of every bar."""
import sys, json; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from numba import njit
import prep, signals, run
from core import atr

@njit(cache=True)
def basket(bo, bh, bl, bc, ao, ah, al, ac, go, a, step, tp, mult, maxn, risk0, slip, swap_day, sess, stop_all):
    """go[k]: +1/-1 = a basket may open at this base bar. Sizes start at `risk0` x equity per 1 ATR move. Returns basket results and equity path."""
    eq = 1.0; peak = 1.0; mdd = 0.0; n = len(bo); res = []; k = 0; pos = 0; units = 0.0; cost = 0.0; lev = 0; nxt = 0.0; A = 0.0; e0 = 0.0; size = 0.0; worst = 0.0; op = 0; path = np.ones(n); blown = -1
    while k < n:
        if pos == 0 and go[k] != 0 and a[k] > 0:
            pos = go[k]; A = a[k]; px = ao[k] + slip if pos > 0 else bo[k] - slip; size = risk0 * eq / A; units = size; cost = units * px; lev = 1; nxt = px - pos * step * A; e0 = eq; worst = 0.0; op = k
        if pos != 0:
            if k > op and sess[k] != sess[k - 1]: eq -= swap_day * units * bc[k - 1]
            lo = bl[k] if pos > 0 else ah[k]; hi = bh[k] if pos > 0 else al[k]
            while lev < maxn and (lo - nxt) * pos <= 0:                                                       # adverse move fills the next level first
                px = nxt + pos * slip; size *= mult; units += size; cost += size * px; lev += 1; nxt = nxt - pos * step * A
            avg = cost / units; mark = eq + pos * (lo - avg) * units; worst = min(worst, mark / e0 - 1); mdd = max(mdd, 1 - mark / peak)
            if mark <= 0: res.append((op, k, lev, -1.0, worst)); blown = k; path[k:] = 0.0; break
            out = np.nan
            if stop_all > 0 and (avg - lo) * pos >= stop_all * A and lev == maxn: out = avg - pos * stop_all * A - pos * slip
            elif (hi - avg) * pos >= tp * A: out = avg + pos * tp * A
            if not np.isnan(out): eq += pos * (out - avg) * units; res.append((op, k, lev, eq / e0 - 1, worst)); pos = 0
            peak = max(peak, eq)
        path[k] = eq if pos == 0 else eq + pos * ((bc[k] if pos > 0 else ac[k]) - cost / units) * units; k += 1
    return res, mdd, blown, path

if __name__ == "__main__":
    root, out = sys.argv[1], sys.argv[2]; rows = []
    for name in sys.argv[3].split(","):
        b, dc, cuts = run.load(root, name); yrs = (b.t[-1] - b.t[0]) / 86400 / 365.25
        for tf in (1, 5, 15, 30):
            if tf * 60 < b.sec: continue
            s = prep.make_sig(b, tf * 60); A = atr(s.h, s.l, s.c); lib = {n: x for _, n, x in signals.library(s)}; ab = np.zeros(len(b.t)); i = np.flatnonzero(s.e >= 0); ab[s.e[i]] = A[i]
            starts = {"always long": np.ones(len(s.c), "i1"), "always short": -np.ones(len(s.c), "i1"), "RSI 14 30/70": lib["RSI 14 under 30 / over 70"], "Bollinger fade": lib["Bollinger 20/2 close outside"], "EMA 9/21 cross": lib["EMA 9/21 cross"]}
            for sn, x in starts.items():
                go = np.zeros(len(b.t), "i1"); go[s.e[i]] = x[i]
                for step, tp, mult, maxn, stop in ((1, 0.5, 1.0, 50, 0), (1, 0.5, 1.5, 30, 0), (1, 0.5, 2.0, 15, 0), (2, 1, 1.0, 50, 0), (2, 1, 1.5, 30, 0), (2, 1, 2.0, 15, 0), (3, 1, 2.0, 12, 0), (2, 1, 1.5, 6, 3), (2, 1, 2.0, 5, 3), (1, 0.5, 2.0, 7, 2)):
                    for r0 in (0.0005, 0.002):
                        r, mdd, blown, path = basket(b.bo, b.bh, b.bl, b.bc, b.ao, b.ah, b.al, b.ac, go, ab, float(step), float(tp), float(mult), maxn, r0, b.slip, 0.00018, b.sess, float(stop))
                        if len(r) < 10: continue
                        r = np.array(r); rows.append(dict(data=name, tf=tf, start=sn, step=step, tp=tp, mult=mult, maxn=maxn, stop=stop, size=r0, baskets=len(r), win=float((r[:, 3] > 0).mean()), maxlevel=int(r[:, 2].max()), mdd=float(mdd), blown=int(blown), days=float(((b.t[blown] if blown >= 0 else b.t[-1]) - b.t[0]) / 86400), final=float(path[-1]), yrs=yrs))
    d = pd.DataFrame(rows); d.to_parquet(out)
    for nm, g in d.groupby("data"):
        h = g[g.win >= 0.9]; print(f"{nm} ({g.yrs.iloc[0]:.1f} years): {len(g)} grid/martingale set-ups, {len(h)} with a 90%+ win rate. Of those: account wiped out {(h.blown >= 0).mean()*100:.0f}%, lost money {(h.final < 1).mean()*100:.0f}%, drawdown over 50% {(h.mdd > 0.5).mean()*100:.0f}%, median drawdown {h.mdd.median()*100:.0f}%")
