"""Machine learning: can any mix of ~100 inputs pick the trades that win? Gradient boosting, trained only on the past,
re-trained walk-forward, tested on the following weeks. One model per side and exit."""
import sys, json, time; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd, lightgbm as lgb
import prep, signals, signals2, engine, run
from core import *

def features(s, daily):
    np.seterr(all="ignore"); o, h, l, c, v, sess = s.o, s.h, s.l, s.c, s.v, s.sess; A = atr(h, l, c); X = {}
    for n in (1, 2, 3, 5, 8, 13, 21, 55, 144): X[f"ret{n}"] = (c - sh(c, n)) / (A * np.sqrt(n))
    for n in (5, 9, 20, 50, 100, 200, 600): X[f"ema{n}"] = (c - ema(c, n)) / A
    for n in (2, 3, 7, 14, 50): X[f"rsi{n}"] = rsi(c, n)
    for n in (5, 14, 50, 200): X[f"stoch{n}"] = stoch(h, l, c, n)
    for n in (20, 50, 200): X[f"z{n}"] = (c - sma(c, n)) / std(c, n); X[f"slope{n}"] = linreg(c, n)[1] / A if n < 200 else np.zeros(len(c))
    m = ema(c, 12) - ema(c, 26); X["macd"] = m / A; X["hist"] = (m - ema(m, 9)) / A; rng = h - l; X["body"] = (c - o) / A; X["range"] = rng / A; X["ibs"] = np.where(rng > 0, (c - l) / rng, 0.5)
    X["range1"], X["ibs1"], X["body1"] = (sh(np.asarray(X[k], float)) for k in ("range", "ibs", "body")); X["vol"] = v / sma(v, 50); X["vol5"] = sma(v, 5) / sma(v, 200); X["atrp"] = pctrank(A, 200); X["atrr"] = atr(h, l, c, 5) / atr(h, l, c, 100)
    new = np.r_[True, sess[1:] != sess[:-1]]; vw, vs = sessvwap((h + l + c) / 3, v, new); X["vwap"] = (c - vw) / A; X["vwapz"] = (c - vw) / vs
    DH, DL, DO, DC = signals.window(s.base, 0, 1380); pv = signals.prev; adr = pd.Series(DH - DL).rolling(14, min_periods=5).mean().shift(1).to_numpy()[sess]
    for k, x in (("do", DO[sess]), ("pdh", pv(DH)[sess]), ("pdl", pv(DL)[sess]), ("pdc", pv(DC)[sess])): X[k] = (c - x) / adr
    g = pd.Series(h).groupby(sess).cummax().to_numpy(), pd.Series(l).groupby(sess).cummin().to_numpy(); X["dayhi"] = (g[0] - c) / adr; X["daylo"] = (c - g[1]) / adr; X["dayrng"] = (g[0] - g[1]) / adr
    X["sm"] = s.endsm.astype(float); X["wd"] = pd.to_datetime(pd.Series(s.date), unit="D").dt.dayofweek.to_numpy().astype(float); X["streak"] = streak(c)
    for nm, x in signals2.states(s, daily)[0]: X["st_" + nm] = x.astype(float)
    return pd.DataFrame(X).astype("f4"), A

def walk(s, X, Xs, P, fold, folds0):
    """Out-of-sample win probability for every bar; each fold is predicted by a model that saw only earlier days (one-day gap)."""
    y = (P > 0).astype("i1"); ok = Xs >= 0; pred = np.full(len(y), np.nan); prm = dict(objective="binary", learning_rate=0.04, num_leaves=15, min_data_in_leaf=150, feature_fraction=0.4, bagging_fraction=0.5, bagging_freq=1, lambda_l2=10.0, num_threads=NT, verbose=-1, seed=1)
    days = np.unique(s.date); edges = np.linspace(0, len(days), fold + 1).astype(int)
    for f in range(folds0, fold):
        a, z = days[edges[f]], days[edges[f + 1] - 1]; tr = ok & (s.date < a - 1); te = ok & (s.date >= a) & (s.date <= z)
        if tr.sum() < 1000 or y[tr].min() == y[tr].max(): continue
        k = np.flatnonzero(tr); k = k[:: max(1, len(k) // 150000)]; mod = lgb.train(prm, lgb.Dataset(X.iloc[k], y[k]), 150); pred[te] = mod.predict(X.iloc[np.flatnonzero(te)])
    return pred

NT = 1
if __name__ == "__main__":
    root, out, NT = sys.argv[1], sys.argv[2], int(sys.argv[3]); rows = []
    for job in sys.argv[4:]:
        name, tfs = job.split(":"); b, dc, _ = run.load(root, name)
        for tf in map(int, tfs.split(",")):
            t = time.time(); s = prep.make_sig(b, tf * 60); X, A = features(s, dc); fold, f0 = 10, 4; best = []
            for nm, XL, PL, XS, PS in engine.exits(s, {"TP 0.5 SL 2", "TP 0.5 SL 3", "TP 1 SL 4", "TP 1 SL 1", "TP 2 SL 1"}):
                pr = {1: walk(s, X, XL, PL, fold, f0), -1: walk(s, X, XS, PS, fold, f0)}; base = {d: np.nanmean((p > 0)[x >= 0]) for d, x, p in ((1, XL, PL), (-1, XS, PS))}
                for q in (0.5, 0.8, 0.9, 0.95, 0.98):                                                          # trade only the model's most confident share of bars
                    idx, sd = [], []
                    for d in (1, -1):
                        p = pr[d]; z = np.isfinite(p); th = pd.Series(np.where(z, p, np.nan)).rolling(5000 if len(p) > 20000 else 1000, min_periods=200).quantile(q).shift(1).to_numpy(); k = np.flatnonzero(z & (p > th)); idx.append(k); sd.append(np.full(len(k), d, "i1"))
                    i = np.concatenate(idx).astype("i4"); d = np.concatenate(sd); r = np.argsort(i, kind="stable"); n = len(s.c); tr = engine.trades(i[r], d[r], s.e, np.zeros(n, "i1"), np.zeros(n, "i1"), np.zeros(n, "i1"), XL, PL, XS, PS, 0, 0, 0, 2)
                    if len(tr) < 20: continue
                    p = np.array([x[3] for x in tr]); rows.append(dict(data=name, tf=tf, exit=nm, top=1 - q, n=len(p), win=float((p > 0).mean()), net=float(p.mean()), pf=float(p[p > 0].sum() / max(-p[p <= 0].sum(), 1e-9)), t=float(p.mean() / p.std() * np.sqrt(len(p))), base_win=float(np.mean(list(base.values())))))
            d = pd.DataFrame([r for r in rows if r["data"] == name and r["tf"] == tf])
            if len(d): h = d[d.win >= 0.8]; print(f"{name} {tf}m: {len(d)} model set-ups, profitable {int((d.net > 0).sum())}; with 80%+ wins {len(h)}, of those profitable {int((h.net > 0).sum())}; best t {d.t.max():.2f}  ({time.time()-t:.0f}s)", flush=True)
    pd.DataFrame(rows).to_parquet(out)
