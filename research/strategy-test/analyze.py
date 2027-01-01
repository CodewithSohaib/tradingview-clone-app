"""Pick the best 80%+ strategies using the first 75% of the days only, then look at the last 25% once."""
import sys, json, glob, os; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd

def load(path):
    z = np.load(path + ".npz"); m = json.load(open(path + ".json")); c = z["cand"]; n = len(m["days"]); d = pd.DataFrame(c[:, :5].astype(int), columns=["exit", "sig", "inv", "flt", "mode"])
    for g in range(n):
        for k, nm in enumerate(("n", "w", "s", "q", "gw", "worst")): d[f"{nm}{g}"] = c[:, 5 + 6 * g + k].astype("f8")
    return z, m, d

def label(m, r):
    f, n = m["signals"][int(r.sig)]; return f"{n}{' [REVERSED]' if r.inv else ''} | {m['filters'][int(r.flt)]} | {m['exits'][int(r.exit)]} | {('long only', 'short only', 'long+short')[int(r['mode'])]}"

def null_sd(z, m):
    """Mean and spread of results per exit and side when entering at random: the yardstick for luck."""
    r = z["rnd"][:, :, 0].sum(2); n, w, s, q = (r[..., k] for k in range(4)); mu = s / n; var = q / n - mu ** 2                                # [exit, side]
    both = r.sum(1); mb = both[:, 2] / both[:, 0]; vb = both[:, 3] / both[:, 0] - mb ** 2
    return np.c_[mu, mb], np.sqrt(np.c_[var, vb]), np.c_[w / n, both[:, 1] / both[:, 0]]

def prepare(d, z, m):
    mu, sd, wr = null_sd(z, m); e, k = d.exit.to_numpy(), d["mode"].to_numpy(); d["sd0"], d["mu0"], d["wr0"] = sd[e, k], mu[e, k], wr[e, k]
    d["n01"], d["w01"], d["s01"] = d.n0 + d.n1, d.w0 + d.w1, d.s0 + d.s1; d["worst01"] = np.minimum(d.worst0, d.worst1); d["m01"] = d.s01 / d.n01; d["wr01"] = d.w01 / d.n01
    d["q01"] = d.q0 + d.q1; d["sd0"] = np.maximum(d.sd0, np.sqrt(np.maximum(d.q01 / d.n01 - d.m01 ** 2, 0)))      # at least the spread seen at random, or its own if larger
    d["pt"] = d.m01 * np.sqrt(d.n01) / d.sd0                                          # z-score of profit, with the spread random entries have under the same exit
    d["wr2"] = d.w2 / d.n2.where(d.n2 > 0); d["m2"] = d.s2 / d.n2.where(d.n2 > 0); d["z2"] = d.m2 * np.sqrt(d.n2) / d.sd0
    return d

def high_win(d, nmin, lo=0.8):
    return d[(d.n0 >= nmin) & (d.n1 >= max(5, nmin // 3)) & (d.w0 >= lo * d.n0) & (d.w1 >= lo * d.n1) & (d.s0 > 0) & (d.s1 > 0)]

def dedupe(h, k):
    """Keep one line per entry rule so the top list is not 50 copies of one idea."""
    return h.sort_values("pt", ascending=False).drop_duplicates(["sig", "inv"]).head(k)

if __name__ == "__main__":
    rows = []; top = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    for p in sorted(glob.glob(sys.argv[1] + "/*.json")):
        p = p[:-5]; z, m, d = load(p); nmin = m["nmin"]; d = prepare(d, z, m); h = high_win(d, nmin); t100 = dedupe(h, 100); t10 = dedupe(h, 10); use = lambda x: x[x.n2 >= max(5, nmin // 4)]; a, b = use(t100), use(t10); c = z["counts"].sum(0)
        rows.append(dict(chart=os.path.basename(p), days="/".join(map(str, m["days"])), cost=round(m["cost_bps"], 2), tests=int(c[0]), hw_train=int(c[3]), hw_both=len(h), top100_win_before=a.wr01.mean(), top100_win_after=(a.w2.sum() / max(a.n2.sum(), 1)), top100_net_before=a.m01.mean(), top100_net_after=a.m2.mean(), top100_profitable_after=(a.s2 > 0).mean(), top10_net_after=b.m2.mean(), top10_profitable_after=(b.s2 > 0).mean(), best_z=h.pt.max()))
        if top:
            print(f"\n=== {os.path.basename(p)}  {m['start']}..{m['end']} final test from {m['edges'][-1]}  ATR {m['atr_bps']:.1f} bps, cost {m['cost_bps']:.2f} bps")
            for _, r in dedupe(h, top).iterrows(): print(f"  {label(m, r)}\n      before: n={int(r.n01)} win {r.wr01*100:.0f}% net {r.m01:+.2f} bps worst {r.worst01:.0f} z={r.pt:.1f} (random entry wins {r.wr0*100:.0f}%)  ->  after: n={int(r.n2)} win {r.wr2*100:.0f}% net {r.m2:+.2f} bps worst {r.worst2:.0f} z={r.z2:.1f}")
    t = pd.DataFrame(rows); pd.set_option("display.width", 250, "display.max_columns", 30); print(); print(t.round(2).to_string(index=False))
