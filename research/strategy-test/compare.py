"""Real prices against scrambled prices, same search: counts, share that kept working, and the best score."""
import sys, glob, os, re, json; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd, analyze
def row(p):
    z, m, d = analyze.load(p); nmin = m["nmin"]; d = analyze.prepare(d, z, m); c = z["counts"].sum(0); h = analyze.high_win(d, nmin); s = h[(h.n2 >= max(5, nmin // 4)) & (h.w2 >= 0.8 * h.n2) & (h.s2 > 0)]; u = analyze.dedupe(h, 100); u = u[u.n2 >= max(5, nmin // 4)]
    hz = h.pt.max() if len(h) else np.nan; a = d[(d.n0 >= nmin) & (d.s0 > 0) & (d.s1 > 0)]
    return dict(hw=int(c[3]), kept=c[5] / max(c[4], 1) * 100, three_for_three=len(s), best_z_80=hz, best_z_any=a.pt.max(), top100_after=u.m2.mean(), top100_win=u.w2.sum() / max(u.n2.sum(), 1) * 100)
if __name__ == "__main__":
    real, scr = sys.argv[1], sys.argv[2]; out = []
    for p in sorted(glob.glob(scr + "/*_s*.json")):
        n = os.path.basename(p)[:-5]; k, s = re.match(r"(.*)_s(\d+)$", n).groups(); out.append(dict(chart=k, kind="scrambled", **row(p[:-5])))
    for k in sorted({o["chart"] for o in out}): out.append(dict(chart=k, kind="REAL", **row(f"{real}/{k}")))
    d = pd.DataFrame(out); g = d.groupby(["chart", "kind"]).agg(runs=("hw", "size"), hw=("hw", "mean"), kept=("kept", "mean"), three=("three_for_three", "mean"), best80=("best_z_80", "mean"), best80max=("best_z_80", "max"), best_any=("best_z_any", "mean"), best_any_max=("best_z_any", "max"), top100_win=("top100_win", "mean"), top100_after=("top100_after", "mean")); pd.set_option("display.width", 220); print(g.round(2).to_string())
