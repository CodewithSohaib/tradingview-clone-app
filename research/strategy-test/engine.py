"""Backtest engine. Long: buy at the ask, sell at the bid. Short: the reverse. One position at a time.
Entry is the open of the first base bar after the signal bar closes. If a base bar touches stop and target, the stop counts."""
import numpy as np
from numba import njit, prange
from core import *

INF = 1e9
TPS = np.array([0.25, 0.5, 0.75, 1, 1.5, 2, 3, INF]); SLS = np.array([0.5, 1, 1.5, 2, 3, 4, 6, 10, INF])
TIMES = (1, 3, 6, 12, 24, 48)
K = 6                                     # n, wins, sum, sum of squares, gross win, worst trade

@njit(parallel=True, cache=True)
def first_hits(d, ao, ah, al, bo, bh, bl, last, e, a, slip, tps, sls):
    n = len(e); nt = len(tps); ns = len(sls); T = np.full((n, nt), -1, np.int32); S = np.full((n, ns), -1, np.int32)
    ft = nt - 1 if tps[-1] >= 1e9 else nt; fs = ns - 1 if sls[-1] >= 1e9 else ns
    for i in prange(n):
        z = e[i]
        if z < 0 or not a[i] > 0: continue
        ent = ao[z] + slip if d > 0 else bo[z] - slip; jt = 0; js = 0
        for k in range(z, last[z] + 1):
            fav = bh[k] - ent if d > 0 else ent - al[k]; adv = ent - bl[k] if d > 0 else ah[k] - ent
            while js < fs and adv >= sls[js] * a[i]: S[i, js] = k; js += 1
            while jt < ft and fav >= tps[jt] * a[i]: T[i, jt] = k; jt += 1
            if js == fs and jt == ft: break
    return T, S

@njit(parallel=True, cache=True)
def settle(d, ao, ac, bo, bc, last, e, a, slip, t, s, tp, sl, cap):
    """Exit bar and net result in basis points. `cap`: latest bar allowed (time stop), exits at its close."""
    n = len(e); X = np.full(n, -1, np.int32); P = np.zeros(n, np.float32)
    for i in prange(n):
        z = e[i]
        if z < 0 or not a[i] > 0: continue
        ent = ao[z] + slip if d > 0 else bo[z] - slip; L = min(last[z], cap[i]); ti = t[i]; si = s[i]
        if si >= 0 and si <= L and (ti < 0 or si <= ti):
            x = si; px = min(ent - sl * a[i], bo[x]) - slip if d > 0 else max(ent + sl * a[i], ao[x]) + slip
        elif ti >= 0 and ti <= L: x = ti; px = ent + d * tp * a[i]
        else: x = L; px = bc[x] - slip if d > 0 else ac[x] + slip
        X[i] = x; P[i] = d * (px - ent) / ent * 1e4
    return X, P

@njit(parallel=True, cache=True)
def settle_open(d, ao, ac, bo, bc, last, e, a, slip, s, sl, xo):
    """Exit at the open of bar xo[i] (indicator exits), or stop, or the end of the day."""
    n = len(e); X = np.full(n, -1, np.int32); P = np.zeros(n, np.float32)
    for i in prange(n):
        z = e[i]
        if z < 0 or not a[i] > 0: continue
        ent = ao[z] + slip if d > 0 else bo[z] - slip; L = last[z]; si = s[i]; xi = xo[i]
        if si >= 0 and (xi < 0 or si < xi):
            x = si; px = min(ent - sl * a[i], bo[x]) - slip if d > 0 else max(ent + sl * a[i], ao[x]) + slip
        elif xi >= 0 and xi <= L: x = xi; px = bo[x] - slip if d > 0 else ao[x] + slip
        else: x = L; px = bc[x] - slip if d > 0 else ac[x] + slip
        X[i] = x; P[i] = d * (px - ent) / ent * 1e4
    return X, P

@njit(parallel=True, cache=True)
def managed(d, ao, ah, al, ac, bo, bh, bl, bc, last, e, a, slip, tp, sl, trail, be, part):
    """Trailing stop, move to break-even after `be` ATR, take half at `part` ATR. Stops move only after a bar has finished."""
    n = len(e); X = np.full(n, -1, np.int32); P = np.zeros(n, np.float32)
    for i in prange(n):
        z = e[i]
        if z < 0 or not a[i] > 0: continue
        ent = ao[z] + slip if d > 0 else bo[z] - slip; stop = -sl * a[i]; best = 0.0; size = 1.0; got = 0.0; x = -1
        for k in range(z, last[z] + 1):
            op = bo[k] - ent if d > 0 else ent - ao[k]; fav = bh[k] - ent if d > 0 else ent - al[k]; low = bl[k] - ent if d > 0 else ent - ah[k]
            if low <= stop: got += size * (min(stop, op) - slip); x = k; break
            if part > 0 and size == 1.0 and fav >= part * a[i]: got += 0.5 * part * a[i]; size = 0.5
            if fav >= tp * a[i]: got += size * tp * a[i]; x = k; break
            best = max(best, fav)
            if trail > 0: stop = max(stop, best - trail * a[i])
            if be > 0 and best >= be * a[i]: stop = max(stop, 2 * slip)
        if x < 0: x = last[z]; got += size * ((bc[x] - ent if d > 0 else ent - ac[x]) - slip)
        X[i] = x; P[i] = got / ent * 1e4
    return X, P

@njit(parallel=True, cache=True)
def next_true(cond, z):
    """For each bar i: base index just after the first later bar on which cond holds, or -1."""
    n = len(cond); y = np.full(n, -1, np.int32); k = -1
    for i in range(n - 1, -1, -1):
        y[i] = k
        if cond[i]: k = z[i] + 1
    return y

@njit(parallel=True, cache=True)
def evaluate(ptr, idx, sd, e, t1, t2, bucket, seg, nseg, XL, PL, XS, PS):
    """Every signal x (as is / inverted) x 4 trend filters x 5 sessions x (long, short, both)."""
    N = len(ptr) - 1; R = np.zeros((N, 2, 4, 5, 3, nseg, 6), np.float32)
    for s in prange(N):
        for inv in range(2):
            for tf in range(4):
                for sf in range(5):
                    for mode in range(3):
                        free = -1; acc = np.zeros((nseg, 6))
                        for q in range(ptr[s], ptr[s + 1]):
                            i = idx[q]; d = sd[q] if inv == 0 else -sd[q]
                            if (mode == 0 and d < 0) or (mode == 1 and d > 0): continue
                            if sf > 0 and bucket[i] != sf: continue
                            if (tf == 1 and t1[i] != d) or (tf == 2 and t1[i] != -d) or (tf == 3 and t2[i] != d): continue
                            if e[i] <= free: continue
                            x = XL[i] if d > 0 else XS[i]
                            if x < 0: continue
                            p = PL[i] if d > 0 else PS[i]; free = x; r = acc[seg[i]]
                            r[0] += 1; r[2] += p; r[3] += p * p
                            if p > 0: r[1] += 1; r[4] += p
                            if p < r[5]: r[5] = p
                        R[s, inv, tf, sf, mode] = acc
    return R

@njit(cache=True)
def trades(idx, sd, e, t1, t2, bucket, XL, PL, XS, PS, inv, tf, sf, mode):
    """Trade list of one configuration: signal bar, side, exit base bar, result in bps."""
    out = []; free = -1
    for q in range(len(idx)):
        i = idx[q]; d = sd[q] if inv == 0 else -sd[q]
        if (mode == 0 and d < 0) or (mode == 1 and d > 0): continue
        if sf > 0 and bucket[i] != sf: continue
        if (tf == 1 and t1[i] != d) or (tf == 2 and t1[i] != -d) or (tf == 3 and t2[i] != d): continue
        if e[i] <= free: continue
        x = XL[i] if d > 0 else XS[i]
        if x < 0: continue
        free = x; out.append((i, d, x, PL[i] if d > 0 else PS[i]))
    return out

def sparse(lib):
    idx = [np.flatnonzero(x) for _, _, x in lib]; ptr = np.r_[0, np.cumsum([len(i) for i in idx])].astype("i8")
    return ptr, np.concatenate(idx).astype("i4"), np.concatenate([x[i] for (_, _, x), i in zip(lib, idx)]).astype("i1")

def exits(s, only=None):
    """Yield (name, XL, PL, XS, PS) for every exit rule. `only`: set of names to compute."""
    b = s.base; A = atr(s.h, s.l, s.c); sl_ = b.slip; n = len(s.e); none = np.full(n, 2**31 - 1, "i4"); nohit = np.full(n, -1, "i4")
    hit = {d: first_hits(d, b.ao, b.ah, b.al, b.bo, b.bh, b.bl, b.last, s.e, A, sl_, TPS, SLS) for d in (1, -1)}
    st = lambda d, t, x, tp, sl, cap: settle(d, b.ao, b.ac, b.bo, b.bc, b.last, s.e, A, sl_, t, x, tp, sl, cap)
    want = lambda nm: only is None or nm in only
    for i, tp in enumerate(TPS):
        for j, sl in enumerate(SLS):
            nm = ("TP none" if tp >= INF else f"TP {tp:g}") + (" SL none" if sl >= INF else f" SL {sl:g}")
            if want(nm): yield (nm, *st(1, hit[1][0][:, i], hit[1][1][:, j], tp, sl, none), *st(-1, hit[-1][0][:, i], hit[-1][1][:, j], tp, sl, none))
    ok = s.e >= 0; te = np.where(ok, b.t[np.maximum(s.e, 0)], 0)
    for N in TIMES:
        cap = np.where(ok, np.searchsorted(b.t, te + N * s.tf) - 1, -1).astype("i4")
        for j, sl in ((8, INF), (4, 3.0)):
            nm = f"hold {N} bars" + ("" if sl >= INF else f" SL {sl:g}")
            if want(nm): yield (nm, *st(1, nohit, hit[1][1][:, j], INF, sl, cap), *st(-1, nohit, hit[-1][1][:, j], INF, sl, cap))
    c = s.c; new = np.r_[True, s.sess[1:] != s.sess[:-1]]; vw, _ = sessvwap((s.h + s.l + c) / 3, s.v, new); r2 = rsi(c, 2)
    for nm0, u, d in (("until close past SMA 5", c > sma(c, 5), c < sma(c, 5)), ("until close past SMA 20", c > sma(c, 20), c < sma(c, 20)), ("until VWAP", c > vw, c < vw), ("until RSI 2 > 65", r2 > 65, r2 < 35)):
        xu, xd = next_true(u, s.z), next_true(d, s.z)
        for j, sl in ((8, INF), (4, 3.0)):
            nm = nm0 + ("" if sl >= INF else f" SL {sl:g}"); so = lambda d_, xo: settle_open(d_, b.ao, b.ac, b.bo, b.bc, b.last, s.e, A, sl_, hit[d_][1][:, j], sl, xo)
            if want(nm): yield (nm, *so(1, xu), *so(-1, xd))
    for nm, tp, sl, tr_, be, pt in (("trail 1", INF, 1, 1, 0, 0), ("trail 2", INF, 2, 2, 0, 0), ("trail 3", INF, 3, 3, 0, 0), ("trail 5", INF, 5, 5, 0, 0),
                                    ("TP 2 SL 1.5 BE 0.5", 2, 1.5, 0, 0.5, 0), ("TP 3 SL 2 BE 1", 3, 2, 0, 1, 0), ("half 0.5, TP 2 SL 1.5 BE", 2, 1.5, 0, 0.5, 0.5),
                                    ("half 1, TP 3 SL 2 BE", 3, 2, 0, 1, 1), ("half 0.5, TP 1.5 SL 3 BE", 1.5, 3, 0, 0.5, 0.5), ("half 0.25, TP 1 SL 4 BE", 1, 4, 0, 0.25, 0.25)):
        mg = lambda d: managed(d, b.ao, b.ah, b.al, b.ac, b.bo, b.bh, b.bl, b.bc, b.last, s.e, A, sl_, float(tp), float(sl), float(tr_), float(be), float(pt))
        if want(nm): yield (nm, *mg(1), *mg(-1))

# ---------------------------------------------------------------- all filters in one pass
from numba.cpython.unsafe.numbers import trailing_zeros

def pack(cols):
    """Boolean columns (one per filter) -> two 64-bit words per bar."""
    W = np.zeros((2, len(cols[0])), np.uint64)
    for j, x in enumerate(cols): W[j // 64] |= x.astype(np.uint64) << np.uint64(j % 64)
    return W

@njit(parallel=True, cache=True)
def evaluate_all(ptr, idx, sd, e, ML, MS, V, seg, nseg, XL, PL, XS, PS):
    """Every signal, as is and inverted, under every filter, for long only / short only / both."""
    N = len(ptr) - 1; R = np.zeros((N, 2, V, 3, nseg, 6), np.float32); one = np.uint64(1); zero = np.uint64(0)
    for s in prange(N):
        for inv in range(2):
            fr = np.full((V, 3), -1, np.int32); acc = np.zeros((V, 3, nseg, 6))
            for q in range(ptr[s], ptr[s + 1]):
                i = idx[q]; ei = e[i]; up = (sd[q] > 0) != (inv == 1); x = XL[i] if up else XS[i]
                if x < 0: continue
                p = PL[i] if up else PS[i]; g = seg[i]; side = 0 if up else 1
                for w in range(2):
                    m = ML[w, i] if up else MS[w, i]
                    while m != zero:
                        v = w * 64 + trailing_zeros(m); m &= m - one
                        for mode in (side, 2):
                            if ei > fr[v, mode]:
                                fr[v, mode] = x; r = acc[v, mode, g]; r[0] += 1; r[2] += p; r[3] += p * p
                                if p > 0: r[1] += 1; r[4] += p
                                if p < r[5]: r[5] = p
            R[s, inv] = acc
    return R
