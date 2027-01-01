"""Intraday signals, but trades may be held overnight: leave at the first profitable close, at a percent target, or after N days.
Nightly CFD financing is charged. Whole library, all filters, same split as before."""
import sys, os, json, time; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np
from numba import njit, prange
import prep, signals, engine, run, run2, pool

@njit(parallel=True, cache=True)
def hold(d, ao, ah, al, ac, bo, bh, bl, bc, t, sess, e, z, slip, minp, tp, sl, maxd, night):
    """Checks the stop and target on every base bar, the profitable close on every signal bar."""
    n = len(e); nb = len(t); X = np.full(n, -1, np.int32); P = np.zeros(n, np.float32)
    for i in prange(n):
        k = e[i]
        if k < 0: continue
        ent = ao[k] + slip if d > 0 else bo[k] - slip; j = i + 1; x = -1; px = 0.0; lastday = sess[k] + maxd
        while k < nb:
            adv = (ent - bl[k] if d > 0 else ah[k] - ent) / ent; fav = (bh[k] - ent if d > 0 else ent - al[k]) / ent
            if sl > 0 and adv >= sl: x = k; px = min(ent * (1 - sl), bo[k]) - slip if d > 0 else max(ent * (1 + sl), ao[k]) + slip; break
            if tp > 0 and fav >= tp: x = k; px = ent * (1 + d * tp); break
            if j < n and z[j] == k:
                c = bc[k] - slip if d > 0 else ac[k] + slip
                if minp > 0 and d * (c / ent - 1) > minp: x = k; px = c; break
                j += 1
            if k + 1 >= nb or sess[k + 1] > lastday: x = k; px = bc[k] - slip if d > 0 else ac[k] + slip; break
            k += 1
        X[i] = x; P[i] = (d * (px / ent - 1) - night * ((t[x] - t[e[i]]) // 86400 if sess[x] == sess[e[i]] else max(1, (t[x] - t[e[i]] + 43200) // 86400))) * 1e4
    return X, P

def swing_exits(s, only=None):
    b = s.base
    for nm, minp, tp, sl, maxd in (("first close +0.05%, 1 day", .0005, 0, 0, 1), ("first close +0.1%, 2 days", .001, 0, 0, 2), ("first close +0.1%, 5 days", .001, 0, 0, 5), ("first close +0.1%, 10 days", .001, 0, 0, 10), ("first close +0.1%, 10 days, 3% stop", .001, 0, .03, 10),
                                   ("first close +0.3%, 10 days", .003, 0, 0, 10), ("target 0.3%, 10 days", 0, .003, 0, 10), ("target 0.5%, 5 days", 0, .005, 0, 5), ("target 0.5%, 10 days, 3% stop", 0, .005, .03, 10), ("target 1%, 10 days", 0, .01, 0, 10), ("target 1%, 10 days, 5% stop", 0, .01, .05, 10), ("hold 1 day", 0, 0, 0, 1), ("hold 3 days", 0, 0, 0, 3)):
        if only is None or nm in only: yield (nm, *hold(1, b.ao, b.ah, b.al, b.ac, b.bo, b.bh, b.bl, b.bc, b.t, b.sess, s.e, s.z, b.slip, minp, tp, sl, maxd, 0.05 / 365), *hold(-1, b.ao, b.ah, b.al, b.ac, b.bo, b.bh, b.bl, b.bc, b.t, b.sess, s.e, s.z, b.slip, minp, tp, sl, maxd, 0.0))

if __name__ == "__main__":
    root, outdir = sys.argv[1], sys.argv[2]; os.makedirs(outdir, exist_ok=True); engine.exits = swing_exits; run2.engine.exits = swing_exits
    for job in sys.argv[3:]:
        name, tfs = job.split(":"); b, dc, cuts = pool.dataset(root, name); nmin = {"y5": 15, "y60": 30, "bn": 40 if "GOLD" in name else 20, "dk": 40}[name.split("_")[0]]
        for tf in tfs.split(","): run2.run(b, int(tf) * 60, dc, cuts, f"{outdir}/{name}_{tf}", nmin)
