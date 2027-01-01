"""Best 1-minute gold strategies of December 2026 (futures), run on the two years before (gold token)."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd, analyze, detail
root, res = sys.argv[1], sys.argv[2]; z, m, d = analyze.load(res + "/y1_GOLD_1"); d = analyze.prepare(d, z, m); d = d[(d.n0 >= 20) & (d.s0 > 0) & (d.s1 > 0) & (d.s2 > 0) & (d.n2 >= 5)]; d["nall"] = d.n0 + d.n1 + d.n2; d["wall"] = (d.w0 + d.w1 + d.w2) / d.nall; d["mall"] = (d.s0 + d.s1 + d.s2) / d.nall; d["zall"] = d.mall * np.sqrt(d.nall) / d.sd0
c = detail.Chart(root, "bn_GOLD", 1); rows = []
for kind, g in (("80%+ wins in all three parts", d[(d.w0 >= .8 * d.n0) & (d.w1 >= .8 * d.n1) & (d.w2 >= .8 * d.n2)]), ("any win rate", d)):
    for _, r in g.sort_values("zall", ascending=False).drop_duplicates(["sig", "inv"]).head(40).iterrows():
        t = c.trades(m["signals"][int(r.sig)][1], int(r.inv), m["filters"][int(r.flt)], m["exits"][int(r.exit)], ("long", "short", "both")[int(r["mode"])]); o, n = t[t.date < "2026-12-04"], t[t.date >= "2026-12-04"]
        if len(o) >= 50: rows.append((kind, r.zall, r.wall * 100, r.mall, len(n), (n.net > 0).mean() * 100, n.net.mean(), len(o), (o.net > 0).mean() * 100, o.net.mean(), o.net.mean() / o.net.std() * np.sqrt(len(o)), analyze.label(m, r)))
x = pd.DataFrame(rows, columns="kind z win net n_dec win_dec net_dec n_2y win_2y net_2y t_2y strategy".split()); pd.set_option("display.width", 250, "display.max_colwidth", 90)
for k, g in x.groupby("kind"): print(f"{k}: {len(g)} strategies | December futures: win {g.win.mean():.0f}% net {g.net.mean():+.2f} bps | same weeks on the token: win {g.win_dec.mean():.0f}% net {g.net_dec.mean():+.2f} | two years before: win {g.win_2y.mean():.0f}% net {g.net_2y.mean():+.2f} bps, profitable {(g.net_2y>0).sum()} of {len(g)}, best t {g.t_2y.max():.1f}"); print(g.sort_values("t_2y", ascending=False).head(4).round(2).drop(columns="kind").to_string(index=False))
