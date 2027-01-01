"""Second part of the strategy library: chart patterns, harmonics, classic systems, zones, alternative charts, calendar,
more indicators, and every TA-Lib candlestick pattern. Same conventions as signals.py."""
import numpy as np, pandas as pd, talib
from numba import njit
from core import *
from signals import I, cross, flip, state, first_side, window, prev, value_area

@njit(cache=True)
def zigzag(h, l, k):
    """Last 6 alternating swings known at each bar (0 = newest). Returns price, index, type of the newest, and a flag when one is new."""
    N = len(h); P = np.full((N, 6), np.nan); Q = np.full((N, 6), -1, np.int32); Y = np.zeros(N, np.int8); new = np.zeros(N, np.bool_)
    p = np.full(6, np.nan); q = np.full(6, -1, np.int32); ty = 0
    for i in range(2 * k, N):
        m = i - k; oh = True; ol = True
        for j in range(1, k + 1):
            if h[m - j] >= h[m] or h[m + j] > h[m]: oh = False
            if l[m - j] <= l[m] or l[m + j] < l[m]: ol = False
        for side in (1, -1):
            if (side == 1 and not oh) or (side == -1 and not ol) or (oh and ol): continue
            x = h[m] if side == 1 else l[m]
            if ty == side:
                if (side == 1 and x > p[0]) or (side == -1 and x < p[0]): p[0] = x; q[0] = m; new[i] = True
            else:
                for j in range(5, 0, -1): p[j] = p[j - 1]; q[j] = q[j - 1]
                p[0] = x; q[0] = m; ty = side; new[i] = True
        P[i] = p; Q[i] = q; Y[i] = ty
    return P, Q, Y, new

@njit(cache=True)
def renko(c, a, m):
    N = len(c); d = np.zeros(N, np.int8); ref = c[0]; s = 0
    for i in range(1, N):
        if np.isnan(a[i]): ref = c[i]; continue
        b = m * a[i]
        if s >= 0 and c[i] >= ref + b: ref += b * np.floor((c[i] - ref) / b); s = 1
        elif s <= 0 and c[i] <= ref - b: ref -= b * np.floor((ref - c[i]) / b); s = -1
        elif s == 1 and c[i] <= ref - 2 * b: ref = ref - b * np.floor((ref - c[i]) / b); s = -1
        elif s == -1 and c[i] >= ref + 2 * b: ref = ref + b * np.floor((c[i] - ref) / b); s = 1
        d[i] = s
    return d

@njit(cache=True)
def linebreak(c, n):
    N = len(c); d = np.zeros(N, np.int8); hi = np.full(n, c[0]); lo = np.full(n, c[0]); s = 0; last = c[0]
    for i in range(1, N):
        top = hi.max(); bot = lo.min(); mh = max(last, hi[-1]); ml = min(last, lo[-1]); add = False
        if (s >= 0 and c[i] > mh) or c[i] > top: add = True; s = 1
        elif (s <= 0 and c[i] < ml) or c[i] < bot: add = True; s = -1
        if add:
            hi[:-1] = hi[1:].copy(); lo[:-1] = lo[1:].copy(); hi[-1] = max(last, c[i]); lo[-1] = min(last, c[i]); last = c[i]
        d[i] = s
    return d

@njit(cache=True)
def zones(o, h, l, c, a, life, breaker):
    """Supply/demand: a small base candle followed by an impulse; trade the first return. breaker=True: trade the zone after it fails."""
    N = len(c); s = np.zeros(N, np.int8); t = b = 0.0; zi = -10**9; zd = 0; ft = fb = 0.0; fi = -10**9; fd = 0
    for i in range(2, N):
        if np.isnan(a[i]): continue
        if fd == 1 and i - fi <= life and l[i] <= ft and i > fi:
            if c[i] > fb: s[i] = 1
            fd = 0
        elif fd == -1 and i - fi <= life and h[i] >= fb and i > fi:
            if c[i] < ft: s[i] = -1
            fd = 0
        if zd != 0 and i - zi <= life:
            if zd == 1 and l[i] <= t:
                if not breaker and c[i] > b: s[i] = 1; zd = 0
                elif c[i] < b:
                    if breaker: ft, fb, fi, fd = t, b, i, -1
                    zd = 0
                elif not breaker: zd = 0
            elif zd == -1 and h[i] >= b:
                if not breaker and c[i] < t: s[i] = -1; zd = 0
                elif c[i] > t:
                    if breaker: ft, fb, fi, fd = t, b, i, 1
                    zd = 0
                elif not breaker: zd = 0
        if abs(c[i - 1] - o[i - 1]) < 0.4 * a[i - 1] and abs(c[i] - o[i]) > 1.2 * a[i - 1]:
            if c[i] > o[i] and c[i] > h[i - 1]: t = h[i - 1]; b = min(l[i - 1], l[i]); zi = i; zd = 1
            elif c[i] < o[i] and c[i] < l[i - 1]: t = max(h[i - 1], h[i]); b = l[i - 1]; zi = i; zd = -1
    return s

@njit(cache=True)
def darvas(h, l, c, n):
    N = len(c); s = np.zeros(N, np.int8); top = bot = np.nan; kt = kb = 0
    for i in range(1, N):
        if not np.isnan(top) and not np.isnan(bot) and kt >= n and kb >= n:
            if c[i] > top: s[i] = 1; top = h[i]; kt = 0; bot = np.nan; kb = 0; continue
            if c[i] < bot: s[i] = -1; top = h[i]; kt = 0; bot = np.nan; kb = 0; continue
        if np.isnan(top) or h[i] > top: top = h[i]; kt = 0; bot = np.nan; kb = 0
        else: kt += 1
        if kt >= n:
            if np.isnan(bot) or l[i] < bot: bot = l[i]; kb = 0
            else: kb += 1
    return s

@njit(cache=True)
def recur(x, a, kind):
    """kind 0: VIDYA style (a = per-bar alpha); 1: McGinley with length a[0]."""
    y = np.full(len(x), np.nan); s = np.nan
    for i in range(len(x)):
        if np.isnan(a[i]) or np.isnan(x[i]): continue
        if np.isnan(s): s = x[i]
        elif kind == 0: s = s + a[i] * (x[i] - s)
        else: s = s + (x[i] - s) / (a[i] * (x[i] / s) ** 4)
        y[i] = s
    return y

@njit(cache=True)
def laguerre(c, g):
    N = len(c); y = np.full(N, 50.0); a = b = d = e = c[0]
    for i in range(N):
        a0, b0, d0, e0 = a, b, d, e
        a = (1 - g) * c[i] + g * a0; b = -g * a + a0 + g * b0; d = -g * b + b0 + g * d0; e = -g * d + d0 + g * e0
        u = max(a - b, 0) + max(b - d, 0) + max(d - e, 0); v = max(b - a, 0) + max(d - b, 0) + max(e - d, 0)
        y[i] = 100 * u / (u + v) if u + v > 0 else 50.0
    return y

def library2(s):
    np.seterr(all="ignore")
    o, h, l, c, v, b, sess = s.o, s.h, s.l, s.c, s.v, s.base, s.sess; gold = s.market == "GOLD"; n_ = len(c); ix = np.arange(n_)
    out = []
    def add(f, n, x): out.append((f, n, np.asarray(x, "i1")))
    A = atr(h, l, c); ty = (h + l + c) / 3; rng = h - l; pc = sh(c); pl, ph = sh(l), sh(h); m1 = np.diff(c, prepend=np.nan)
    e = lambda n: ema(c, n)

    F = "candles61"
    O_, H_, L_, C_ = (x.astype("f8") for x in (o, h, l, c))
    for fn in talib.get_function_groups()["Pattern Recognition"]:
        x = np.sign(getattr(talib, fn)(O_, H_, L_, C_)).astype("i1")
        if (x != 0).any(): add(F, "TA-Lib " + fn[3:].lower(), x)

    F = "chart pattern"
    for k in (3, 5):
        P, Q, Y, new = zigzag(h, l, k); p = [P[:, j] for j in range(6)]; q = [Q[:, j].astype(float) for j in range(6)]; lo_, hi_ = Y < 0, Y > 0; tag = f", swing {k}"
        near = lambda x, y, z: np.abs(x - y) < z * A
        ux, dx = (lambda lev: (c > lev) & (pc <= lev)), (lambda lev: (c < lev) & (pc >= lev))
        add(F, "double bottom/top, neckline break" + tag, I(lo_ & near(p[0], p[2], 0.4) & (p[1] - p[0] > A) & ux(p[1]), hi_ & near(p[0], p[2], 0.4) & (p[0] - p[1] > A) & dx(p[1])))
        add(F, "double bottom/top, second touch" + tag, I(new & lo_ & near(p[0], p[2], 0.4) & (p[1] - p[0] > 1.5 * A), new & hi_ & near(p[0], p[2], 0.4) & (p[0] - p[1] > 1.5 * A)))
        t3 = near(p[0], p[2], 0.5) & near(p[2], p[4], 0.5); add(F, "triple bottom/top" + tag, I(lo_ & t3 & ux(np.maximum(p[1], p[3])), hi_ & t3 & dx(np.minimum(p[1], p[3]))))
        nk = p[1] + (p[1] - p[3]) / (q[1] - q[3]) * (ix - q[1]); sl_ = (p[1] - p[3]) / (q[1] - q[3]); x = near(p[0], p[4], 0.8)
        add(F, "head and shoulders" + tag, I(lo_ & x & (p[2] < p[0] - 0.5 * A) & (p[2] < p[4] - 0.5 * A) & (c > nk) & (pc <= nk - sl_), hi_ & x & (p[2] > p[0] + 0.5 * A) & (p[2] > p[4] + 0.5 * A) & (c < nk) & (pc >= nk - sl_)))
        h1, h2, l1, l2 = (np.where(hi_, x, y) for x, y in ((p[0], p[1]), (p[2], p[3]), (p[1], p[0]), (p[3], p[2]))); qh1, qh2, ql1, ql2 = (np.where(hi_, x, y) for x, y in ((q[0], q[1]), (q[2], q[3]), (q[1], q[0]), (q[3], q[2])))
        su, sd_ = (h1 - h2) / (qh1 - qh2), (l1 - l2) / (ql1 - ql2); U, D = h1 + su * (ix - qh1), l1 + sd_ * (ix - ql1); bu, bd = (c > U) & (pc <= U - su), (c < D) & (pc >= D - sd_); ok = (Y != 0) & (U > D)
        add(F, "symmetrical triangle breakout" + tag, I(ok & (h1 < h2 - 0.2 * A) & (l1 > l2 + 0.2 * A) & bu, ok & (h1 < h2 - 0.2 * A) & (l1 > l2 + 0.2 * A) & bd))
        add(F, "ascending/descending triangle" + tag, I(near(h1, h2, 0.3) & (l1 > l2 + 0.3 * A) & ux(np.maximum(h1, h2)), near(l1, l2, 0.3) & (h1 < h2 - 0.3 * A) & dx(np.minimum(l1, l2))))
        add(F, "rising/falling wedge" + tag, I(ok & (su < sd_) & (sd_ < 0) & bu, ok & (sd_ > su) & (su > 0) & bd)); add(F, "trendline break" + tag, I((h1 < h2) & bu, (l1 > l2) & bd))
        add(F, "trendline bounce" + tag, I((l1 > l2) & (l <= D) & (c > D) & (pc > D - sd_), (h1 < h2) & (h >= U) & (c < U) & (pc < U - su)))
        par = np.abs(su - sd_) < 0.3 * np.maximum(np.abs(su), np.abs(sd_)); add(F, "channel bounce" + tag, I(ok & par & (su > 0) & (l <= D) & (c > D), ok & par & (su < 0) & (h >= U) & (c < U)))
        dep = np.minimum(p[1], p[3]) - p[2]; d2 = p[2] - np.maximum(p[1], p[3]); add(F, "cup and handle" + tag, I(lo_ & near(p[1], p[3], 0.5) & (dep > 2.5 * A) & (p[1] - p[0] < 0.45 * dep) & ux(np.maximum(p[1], p[3])), hi_ & near(p[1], p[3], 0.5) & (d2 > 2.5 * A) & (p[0] - p[1] < 0.45 * d2) & dx(np.minimum(p[1], p[3]))))
        add(F, "1-2-3 reversal" + tag, I(lo_ & (p[0] > p[2]) & (p[3] > p[1]) & ux(p[1]), hi_ & (p[0] < p[2]) & (p[3] < p[1]) & dx(p[1])))
        add(F, "quasimodo retest" + tag, I(hi_ & (p[1] < p[3]) & (p[0] > p[2]) & (l <= p[3]) & (pl > p[3]) & (c > p[1]), lo_ & (p[1] > p[3]) & (p[0] < p[2]) & (h >= p[3]) & (ph < p[3]) & (c < p[1])))
        F2 = "harmonic"; r = (p[1] - p[0]) / (p[1] - p[2]); z = (r > 0.45) & (r < 0.8)                                                   # r: share of the last leg given back
        add(F2, "Elliott wave 3 start" + tag, I(lo_ & z & ux(p[1]), hi_ & z & dx(p[1]))); add(F2, "Elliott wave 5 start" + tag, I(lo_ & (p[1] > p[3]) & (p[2] > p[4]) & (p[0] > p[3]) & ux(p[1]), hi_ & (p[1] < p[3]) & (p[2] < p[4]) & (p[0] < p[3]) & dx(p[1])))
        add(F2, "Wolfe wave" + tag, I(new & lo_ & (p[2] < p[4]) & (p[1] < p[3]) & (p[1] > p[4]) & (p[0] < p[2]), new & hi_ & (p[2] > p[4]) & (p[1] > p[3]) & (p[1] < p[4]) & (p[0] > p[2])))
        bc = (p[0] - p[1]) / (p[2] - p[1]); ab = p[2] - p[1]; lev = p[0] - ab; hitL = lambda L: (l <= L) & (pl > L) & (c > L - 0.3 * A); hitS = lambda L: (h >= L) & (ph < L) & (c < L + 0.3 * A)
        zz = (bc > 0.38) & (bc < 0.89) & (np.abs(ab) > 1.5 * A); add(F2, "AB=CD" + tag, I(hi_ & zz & hitL(lev), lo_ & zz & hitS(lev)))
        xa = p[2] - p[3]; rb = (p[2] - p[1]) / xa; big = np.abs(xa) > 2.5 * A; zc = (bc > 0.38) & (bc < 0.89) & big
        for nm, a1, a2, dd in (("Gartley", 0.55, 0.69, 0.786), ("bat", 0.35, 0.53, 0.886), ("butterfly", 0.72, 0.85, 1.27), ("crab", 0.38, 0.62, 1.618)):
            lev = p[2] - dd * xa; w = zc & (rb > a1) & (rb < a2); add(F2, f"{nm}" + tag, I(hi_ & w & hitL(lev), lo_ & w & hitS(lev)))
        for f in (0.382, 0.5, 0.618, 0.786):
            lev = p[0] - f * (p[0] - p[1]); w = np.abs(p[0] - p[1]) > 2 * A; add(F2, f"Fibonacci {f} pullback" + tag, I(hi_ & w & hitL(lev), lo_ & w & hitS(lev)))
    F = "chart pattern"
    for m in (5, 10):
        imp = sh(c, m + 1) - sh(c, m + 9); ch, cl = sh(hh(h, m)), sh(ll(l, m)); add(F, f"flag breakout, {m} bars", I((imp > 2.5 * A) & (cl > sh(c, m + 1) - 0.5 * imp) & (c > ch) & (pc <= ch), (imp < -2.5 * A) & (ch < sh(c, m + 1) - 0.5 * imp) & (c < cl) & (pc >= cl)))
    add(F, "Darvas box breakout", darvas(h, l, c, 3))

    F = "other charts"
    for m in (1.0, 2.0, 4.0): add(F, f"Renko {m:g} ATR turns", flip(renko(c, atr(h, l, c, 100), m)))
    for n in (2, 3): add(F, f"{n}-line break turns", flip(linebreak(c, n)))

    F = "zones"
    add(F, "supply/demand zone retest", zones(o, h, l, c, A, 80, False)); add(F, "breaker block retest", zones(o, h, l, c, A, 80, True))
    for step in {"GOLD": (10, 50), "US500": (25, 50, 100), "US100": (100, 250, 500)}[s.market]:
        step = step * (1 if c[-1] > 1500 else {"US500": 1 / 10.09, "US100": 1 / 41.45}.get(s.market, 1)); dn, up = np.floor(pc / step) * step, np.ceil(pc / step) * step; nm = f"round number ({step:g})" if c[-1] > 1500 else "round number"
        add(F, nm + " bounce", I((l <= dn) & (c > dn) & (pc > dn), (h >= up) & (c < up) & (pc < up))); add(F, nm + " break", I((c > up) & (pc <= up), (c < dn) & (pc >= dn)))

    F = "classic system"
    sm, em = s.sm, s.endsm; DH, DL, DO, DC = window(b, 0, 1380); RO = window(b, 930, 1320)[2]; r4 = lambda x, f: f(pd.Series(x).shift(1).rolling(4)).to_numpy()
    R = np.maximum(r4(DH, lambda q: q.max()) - r4(DC, lambda q: q.min()), r4(DC, lambda q: q.max()) - r4(DL, lambda q: q.min()))
    for k in (0.3, 0.5, 0.7): a, z = (DO + k * R)[sess], (DO - k * R)[sess]; add(F, f"Dual Thrust {k:g}", I((c > a) & (pc <= a), (c < z) & (pc >= z)))
    pH, pL, pC, pO = (prev(x) for x in (DH, DL, DC, DO)); ss, bs = pH + 0.35 * (pC - pL), pL - 0.35 * (pH - pC); se, be = 1.07 / 2 * (pH + pL) - 0.07 * pL, 1.07 / 2 * (pH + pL) - 0.07 * pH; bb, sb = ss + 0.25 * (ss - bs), bs - 0.25 * (ss - bs)
    g = pd.Series(h).groupby(sess).cummax().to_numpy(), pd.Series(l).groupby(sess).cummin().to_numpy()
    add(F, "R-Breaker trend", I((c > bb[sess]) & (pc <= bb[sess]), (c < sb[sess]) & (pc >= sb[sess]))); add(F, "R-Breaker reversal", I((g[1] < bs[sess]) & (c > be[sess]) & (pc <= be[sess]), (g[0] > ss[sess]) & (c < se[sess]) & (pc >= se[sess])))
    for k in (0.25, 0.5, 1.0): a, z = (DO + k * (pH - pL))[sess], (DO - k * (pH - pL))[sess]; add(F, f"Larry Williams volatility breakout {k:g}", I((c > a) & (pc <= a), (c < z) & (pc >= z)))
    for k in (0.25, 0.5): a, z = (RO + k * (pH - pL))[sess], (RO - k * (pH - pL))[sess]; ok = sm >= 930; add(F, f"volatility breakout from 09:30, {k:g}", first_side(ok & (c > a), ok & (c < z), sess))
    lo20, hi20 = sh(ll(l, 20)), sh(hh(h, 20)); old = sh(argage(-l, 20)) >= 3, sh(argage(h, 20)) >= 3; add(F, "Turtle Soup", I((l < lo20) & old[0] & (c > lo20), (h > hi20) & old[1] & (c < hi20)))
    x, y = (pC - pL) / (pH - pL), (pO - pL) / (pH - pL); add(F, "80-20 reversal", I((y > 0.8)[sess] & (x < 0.2)[sess] & (g[1] < pL[sess]) & (c > pL[sess]) & (pc <= pL[sess]), (y < 0.2)[sess] & (x > 0.8)[sess] & (g[0] > pH[sess]) & (c < pH[sess]) & (pc >= pH[sess])))
    adx = talib.ADX(H_, L_, C_, 14); pdi, mdi = talib.PLUS_DI(H_, L_, C_, 14), talib.MINUS_DI(H_, L_, C_, 14); e20 = e(20)
    add(F, "Holy Grail", I((adx > 30) & (pdi > mdi) & (pl <= sh(e20)) & (c > ph), (adx > 30) & (pdi < mdi) & (ph >= sh(e20)) & (c < pl)))
    k7 = sma(stoch(h, l, c, 7), 4); d10 = sma(k7, 10); add(F, "the Anti", I((d10 > sh(d10, 3)) & (k7 > sh(k7)) & (sh(k7) < sh(k7, 2)) & (k7 < d10 + 10), (d10 < sh(d10, 3)) & (k7 < sh(k7)) & (sh(k7) > sh(k7, 2)) & (k7 > d10 - 10)))
    a, z = pL[sess], pH[sess]; ok = sm >= 930; add(F, "Oops gap reversal", first_side(ok & (RO[sess] < a) & (c > a), ok & (RO[sess] > z) & (c < z), sess))
    add(F, "Sidus (EMA 18/28, WMA 5/8)", state((wma(c, 5) > wma(c, 8)) & (wma(c, 8) > np.maximum(e(18), e(28))), (wma(c, 5) < wma(c, 8)) & (wma(c, 8) < np.minimum(e(18), e(28)))))
    fa, sl = np.array([e(n) for n in (3, 5, 8, 10, 12, 15)]), np.array([e(n) for n in (30, 35, 40, 45, 50, 60)]); add(F, "Guppy averages line up", state(fa.min(0) > sl.max(0), fa.max(0) < sl.min(0)))
    e144, e169, e12 = e(144), e(169), e(12); tu, td = np.maximum(e144, e169), np.minimum(e144, e169); add(F, "Vegas tunnel break", state(e12 > tu, e12 < td)); add(F, "Vegas tunnel pullback", I((e12 > tu) & (l <= tu) & (c > tu) & (pc > tu), (e12 < td) & (h >= td) & (c < td) & (pc < td)))
    add(F, "Wyckoff spring/upthrust in a range", I((adx < 20) & (l < lo20) & (c > lo20), (adx < 20) & (h > hi20) & (c < hi20)))
    mr = sma(c, 80); sd80 = std(c, 80); add(F, "Aberration 80/2", state(c > mr + 2 * sd80, c < mr - 2 * sd80)); kk = sma(ty, 40); add(F, "King Keltner", state((h > kk + sma(tr(h, l, c), 40)) & (kk > sh(kk)), (l < kk - sma(tr(h, l, c), 40)) & (kk < sh(kk))))

    F = "indicator"
    def xs(nm, a, z): add(F, nm, cross(a, z))
    def ob(nm, x, lo, hi): add(F, nm, state(x < lo, x > hi))
    w = np.exp(-((np.arange(21) - 0.85 * 20) ** 2) / (2 * (21 / 6) ** 2)); w /= w.sum(); al = np.full(n_, np.nan); al[20:] = np.convolve(c, w[::-1], "valid"); xs("price crosses ALMA 21", c, al)
    zl = lambda n: ema(2 * c - sh(c, (n - 1) // 2), n); xs("ZLEMA 9/21 cross", zl(9), zl(21)); t3 = talib.T3(C_, 8); xs("price crosses T3 8", c, t3); cm = np.abs(talib.CMO(C_, 9)) / 100; xs("price crosses VIDYA", c, recur(c, cm * 2 / 15, 0)); xs("price crosses McGinley 14", c, recur(c, np.full(n_, 14.0), 1))
    lr = laguerre(c, 0.7); add(F, "Laguerre RSI back through 20/80", I((lr > 20) & (sh(lr) <= 20), (lr < 80) & (sh(lr) >= 80))); m30 = sma(c, 30); dv = c - m30; tii = 100 * rsum(np.maximum(dv, 0), 30) / rsum(np.abs(dv), 30); xs("trend intensity 50 cross", tii, 50)
    cop = wma(np.nan_to_num(100 * (c / sh(c, 14) - 1) + 100 * (c / sh(c, 11) - 1)), 10); xs("Coppock zero cross", cop, 0); x = ema(rng, 9); mass = rsum(x / ema(x, 9), 25); bulge = (rsum((mass > 27).astype(float), 10) > 0) & (mass < 26.5) & (sh(mass) >= 26.5); add(F, "mass index reversal", I(bulge & (e(9) < sh(e(9))), bulge & (e(9) > sh(e(9)))))
    md = (h + l) / 2; emv = sma((md - sh(md)) * rng / np.maximum(v, 1e-9), 14); xs("ease of movement zero cross", emv, 0); tp_ = np.sign(np.nan_to_num(ty - sh(ty))) * v; kv = ema(tp_, 34) - ema(tp_, 55); xs("Klinger signal cross", kv, ema(kv, 13))
    fi = np.nan_to_num(m1) * v; f13, f2 = ema(fi, 13), ema(fi, 2); xs("force index 13 zero cross", f13, 0); add(F, "force index 2 pullback", I((e(22) > sh(e(22))) & (f2 < 0) & (sh(f2) >= 0), (e(22) < sh(e(22))) & (f2 > 0) & (sh(f2) <= 0)))
    sw = lambda x: (x + 2 * sh(x) + 2 * sh(x, 2) + sh(x, 3)) / 6; rvi = sma(np.nan_to_num(sw(c - o)), 10) / sma(np.nan_to_num(sw(rng)), 10); xs("relative vigor cross", rvi, sw(rvi)); bop = sma(np.where(rng > 0, (c - o) / np.where(rng > 0, rng, 1), 0), 14); xs("balance of power zero cross", bop, 0); xs("Qstick zero cross", sma(c - o, 8), 0)
    dmx, dmn = np.maximum(h - ph, 0), np.maximum(pl - l, 0); dem = 100 * sma(np.nan_to_num(dmx), 14) / (sma(np.nan_to_num(dmx), 14) + sma(np.nan_to_num(dmn), 14)); ob("DeMarker 30/70", dem, 30, 70); k = np.arange(10) + 1.0; num = np.full(n_, np.nan); num[9:] = np.convolve(c, k, "valid"); cg = -num / rsum(c, 10); xs("centre of gravity cross", cg, sh(cg))
    it = _itrend(c, 0.07); xs("Ehlers instant trend cross", 2 * it - sh(it, 2), it); x = talib.HT_TRENDMODE(C_); sn, ls_ = talib.HT_SINE(C_); add(F, "Hilbert sine wave cross", cross(sn, ls_)); xs("price crosses Hilbert trendline", c, talib.HT_TRENDLINE(C_)); mm, ff = talib.MAMA(C_, 0.5, 0.05); xs("MAMA/FAMA cross", mm, ff)
    pgo = (c - sma(c, 14)) / ema(tr(h, l, c), 14); ob("pretty good oscillator 3", pgo, -3, 3); add(F, "pretty good oscillator breakout", state(pgo > 3, pgo < -3)); hh_, ll_ = hh(h, 13), ll(l, 13); d_ = c - (hh_ + ll_) / 2; smi = 100 * ema(ema(d_, 25), 2) / (0.5 * ema(ema(hh_ - ll_, 25), 2)); ob("stochastic momentum index 40", smi, -40, 40); xs("stochastic momentum signal cross", smi, ema(smi, 9))
    x = c - sh(c, 5); u, d = rma(np.maximum(np.nan_to_num(x), 0), 20), rma(np.maximum(-np.nan_to_num(x), 0), 20); rmi = 100 * u / (u + d); ob("relative momentum index 30/70", rmi, 30, 70); dsp = 100 * (c / sma(c, 14) - 1); z = (dsp - sma(dsp, 100)) / std(dsp, 100); ob("disparity index 2 SD", z, -2, 2); dpo = sh(c, 11) - sma(c, 20); xs("detrended price zero cross", dpo, 0)
    for n in (5, 14): ao_ = talib.AROONOSC(H_, L_, n); add(F, f"Aroon oscillator {n} extreme", state(ao_ > 90, ao_ < -90))
    gh, gl = ema(h, 34), ema(l, 34); add(F, "EMA 34 wave break", state((c > gh) & (e(34) > sh(e(34))), (c < gl) & (e(34) < sh(e(34))))); add(F, "EMA 34 wave pullback", I((l <= gh) & (c > gh) & (pc > gh) & (gl > sh(gl, 10)), (h >= gl) & (c < gl) & (pc < gl) & (gh < sh(gh, 10))))
    bbw = 4 * std(c, 20) / sma(c, 20); tight = bbw <= ll(bbw, 120); x = rsum(tight.astype(float), 10) > 0; add(F, "Bollinger width at 120-bar low, then break", state(x & (c > sma(c, 20) + 2 * std(c, 20)), x & (c < sma(c, 20) - 2 * std(c, 20))))
    rv = std(np.nan_to_num(m1 / pc), 20); rk = pctrank(rv, 100); add(F, "volatility expansion, follow", I(onset(rk > 95) & (c > sh(c, 5)), onset(rk > 95) & (c < sh(c, 5)))); rr = rsi(c, 14); rl, rh = ll(rr, 50), hh(rr, 50); add(F, "RSI makes a 50-bar extreme", state(rr <= rl, rr >= rh)); add(F, "RSI range shift 60/40", state((rr > 60) & (sh(ll(rr, 20)) > 40), (rr < 40) & (sh(hh(rr, 20)) < 60)))

    F = "levels"
    adr = pd.Series(DH - DL).rolling(14, min_periods=5).mean().shift(1).to_numpy()[sess]; mo = window(b, 360, 375)[2][sess]; do = DO[sess]
    add(F, "day range used up, fade", state((g[0] - g[1] > adr) & (c < g[1] + 0.1 * adr), (g[0] - g[1] > adr) & (c > g[0] - 0.1 * adr)))
    for t1, nm in ((840, "08:00"), (930, "09:30"), (960, "10:00")): add(F, f"midnight open side at {nm}", I((em == t1) & (c > mo), (em == t1) & (c < mo)))
    add(F, "price crosses midnight open", cross(c, np.where(sm >= 375, mo, np.nan))); add(F, "price crosses day open", cross(c, np.where(sm >= 60, do, np.nan))); ro = RO[sess]; add(F, "price crosses cash open", cross(c, np.where(sm >= 960, ro, np.nan)))
    dts = pd.to_datetime(pd.Series(s.date), unit="D"); wk = (dts.dt.isocalendar().year * 100 + dts.dt.isocalendar().week).to_numpy().astype("i8"); wd = dts.dt.dayofweek.to_numpy(); wid = np.r_[0, np.cumsum(wk[1:] != wk[:-1])]
    wh, wl = pd.Series(h).groupby(wid).max().to_numpy(), pd.Series(l).groupby(wid).min().to_numpy(); a, z = prev(wh)[wid], prev(wl)[wid]
    add(F, "prior week high/low break", I((c > a) & (pc <= a), (c < z) & (pc >= z))); add(F, "prior week high/low sweep", I((l < z) & (c > z), (h > a) & (c < a)))
    mon = wd == 0; W = int(wid[-1]) + 1; mh, ml_ = np.full(W, np.nan), np.full(W, np.nan); t = pd.DataFrame({"w": wid[mon], "h": h[mon], "l": l[mon]}).groupby("w").agg({"h": "max", "l": "min"}); mh[t.index], ml_[t.index] = t.h, t.l; a, z = mh[wid], ml_[wid]
    add(F, "Monday range break", I((wd > 0) & (c > a) & (pc <= a), (wd > 0) & (c < z) & (pc >= z))); add(F, "Monday range sweep", I((wd > 0) & (l < z) & (c > z), (wd > 0) & (h > a) & (c < a)))
    vl, vh, poc = (prev(x)[sess] for x in value_area(b, 930, 1320)); tch = lambda q: I((l <= q) & (c > q) & (pc > q), (h >= q) & (c < q) & (pc < q))
    add(F, "prior POC bounce", tch(poc)); add(F, "prior POC cross", cross(c, poc)); add(F, "prior value area edge bounce", I((l <= vl) & (c > vl) & (pc > vl), (h >= vh) & (c < vh) & (pc < vh))); add(F, "prior value area break", I((c > vh) & (pc <= vh), (c < vl) & (pc >= vl)))
    pS = lambda f: f[sess]; wp = (pH + pL + 2 * DO) / 4; add(F, "Woodie pivot bounce", tch(pS(wp))); dx_ = np.where(pC < pO, pH + 2 * pL + pC, np.where(pC > pO, 2 * pH + pL + pC, pH + pL + 2 * pC)); add(F, "DeMark pivot range break", I((c > pS(dx_ / 2 - pL)) & (pc <= pS(dx_ / 2 - pL)), (c < pS(dx_ / 2 - pH)) & (pc >= pS(dx_ / 2 - pH))))

    F = "calendar"
    for d in range(5):
        nm = "Mon Tue Wed Thu Fri".split()[d]
        add(F, f"buy {nm} 18:30 the evening before", ((wd == d) & (em == 30)).astype("i1")); add(F, f"buy {nm} 09:30", ((wd == d) & (em == 930)).astype("i1"))
    u, inv = np.unique(s.date, return_inverse=True); um = pd.to_datetime(pd.Series(u), unit="D"); cnt = um.groupby(um.dt.to_period("M")).cumcount().to_numpy(); add(F, "buy the first 3 days of the month, 09:30", ((cnt < 3)[inv] & (em == 930)).astype("i1")); add(F, "buy from the 25th on, 09:30", ((dts.dt.day.to_numpy() >= 25) & (em == 930)).astype("i1"))
    return out

@njit(cache=True)
def _itrend(c, a):
    y = c.copy()
    for i in range(2, len(c)):
        if i < 7: y[i] = (c[i] + 2 * c[i - 1] + c[i - 2]) / 4
        else: y[i] = (a - a * a / 4) * c[i] + 0.5 * a * a * c[i - 1] - (a - 0.75 * a * a) * c[i - 2] + 2 * (1 - a) * y[i - 1] - (1 - a) ** 2 * y[i - 2]
    return y

def states(s, daily=None):
    """Confirmation filters. Directional ones are +1/-1 (used both with and against the trade); regimes are on/off."""
    from signals import context
    np.seterr(all="ignore")
    o, h, l, c, v, b, sess = s.o, s.h, s.l, s.c, s.v, s.base, s.sess; A = atr(h, l, c); ty = (h + l + c) / 3; D, G = [], []
    sg = lambda x: np.where(np.isnan(x), 0, np.sign(x)).astype("i1"); e = lambda n: ema(c, n)
    d = lambda nm, x: D.append((nm, x if x.dtype == np.int8 else sg(x))); g = lambda nm, x: G.append((nm, np.asarray(x, bool)))
    for n in (20, 50, 200, 600): d(f"price vs EMA {n}", c - e(n))
    d("EMA 20 vs 50", e(20) - e(50)); d("EMA 50 vs 200", e(50) - e(200)); d("Supertrend 10/3", supertrend(h, l, c, atr(h, l, c, 10), 3.0)); d("Parabolic SAR", psar(h, l, c, 0.02, 0.2))
    m = e(12) - e(26); d("MACD above zero", m); d("MACD above signal", m - ema(m, 9)); r = rsi(c, 14); d("RSI 14 above 50", r - 50); d("RSI on 4x timeframe", rsi(c, 56) - 50)
    d("DMI side", talib.PLUS_DI(h, l, c, 14) - talib.MINUS_DI(h, l, c, 14)); new = np.r_[True, sess[1:] != sess[:-1]]; vw, vs = sessvwap(ty, v, new); d("price vs VWAP", c - vw)
    tk, kj = (hh(h, 9) + ll(l, 9)) / 2, (hh(h, 26) + ll(l, 26)) / 2; sa, sb = sh((tk + kj) / 2, 26), sh((hh(h, 52) + ll(l, 52)) / 2, 26); d("Ichimoku cloud", np.where(c > np.maximum(sa, sb), 1.0, np.where(c < np.minimum(sa, sb), -1.0, 0.0)))
    fx, _, _, cx = heikin(o, h, l, c); d("Heikin-Ashi colour", cx - fx); ob = np.cumsum(np.sign(np.diff(c, prepend=c[0])) * v); d("OBV vs its EMA", ob - ema(ob, 20)); hm = hma(c, 55); d("Hull 55 slope", hm - sh(hm)); d("regression 50 slope", linreg(c, 50)[1]); d("stochastic above 50", stoch(h, l, c, 14) - 50)
    DH, DL, DO, DC = window(b, 0, 1380); d("prior day up", (prev(DC) - prev(DO))[sess]); d("price vs day open", c - DO[sess]); ro = window(b, 930, 1320)[2][sess]; d("price vs cash open", np.where(s.sm >= 930, c - ro, np.nan)); d("price vs prior close", c - prev(DC)[sess])
    t1, t2, bk = context(s, daily); d("daily trend (20 days)", t2); d("last bar colour", c - o)
    ax = talib.ADX(h.astype("f8"), l.astype("f8"), c.astype("f8"), 14); g("ADX over 25", ax > 25); g("ADX under 20", ax < 20); q = pctrank(A, 200); g("high volatility", q > 70); g("low volatility", q < 30); va = v / sma(v, 50); g("volume above average", va > 1.3); g("volume below average", va < 0.7)
    sd = std(c, 20); g("squeeze on", 2 * sd < 1.5 * sma(tr(h, l, c), 20)); adr = pd.Series(DH - DL).rolling(14, min_periods=5).mean().shift(1).to_numpy()[sess]; x = (pd.Series(h).groupby(sess).cummax() - pd.Series(l).groupby(sess).cummin()).to_numpy() / adr; g("day range under half of normal", x < 0.5); g("day range over normal", x > 1.0)
    for j, nm in enumerate(("Asia", "London", "New York morning", "New York afternoon"), 1): g(nm, bk == j)
    em = s.endsm; g("09:30-10:30 only", (em > 930) & (em <= 990)); g("lunch 11:30-13:30", (em > 1050) & (em <= 1170)); g("15:00-16:00", (em > 1260) & (em <= 1320))
    wd = pd.to_datetime(pd.Series(s.date), unit="D").dt.dayofweek.to_numpy()
    for j, nm in enumerate(("Monday", "Tuesday", "Wednesday", "Thursday", "Friday")): g(nm, wd == j)
    return D, G
