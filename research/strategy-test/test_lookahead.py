"""No signal may change when the future is removed. For bars where signals fire, cut the data right after that bar,
recompute the whole library and compare every signal on that bar."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from multiprocessing import Pool
import prep, signals, signals2

ROOT, MARKET, FILE, SEC, TF, NSESS, PER, PART = sys.argv[1], sys.argv[2], sys.argv[3], *(int(x) for x in sys.argv[4:9])
raw, _ = prep.clean_spikes(pd.read_parquet(f"{ROOT}/{FILE}"), SEC)
full = prep.make_base(raw, SEC, MARKET)
first = full.t[np.flatnonzero(full.sess == max(0, full.sess[-1] - NSESS))[0]]
raw = raw[raw.t >= first].reset_index(drop=True)

def run(d):
    s = prep.make_sig(prep.make_base(d, SEC, MARKET), TF)
    if PART == 1: return s, signals.library(s), signals.context(s)
    D, G = signals2.states(s); return s, signals2.library2(s), [x for _, x in D + G]

S, LIB, CTX = run(raw)
def check(m):
    stop = S.t[m] + TF
    s, lib, ctx = run(raw[raw.t < stop].reset_index(drop=True))
    if s.t[-1] != S.t[m]: return [("bar mismatch", m)]
    now = {n: x[-1] for _, n, x in lib}                                               # a pattern with no hit yet is simply absent
    bad = [(f + ": " + n, m) for f, n, x in LIB if x[m] != now.get(n, 0)]
    bad += [(f"filter {k}", m) for k in range(len(CTX)) if CTX[k][m] != ctx[k][-1]]
    return bad

if __name__ == "__main__":
    rs = np.random.default_rng(1); pts = set(); fired = 0
    for f, n, x in LIB:
        k = np.flatnonzero(x); k = k[k > len(S.c) // 4]
        if len(k): fired += 1; pts.update(rs.choice(k, min(PER, len(k)), replace=False).tolist())
    with Pool(2) as p: res = p.map(check, sorted(pts), chunksize=4)
    bad = {}
    for r in res:
        for n, m in r: bad.setdefault(n, []).append(m)
    print(f"{MARKET} {TF//60}m: cut points {len(pts)}, signals that fired {fired}/{len(LIB)}, comparisons {len(pts)*len(LIB)}, signals that changed: {len(bad)}")
    for n, m in bad.items(): print("   LOOKAHEAD?", n, len(m), m[:5])
