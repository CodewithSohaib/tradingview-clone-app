"""Pool several charts: a rule with a real edge should work across markets and timeframes, and pooling gives far more trades.
Results are scaled by the spread random entries have under the same exit on the same chart, so charts can be added up."""
import sys, os, json, time, re; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
import prep, signals, engine, run, run2

def dataset(root, name):
    """dk_MARKET: Dukascopy, otherwise the datasets of run.py"""
    if name.startswith("dk"):
        import duka; m = name.split("_")[1]; since = os.environ.get("DK_SINCE", "2025-01-01"); cuts = tuple(os.environ.get("DK_CUTS", "2026-01-01,2026-07-01").split(","))
        b = duka.load(f"{root}/duka", m, since=since, mult=float(os.environ.get("DK_COST", "1"))); return b, run.daily_close(root, {"GOLD": "GC", "US500": "ES", "US100": "NQ"}[m]), cuts
    return run.load(root, name)

def canon(f, n, market):
    """Round-number steps differ by market: name them small / middle / large."""
    m = re.match(r"round number \((\d+)\) (.*)", n)
    if not m: return n
    steps = {"GOLD": (10, 50), "US500": (25, 50, 100), "US100": (100, 250, 500)}[market]; return f"round number {('small', 'middle', 'large')[steps.index(int(m[1]))]} {m[2]}"

def main(root, out, charts, groups):
    t0 = time.time(); C = []
    bases = {}
    for name, tf in charts:
        if name not in bases: bases[name] = dataset(root, name)
        b, dc, cuts = bases[name]; s = prep.make_sig(b, tf * 60); lib = [(f, canon(f, n, b.market), x) for f, n, x in run2.full_library(s)]; fn, L, S = run2.filters(s, dc); seg = run.segments(s, cuts)
        C.append(dict(name=name, tf=tf, s=s, sig=[(f, n) for f, n, _ in lib], sp=engine.sparse(lib), ML=engine.pack(L), MS=engine.pack(S), seg=seg, gen=engine.exits(s), bk=run2.bk0(s)))
        print(f"  {name} {tf}m: {len(s.c):,} bars, {len(lib)} entries, days {[int(len(np.unique(s.date[seg == g]))) for g in range(3)]}, cost {float(np.median((b.ao - b.bo) / b.o)) * 1e4 + 2 * b.slip / float(np.median(s.c)) * 1e4:.2f} bps, ATR {float(np.nanmedian(signals.atr(s.h, s.l, s.c) / s.c)) * 1e4:.1f} bps  {time.time()-t0:.0f}s", flush=True)
    master = sorted({x for c in C for x in c["sig"]}); pos = {x: i for i, x in enumerate(master)}; V = len(fn); G = list(groups); names = []; cand = {g: [] for g in G}; cnt = {g: np.zeros(8, "i8") for g in G}
    for c in C: c["map"] = np.array([pos[x] for x in c["sig"]])
    for xi in range(10 ** 6):
        try: its = [next(c["gen"]) for c in C]
        except StopIteration: break
        names.append(its[0][0]); P = {g: np.zeros((len(master), 2, V, 3, 3, 4), "f4") for g in G}
        for ci, (c, (_, XL, PL, XS, PS)) in enumerate(zip(C, its)):
            ptr, idx, sd = c["sp"]; B = np.stack([run.baseline(XL, PL, c["bk"], c["seg"], 3), run.baseline(XS, PS, c["bk"], c["seg"], 3)])[:, 0].sum((0, 1)); sd0 = np.sqrt(B[3] / B[0] - (B[2] / B[0]) ** 2)
            R = engine.evaluate_all(ptr, idx, sd, c["s"].e, c["ML"], c["MS"], V, c["seg"], 3, XL, PL / np.float32(sd0), XS, PS / np.float32(sd0))[..., :4]
            for g, members in groups.items():
                if ci in members: P[g][c["map"]] += R
        for g, p in P.items():
            a, z = p[..., :2, :].sum(-2), p[..., 2, :]; n, w, sm = a[..., 0], a[..., 1], a[..., 2]; z1 = sm / np.sqrt(np.maximum(n, 1)); wr = w / np.maximum(n, 1); ok = n >= 150; hi = ok & (wr >= 0.8); zn = z[..., 0]; t = zn >= 30
            cnt[g] += [n.size, ok.sum(), hi.sum(), (hi & (sm > 0)).sum(), (hi & (sm > 0) & t).sum(), (hi & (sm > 0) & t & (z[..., 2] > 0)).sum(), (ok & (sm > 0) & t).sum(), (ok & (sm > 0) & t & (z[..., 2] > 0)).sum()]
            k = np.argwhere(ok & (((z1 > 1.0) & (wr >= 0.78)) | (z1 > 3.0)))
            if len(k): cand[g].append(np.c_[np.full(len(k), xi), k, p[tuple(k.T)].reshape(len(k), 12)].astype("f4"))
    for g in G:
        c = np.concatenate(cand[g]) if cand[g] else np.zeros((0, 17), "f4"); np.save(f"{out}_{g}.npy", c); x = cnt[g]
        print(f"{g}: {x[0]:,} rules pooled | 80%+ wins {x[2]:,}, profitable too {x[3]:,} | later: still profitable {x[5]:,} of {x[4]:,} ({x[5]/max(x[4],1)*100:.0f}%) | all profitable rules: {x[7]:,} of {x[6]:,} ({x[7]/max(x[6],1)*100:.0f}%)", flush=True)
    json.dump(dict(signals=master, filters=fn, exits=names, charts=charts, groups={g: list(m) for g, m in groups.items()}, counts={g: x.tolist() for g, x in cnt.items()}), open(out + ".json", "w")); print(f"{time.time()-t0:.0f}s")

def show(out, g, top=12, hi=True, quiet=False):
    m = json.load(open(out + ".json")); c = np.load(f"{out}_{g}.npy").astype("f8"); d = pd.DataFrame(c[:, :5].astype(int), columns=["exit", "sig", "inv", "flt", "mode"]); x = c[:, 5:].reshape(-1, 3, 4); a = x[:, :2].sum(1); z = x[:, 2]
    own = lambda y: np.sqrt(np.maximum(y[:, 3] / np.maximum(y[:, 0], 1) - (y[:, 2] / np.maximum(y[:, 0], 1)) ** 2, 0)); big = np.maximum(1.0, own(a)); d["n"], d["wr"], d["z"] = a[:, 0], a[:, 1] / a[:, 0], a[:, 2] / np.sqrt(a[:, 0]) / big; d["z_a"], d["z_b"] = (x[:, k, 2] / np.sqrt(np.maximum(x[:, k, 0], 1)) for k in (0, 1)); d["n2"], d["wr2"], d["z2"], d["m2"] = z[:, 0], z[:, 1] / np.maximum(z[:, 0], 1), z[:, 2] / np.sqrt(np.maximum(z[:, 0], 1)) / np.maximum(big, own(z)), z[:, 2] / np.maximum(z[:, 0], 1); d["m"] = a[:, 2] / a[:, 0]
    h = d[(d.wr >= 0.8) & (d.z_a > 0) & (d.z_b > 0)] if hi else d[(d.z_a > 0) & (d.z_b > 0)]; u = h.sort_values("z", ascending=False).drop_duplicates(["sig", "inv"]); t100 = u.head(100)
    print(f"[{g}] {'80%+ rules' if hi else 'any win rate'}: top 100 before: win {t100.wr.mean()*100:.0f}%, edge {t100.m.mean():+.3f} sd | after: win {(t100.wr2*t100.n2).sum()/t100.n2.sum()*100:.0f}%, edge {(t100.m2*t100.n2).sum()/t100.n2.sum():+.3f} sd, profitable {(t100.m2>0).mean()*100:.0f}% | best z before {u.z.max():.2f}")
    if not quiet:
        for _, r in u.head(top).iterrows(): print(f"   {m['signals'][int(r.sig)][1]}{' [REVERSED]' if r.inv else ''} | {m['filters'][int(r.flt)]} | {m['exits'][int(r.exit)]} | {('long', 'short', 'both')[int(r['mode'])]}: before n={int(r.n)} win {r.wr*100:.0f}% z={r.z:.1f} -> after n={int(r.n2)} win {r.wr2*100:.0f}% z={r.z2:+.1f}")
    return d, m

if __name__ == "__main__":
    root, out = sys.argv[1], sys.argv[2]; charts = [(x.split(":")[0], int(x.split(":")[1])) for x in sys.argv[3].split(",")]
    groups = {"all": list(range(len(charts)))}
    for tf in sorted({t for _, t in charts}): groups[f"{tf}m"] = [i for i, (_, t) in enumerate(charts) if t == tf]
    for mk in sorted({n.split("_")[1] for n, _ in charts}): groups[mk] = [i for i, (n, _) in enumerate(charts) if n.endswith(mk)]
    main(root, out, charts, groups)
