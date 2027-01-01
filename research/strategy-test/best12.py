"""For each market and timeframe: the single best 80%+ strategy chosen on the first 75% of days, and what it did on the rest."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd, analyze
def best(path, k=1):
    z, m, d = analyze.load(path); d = analyze.prepare(d, z, m); h = analyze.high_win(d, m["nmin"]); u = analyze.dedupe(h, 60); u = u[u.n2 >= 8].head(k); return m, u, h
if __name__ == "__main__":
    rows = []
    for p in sys.argv[1:]:
        m, u, h = best(p)
        for _, r in u.iterrows(): rows.append((p.split("/")[-1], analyze.label(m, r), int(r.n01), round(r.wr01 * 100), round(r.m01, 1), round(r.pt, 1), round(r.wr0 * 100), int(r.n2), round(r.wr2 * 100), round(r.m2, 1)))
    pd.set_option("display.width", 260, "display.max_colwidth", 110); print(pd.DataFrame(rows, columns="chart strategy n win net z rnd n2 win2 net2".split()).to_string(index=False))
