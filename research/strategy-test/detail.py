"""Full record of single strategies: by year, drawdown, losing streaks, cost stress, and a day-by-day bootstrap."""
import sys, json; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
import prep, signals, engine, run2, pool

class Chart:
    def __init__(self, root, name, tf):
        self.b, self.dc, self.cuts = pool.dataset(root, name); self.s = prep.make_sig(self.b, tf * 60); self.name, self.tf = name, tf; self.lib = {pool.canon(f, n, self.b.market): x for f, n, x in run2.full_library(self.s)}; self.fn, self.L, self.S = run2.filters(self.s, self.dc); self.ex = {}
    def trades(self, sig, inv, flt, exit_, mode):
        """-> DataFrame of trades: date, side, net result in bps, minutes held"""
        s, b = self.s, self.b
        if sig not in self.lib: return pd.DataFrame(columns=["date", "side", "net", "mins", "sm", "atr"])
        if exit_ not in self.ex: self.ex[exit_] = next(engine.exits(s, {exit_}))[1:]
        x = self.lib[sig]; j = self.fn.index(flt); idx = np.flatnonzero(x).astype("i4"); sd = (x[idx] * (-1 if inv else 1)).astype("i1"); ok = np.where(sd > 0, self.L[j][idx], self.S[j][idx]); idx, sd = idx[ok], sd[ok]; z = np.zeros(len(s.c), "i1")
        t = engine.trades(idx, sd, s.e, z, z, z, *self.ex[exit_], 0, 0, 0, {"long": 0, "short": 1, "both": 2}[mode]); i = np.array([q[0] for q in t], int); A = signals.atr(s.h, s.l, s.c)
        return pd.DataFrame({"date": pd.to_datetime(s.date[i], unit="D"), "side": [q[1] for q in t], "net": [q[3] for q in t], "mins": [(b.t[q[2]] - b.t[s.e[q[0]]]) / 60 for q in t], "sm": s.endsm[i], "atr": A[i] / s.c[i] * 1e4})

def boot(t, B=4000, seed=1):
    """Resample whole days, so trades from the same day stay together."""
    g = t.groupby("date").net.agg(["sum", "size"]); w = t.assign(w=t.net > 0).groupby("date").w.sum(); rs = np.random.default_rng(seed); k = rs.integers(0, len(g), (B, len(g))); n = g["size"].to_numpy()[k].sum(1)
    m = g["sum"].to_numpy()[k].sum(1) / n; wr = w.to_numpy()[k].sum(1) / n; return np.percentile(m, [2.5, 97.5]), np.percentile(wr, [2.5, 97.5]), float((m <= 0).mean())

def summary(t):
    if len(t) == 0: return {}
    p = t.net.to_numpy(); eq = np.cumsum(p); dd = float((np.maximum.accumulate(np.r_[0, eq]) - np.r_[0, eq]).max()); l = p <= 0; streak = m = 0
    for x in l: streak = streak + 1 if x else 0; m = max(m, streak)
    (a, z), (wa, wz), pz = boot(t); return dict(trades=len(t), win=round((p > 0).mean() * 100, 1), win_ci=f"{wa*100:.0f}-{wz*100:.0f}", net_bps=round(p.mean(), 2), net_ci=f"{a:+.2f}..{z:+.2f}", chance_no_edge=round(pz, 3), avg_win=round(p[p > 0].mean(), 1) if (p > 0).any() else 0, avg_loss=round(p[l].mean(), 1) if l.any() else 0, worst=round(p.min(), 0), pf=round(p[p > 0].sum() / max(-p[l].sum(), 1e-9), 2), total_pct=round(p.sum() / 100, 1), maxdd_pct=round(dd / 100, 1), losing_streak=m, median_mins=round(float(t.mins.median())))

def by_year(t):
    return t.assign(y=t.date.dt.year).groupby("y").net.agg(trades="size", win=lambda x: round((x > 0).mean() * 100), net=lambda x: round(x.mean(), 2), total=lambda x: round(x.sum() / 100, 1))
