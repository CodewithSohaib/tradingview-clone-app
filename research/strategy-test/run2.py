"""Full run: both libraries x inverted x every filter x every exit x (long, short, both). Keeps a summary and all candidates."""
import sys, time, os, json; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
import prep, signals, signals2, engine
from run import baseline, segments, load

def filters(s, daily):
    """-> names, masks allowed for longs, masks allowed for shorts"""
    t1, t2, bk = signals.context(s, daily); D, G = signals2.states(s, daily); n = len(s.c); names, L, S = [], [], []
    def put(nm, a, z): names.append(nm); L.append(np.asarray(a, bool)); S.append(np.asarray(z, bool))
    ses = [("", np.ones(n, bool))] + [(x, bk == j) for j, x in enumerate(("Asia", "London", "New York morning", "New York afternoon"), 1)]
    for base, a, z in (("", np.ones(n, bool), np.ones(n, bool)), ("with EMA 200", t1 > 0, t1 < 0), ("against EMA 200", t1 < 0, t1 > 0), ("with daily trend", t2 > 0, t2 < 0)):
        for nm, m in ses: put(" + ".join(x for x in (base, nm) if x) or "no filter", a & m, z & m)
    put("against daily trend", t2 < 0, t2 > 0)
    for nm, x in D:
        if nm in ("price vs EMA 200", "daily trend (20 days)"): continue
        put("with " + nm, x > 0, x < 0); put("against " + nm, x < 0, x > 0)
    for nm, x in G:
        if nm not in ("Asia", "London", "New York morning", "New York afternoon"): put(nm, x, x)
    return names, L, S

def full_library(s):
    a = signals.library(s) + signals2.library2(s); return [x for x in a if (x[2] != 0).sum() >= 10]

def pessimistic_t(n, s, q, worst):
    """t-statistic after adding one more loss as bad as the worst seen. Stops tiny-variance flukes from ranking first."""
    L = np.abs(worst); n1 = n + 1; m = (s - L) / n1; v = np.maximum((q + L * L) / n1 - m * m, 1e-9); return m / np.sqrt(v / n1)

def run(b, tf, daily, cuts, out, nmin, tag="", keep_all=False):
    t = time.time(); s = prep.make_sig(b, tf); lib = full_library(s); fn, L, S = filters(s, daily); V = len(fn); ML, MS = engine.pack(L), engine.pack(S)
    seg = segments(s, cuts); nseg = len(cuts) + 1; ptr, idx, sd = engine.sparse(lib); names, base, cand, cnt, B = [], [], [], [], []
    for xi, (nm, XL, PL, XS, PS) in enumerate(engine.exits(s)):
        R = engine.evaluate_all(ptr, idx, sd, s.e, ML, MS, V, seg, nseg, XL, PL, XS, PS); names.append(nm); base.append(R[:, :, 0].copy())
        B.append(np.stack([baseline(XL, PL, bk0(s), seg, nseg), baseline(XS, PS, bk0(s), seg, nseg)]))
        tr, rest = R[..., 0, :], R[..., 1:, :].sum(-2); n, w, sm, q, wo = tr[..., 0], tr[..., 1], tr[..., 2], tr[..., 3], tr[..., 5]; ok = n >= nmin; wr = w / np.maximum(n, 1); pt = pessimistic_t(n, sm, q, wo)
        hi, pro = ok & (wr >= 0.8), ok & (sm > 0); rn = rest[..., 0]; rok = rn >= max(5, nmin // 3); rw = rest[..., 1] / np.maximum(rn, 1)
        cnt.append([R[..., 0, 0].size, ok.sum(), hi.sum(), (hi & pro).sum(), (hi & pro & rok).sum(), (hi & pro & rok & (rest[..., 2] > 0)).sum(), (hi & pro & rok & (rest[..., 2] > 0) & (rw >= 0.8)).sum(), (pro & rok).sum(), (pro & rok & (rest[..., 2] > 0)).sum()])
        k = np.argwhere((hi & pro) | (ok & (pt > 2.0))) if not keep_all else np.argwhere(ok)
        if len(k): cand.append(np.c_[np.full(len(k), xi), k, R[tuple(k.T)].reshape(len(k), -1)].astype("f4"))
    cand = np.concatenate(cand) if cand else np.zeros((0, 5 + 6 * nseg), "f4")
    np.savez(out + ".npz", cand=cand, base=np.stack(base), rnd=np.stack(B), counts=np.array(cnt, "i8"))
    json.dump(dict(market=b.market, tf=tf, exits=names, signals=[(f, n) for f, n, _ in lib], filters=fn, days=[int(len(np.unique(s.date[seg == g]))) for g in range(nseg)], start=str(np.datetime64(int(s.date[0]), "D")), end=str(np.datetime64(int(s.date[-1]), "D")),
                   edges=[str(np.datetime64(int(s.date[seg == g].min()), "D")) for g in range(nseg)], bars=len(s.c), nmin=nmin, atr_bps=float(np.nanmedian(signals.atr(s.h, s.l, s.c) / s.c) * 1e4), cost_bps=float((np.median(b.ao - b.bo) + b.slip) / np.median(s.c) * 1e4)), open(out + ".json", "w"))
    c = np.array(cnt).sum(0); print(f"{os.path.basename(out)}: {len(s.c)} bars, {len(lib)} entries x {V} filters, {c[0]:,} backtests | usable {c[1]:,} | 80%+ wins in train {c[2]:,} | and profitable {c[3]:,} | still profitable after {c[5]:,} of {c[4]:,} | still 80%+ and profitable {c[6]:,} | {time.time()-t:.0f}s", flush=True)

def bk0(s):
    em = s.endsm; return np.select([em < 540, em < 870, em < 1050, em < 1380], [1, 2, 3, 4], 0).astype("i1")

if __name__ == "__main__":
    root, outdir = sys.argv[1], sys.argv[2]
    for job in sys.argv[3:]:
        name, tfs = job.split(":"); b, dc, cuts = load(root, name); nmin = {"y5": 20, "y1": 20, "y60": 40, "bn": 50 if "GOLD" in name else 30}[name.split("_")[0]]
        for tf in tfs.split(","): run(b, int(tf) * 60, dc, cuts, f"{outdir}/{name}_{tf}", nmin)
