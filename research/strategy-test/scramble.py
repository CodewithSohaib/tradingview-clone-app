"""Same search, same volatility, no pattern: every base bar is mirrored up/down at random. The best score found here is pure luck.
Usage: scramble.py ROOT OUTDIR NAME TFS SEEDS"""
import sys, copy; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pool, run2, prep

def scramble(b, seed):
    rs = np.random.default_rng(seed); n = len(b.t); s = rs.choice(np.array([-1.0, 1.0]), n); pc = np.r_[b.o[0], b.c[:-1]]; lo, lh, ll_, lc = (np.log(x / pc) for x in (b.o, b.h, b.l, b.c))
    o, c = lo * s, lc * s; h, l = np.where(s > 0, lh, -ll_), np.where(s > 0, ll_, -lh); base = np.r_[0, np.cumsum(c)[:-1]] + np.log(b.o[0]); z = copy.copy(b); hs = (b.ao - b.bo) / 2 / b.o
    z.o, z.h, z.l, z.c = (np.exp(base + x) for x in (o, h, l, c))
    for k in "ohlc": x = getattr(z, k); setattr(z, "b" + k, x * (1 - hs)); setattr(z, "a" + k, x * (1 + hs))
    return z

if __name__ == "__main__":
    root, outdir, name = sys.argv[1:4]; b, dc, cuts = pool.dataset(root, name); nmin = 60 if name.startswith("dk") else 50 if "GOLD" in name else 30
    for seed in map(int, sys.argv[5].split(",")):
        z = scramble(b, seed)
        for tf in map(int, sys.argv[4].split(",")): run2.run(z, tf * 60, None, cuts, f"{outdir}/{name}_{tf}_s{seed}", nmin)
