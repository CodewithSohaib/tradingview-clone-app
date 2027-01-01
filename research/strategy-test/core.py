"""Indicator primitives. Every function at bar i uses bars 0..i only."""
import numpy as np
from numba import njit

@njit(cache=True)
def ema(x, n, a=-1.0):
    a = 2.0 / (n + 1) if a < 0 else a
    y = np.full(len(x), np.nan); s = np.nan; k = 0
    for i in range(len(x)):
        v = x[i]
        if np.isnan(v):
            y[i] = s if k >= n else np.nan
            continue
        s = v if np.isnan(s) else s + a * (v - s)
        k += 1
        if k >= n: y[i] = s
    return y

def rma(x, n): return ema(x, n, 1.0 / n)

@njit(cache=True)
def sma(x, n):
    y = np.full(len(x), np.nan); s = 0.0; k = 0
    for i in range(len(x)):
        v = x[i]
        if np.isnan(v): s = 0.0; k = 0; continue
        s += v; k += 1
        if k > n: s -= x[i - n]; k = n
        if k == n: y[i] = s / n
    return y

@njit(cache=True)
def std(x, n):
    y = np.full(len(x), np.nan)
    m = 0.0; s2 = 0.0; k = 0; ref = 0.0
    for i in range(len(x)):
        v = x[i]
        if np.isnan(v): m = 0.0; s2 = 0.0; k = 0; continue
        if k == 0: ref = v
        d = v - ref; m += d; s2 += d * d; k += 1
        if k > n:
            d = x[i - n] - ref; m -= d; s2 -= d * d; k = n
        if k == n:
            q = s2 / n - (m / n) ** 2
            y[i] = np.sqrt(q) if q > 0 else 0.0
        if k == n and i % 512 == 0:                 # re-anchor so rounding error cannot build up
            ref = v; m = 0.0; s2 = 0.0
            for j in range(i - n + 1, i + 1):
                d = x[j] - ref; m += d; s2 += d * d
    return y

@njit(cache=True)
def wma(x, n):
    y = np.full(len(x), np.nan); w = n * (n + 1) / 2
    for i in range(n - 1, len(x)):
        s = 0.0
        for j in range(n): s += x[i - j] * (n - j)
        y[i] = s / w
    return y

def hma(x, n): return wma(2 * wma(x, n // 2) - wma(x, n), int(np.sqrt(n)))

@njit(cache=True)
def hh(x, n):
    """Highest of the last n values, current bar included."""
    N = len(x); y = np.full(N, np.nan); q = np.empty(N, np.int64); a = 0; b = 0
    for i in range(N):
        while b > a and x[q[b - 1]] <= x[i]: b -= 1
        q[b] = i; b += 1
        if q[a] <= i - n: a += 1
        if i >= n - 1: y[i] = x[q[a]]
    return y

def ll(x, n): return -hh(-x, n)

@njit(cache=True)
def argage(x, n):
    """Bars since the highest of the last n+1 values (latest one wins ties)."""
    N = len(x); y = np.full(N, np.nan)
    for i in range(n, N):
        b = 0
        for j in range(1, n + 1):
            if x[i - j] > x[i - b]: b = j
        y[i] = b
    return y

def sh(x, k=1):
    y = np.empty_like(x); y[k:] = x[:-k]
    y[:k] = np.nan if x.dtype.kind == "f" else 0
    return y

def rsum(x, n): return sma(x, n) * n

def tr(h, l, c):
    p = sh(c); p[0] = c[0]
    return np.maximum(h, p) - np.minimum(l, p)

def atr(h, l, c, n=14): return rma(tr(h, l, c), n)

def rsi(c, n):
    d = np.diff(c, prepend=c[0]); d[0] = np.nan
    u, v = rma(np.where(np.isnan(d), np.nan, np.maximum(d, 0)), n), rma(np.where(np.isnan(d), np.nan, np.maximum(-d, 0)), n)
    with np.errstate(all="ignore"):
        return np.where(u + v > 0, 100 * u / (u + v), np.where(np.isnan(u), np.nan, 50.0))

def stoch(h, l, c, n):
    a, b = hh(h, n), ll(l, n)
    with np.errstate(all="ignore"): return np.where(a > b, 100 * (c - b) / (a - b), np.where(np.isnan(a), np.nan, 50.0))

@njit(cache=True)
def linreg(x, n):
    """Value and slope of the least-squares line over the last n bars."""
    N = len(x); v = np.full(N, np.nan); s = np.full(N, np.nan)
    sx = n * (n - 1) / 2; sxx = (n - 1) * n * (2 * n - 1) / 6; d = n * sxx - sx * sx
    for i in range(n - 1, N):
        sy = 0.0; sxy = 0.0
        for j in range(n):
            y = x[i - n + 1 + j]; sy += y; sxy += j * y
        b = (n * sxy - sx * sy) / d
        s[i] = b; v[i] = (sy - b * sx) / n + b * (n - 1)
    return v, s

@njit(cache=True)
def supertrend(h, l, c, a, m):
    N = len(c); d = np.zeros(N, np.int8); up = np.nan; dn = np.nan; s = 0
    for i in range(N):
        if np.isnan(a[i]): continue
        mid = (h[i] + l[i]) / 2; u = mid + m * a[i]; w = mid - m * a[i]
        if s == 0: up, dn, s = u, w, 1
        else:
            pu, pd = up, dn
            up = u if (u < pu or c[i - 1] > pu) else pu
            dn = w if (w > pd or c[i - 1] < pd) else pd
            if s == 1 and c[i] < dn: s = -1
            elif s == -1 and c[i] > up: s = 1
        d[i] = s
    return d

@njit(cache=True)
def psar(h, l, c, step, mx):
    N = len(c); d = np.zeros(N, np.int8); s = 1; af = step; ep = h[0]; p = l[0]
    for i in range(1, N):
        p = p + af * (ep - p)
        if s == 1:
            p = min(p, l[i - 1], l[i - 2] if i > 1 else l[i - 1])
            if l[i] < p: s = -1; p = ep; ep = l[i]; af = step
            elif h[i] > ep: ep = h[i]; af = min(mx, af + step)
        else:
            p = max(p, h[i - 1], h[i - 2] if i > 1 else h[i - 1])
            if h[i] > p: s = 1; p = ep; ep = h[i]; af = step
            elif l[i] < ep: ep = l[i]; af = min(mx, af + step)
        d[i] = s
    return d

@njit(cache=True)
def utbot(c, a, key):
    N = len(c); d = np.zeros(N, np.int8); ts = 0.0; s = 0
    for i in range(1, N):
        if np.isnan(a[i]): ts = c[i]; continue
        k = key * a[i]; p = ts
        if c[i] > p and c[i - 1] > p: ts = max(p, c[i] - k)
        elif c[i] < p and c[i - 1] < p: ts = min(p, c[i] + k)
        elif c[i] > p: ts = c[i] - k
        else: ts = c[i] + k
        if c[i] > ts and c[i - 1] <= p: s = 1
        elif c[i] < ts and c[i - 1] >= p: s = -1
        d[i] = s
    return d

@njit(cache=True)
def chandelier(h, l, c, a, hn, ln, m):
    N = len(c); d = np.zeros(N, np.int8); L = np.nan; S = np.nan; s = 1
    for i in range(1, N):
        if np.isnan(a[i]) or np.isnan(hn[i]): continue
        x = hn[i] - m * a[i]; y = ln[i] + m * a[i]; pl, ps = L, S
        L = x if np.isnan(pl) else (max(x, pl) if c[i - 1] > pl else x)
        S = y if np.isnan(ps) else (min(y, ps) if c[i - 1] < ps else y)
        if c[i] > ps: s = 1
        elif c[i] < pl: s = -1
        d[i] = s
    return d

@njit(cache=True)
def kama(c, n, f, s):
    N = len(c); y = np.full(N, np.nan); a = 2 / (f + 1); b = 2 / (s + 1); k = c[0]
    for i in range(n, N):
        vol = 0.0
        for j in range(n): vol += abs(c[i - j] - c[i - j - 1])
        e = abs(c[i] - c[i - n]) / vol if vol > 0 else 0.0
        k = k + (e * (a - b) + b) ** 2 * (c[i] - k); y[i] = k
    return y

@njit(cache=True)
def rangefilter(c, r):
    N = len(c); d = np.zeros(N, np.int8); f = np.nan; s = 0
    for i in range(N):
        if np.isnan(r[i]): continue
        if np.isnan(f): f = c[i]; continue
        p = f
        f = max(p, c[i] - r[i]) if c[i] > p else min(p, c[i] + r[i])
        if f > p and c[i] > f: s = 1
        elif f < p and c[i] < f: s = -1
        d[i] = s
    return d

@njit(cache=True)
def pivots(h, l, k):
    """Last confirmed swing high and low known at each bar (a swing needs k bars after it)."""
    N = len(h); H = np.full(N, np.nan); L = np.full(N, np.nan); hi = np.full(N, -1); li = np.full(N, -1)
    a = np.nan; b = np.nan; ai = -1; bi = -1
    for i in range(2 * k, N):
        m = i - k; oh = True; ol = True
        for j in range(1, k + 1):
            if h[m - j] >= h[m] or h[m + j] > h[m]: oh = False
            if l[m - j] <= l[m] or l[m + j] < l[m]: ol = False
        if oh: a = h[m]; ai = m
        if ol: b = l[m]; bi = m
        H[i] = a; L[i] = b; hi[i] = ai; li[i] = bi
    return H, L, hi, li

@njit(cache=True)
def divergence(h, l, osc, k, lo, hi, maxgap):
    """Price makes a lower low while the oscillator makes a higher low (and the mirror)."""
    N = len(h); s = np.zeros(N, np.int8); pl = -1; ph = -1
    for i in range(2 * k, N):
        m = i - k; oh = True; ol = True
        for j in range(1, k + 1):
            if h[m - j] >= h[m] or h[m + j] > h[m]: oh = False
            if l[m - j] <= l[m] or l[m + j] < l[m]: ol = False
        if ol:
            if pl >= 0 and m - pl <= maxgap and l[m] < l[pl] and osc[m] > osc[pl] and osc[pl] < lo: s[i] = 1
            pl = m
        if oh:
            if ph >= 0 and m - ph <= maxgap and h[m] > h[ph] and osc[m] < osc[ph] and osc[ph] > hi: s[i] = -1
            ph = m
    return s

@njit(cache=True)
def tdsetup(c, n):
    N = len(c); s = np.zeros(N, np.int8); u = 0; d = 0
    for i in range(4, N):
        if c[i] < c[i - 4]: d += 1; u = 0
        elif c[i] > c[i - 4]: u += 1; d = 0
        else: u = 0; d = 0
        if d == n: s[i] = 1
        if u == n: s[i] = -1
    return s

@njit(cache=True)
def fvg(h, l, c, a, minsize, life, mode):
    """mode 0: trade with the gap as it forms; 1: first pullback into the gap that holds; 2: gap fails (inversion)."""
    N = len(c); s = np.zeros(N, np.int8); bt = bb = st = sb = np.nan; bi = si = -10**9
    for i in range(2, N):
        if np.isnan(a[i]): continue
        if mode == 1:
            if i - bi <= life and l[i] <= bt:
                if c[i] > bb: s[i] = 1
                bi = -10**9
            elif i - si <= life and h[i] >= sb:
                if c[i] < st: s[i] = -1
                si = -10**9
        elif mode == 2:
            if i - bi <= life and c[i] < bb: s[i] = -1; bi = -10**9
            elif i - si <= life and c[i] > st: s[i] = 1; si = -10**9
        if l[i] - h[i - 2] > minsize * a[i]:
            bt = l[i]; bb = h[i - 2]; bi = i
            if mode == 0: s[i] = 1
        elif l[i - 2] - h[i] > minsize * a[i]:
            st = l[i - 2]; sb = h[i]; si = i
            if mode == 0: s[i] = -1
    return s

@njit(cache=True)
def sweep_mss(h, l, c, lo, hi, look, life):
    """Sweep of the prior extreme, then a close through the last `look` bars' other side."""
    N = len(c); s = np.zeros(N, np.int8); bi = si = -10**9; bl = sl = 0.0
    for i in range(look + 1, N):
        if i - bi <= life and i > bi and c[i] > bl: s[i] = 1; bi = -10**9
        elif i - si <= life and i > si and c[i] < sl: s[i] = -1; si = -10**9
        if l[i] < lo[i - 1] and c[i] > lo[i - 1]:
            bi = i; bl = h[i]
            for j in range(1, look): bl = max(bl, h[i - j])
        if h[i] > hi[i - 1] and c[i] < hi[i - 1]:
            si = i; sl = l[i]
            for j in range(1, look): sl = min(sl, l[i - j])
    return s

@njit(cache=True)
def orderblock(o, h, l, c, SH, SL, life, fib):
    """fib=0: first retest of the last opposite candle before a break of structure.
       fib>0: first pullback to that retracement of the breaking leg."""
    N = len(c); s = np.zeros(N, np.int8); z1 = z2 = 0.0; zi = -10**9; zd = 0; lastH = lastL = np.nan
    for i in range(3, N):
        if zd == 1 and i - zi <= life and l[i] <= z1:
            if c[i] > z2: s[i] = 1
            zd = 0
        elif zd == -1 and i - zi <= life and h[i] >= z1:
            if c[i] < z2: s[i] = -1
            zd = 0
        if not np.isnan(SH[i]) and c[i] > SH[i] and c[i - 1] <= SH[i] and SH[i] != lastH:
            lastH = SH[i]
            if fib > 0 and not np.isnan(SL[i]): z1 = h[i] - fib * (h[i] - SL[i]); z2 = SL[i]; zi = i; zd = 1
            elif fib == 0:
                for j in range(i, max(i - 20, 0), -1):
                    if c[j] < o[j]: z1 = h[j]; z2 = l[j]; zi = i; zd = 1; break
        elif not np.isnan(SL[i]) and c[i] < SL[i] and c[i - 1] >= SL[i] and SL[i] != lastL:
            lastL = SL[i]
            if fib > 0 and not np.isnan(SH[i]): z1 = l[i] + fib * (SH[i] - l[i]); z2 = SH[i]; zi = i; zd = -1
            elif fib == 0:
                for j in range(i, max(i - 20, 0), -1):
                    if c[j] > o[j]: z1 = l[j]; z2 = h[j]; zi = i; zd = -1; break
    return s

@njit(cache=True)
def heikin(o, h, l, c):
    N = len(c); ho = np.empty(N); hc = (o + h + l + c) / 4; ho[0] = (o[0] + c[0]) / 2
    for i in range(1, N): ho[i] = (ho[i - 1] + hc[i - 1]) / 2
    return ho, np.maximum(h, np.maximum(ho, hc)), np.minimum(l, np.minimum(ho, hc)), hc

@njit(cache=True)
def sessvwap(p, v, start):
    """VWAP and its volume-weighted deviation, restarted wherever `start` is true."""
    N = len(p); w = np.full(N, np.nan); sd = np.full(N, np.nan); V = A = B = 0.0; ref = p[0]; on = False
    for i in range(N):
        if start[i]: V = A = B = 0.0; ref = p[i]; on = True
        if not on: continue
        q = v[i] if v[i] > 0 else 1e-9; d = p[i] - ref
        V += q; A += q * d; B += q * d * d
        w[i] = ref + A / V; sd[i] = np.sqrt(max(B / V - (A / V) ** 2, 0.0))
    return w, sd

@njit(cache=True)
def supersmooth(x, n):
    a = np.exp(-1.414 * np.pi / n); b = 2 * a * np.cos(1.414 * np.pi / n); c2 = b; c3 = -a * a; c1 = 1 - c2 - c3
    y = x.copy()
    for i in range(2, len(x)): y[i] = c1 * (x[i] + x[i - 1]) / 2 + c2 * y[i - 1] + c3 * y[i - 2]
    return y

@njit(cache=True)
def fisher(h, l, n, a, b):
    N = len(h); f = np.zeros(N); v = 0.0; m = (h + l) / 2
    for i in range(n, N):
        r = a[i] - b[i]; v = 0.66 * ((m[i] - b[i]) / r - 0.5 if r > 0 else 0.0) + 0.67 * v
        v = min(max(v, -0.999), 0.999); f[i] = 0.5 * np.log((1 + v) / (1 - v)) + 0.5 * f[i - 1]
    return f

@njit(cache=True)
def qqe(rs, w):
    """Trailing line on a smoothed RSI; returns the side."""
    N = len(rs); d = np.zeros(N, np.int8); t = np.nan; s = 0
    for i in range(1, N):
        if np.isnan(rs[i]) or np.isnan(w[i]) or np.isnan(rs[i - 1]): continue
        if np.isnan(t): t = rs[i]; continue
        p = t
        if rs[i] > p and rs[i - 1] > p: t = max(p, rs[i] - w[i])
        elif rs[i] < p and rs[i - 1] < p: t = min(p, rs[i] + w[i])
        elif rs[i] > p: t = rs[i] - w[i]
        else: t = rs[i] + w[i]
        s = 1 if rs[i] > t else -1
        d[i] = s
    return d

@njit(cache=True)
def nwe(c, n, bw):
    N = len(c); y = np.full(N, np.nan); w = np.exp(-(np.arange(n) ** 2) / (2 * bw * bw)); W = w.sum()
    for i in range(n - 1, N):
        s = 0.0
        for j in range(n): s += w[j] * c[i - j]
        y[i] = s / W
    return y

@njit(cache=True)
def streak(c):
    """Signed count of consecutive closes up (+) or down (-)."""
    N = len(c); y = np.zeros(N); k = 0
    for i in range(1, N):
        if c[i] > c[i - 1]: k = k + 1 if k > 0 else 1
        elif c[i] < c[i - 1]: k = k - 1 if k < 0 else -1
        else: k = 0
        y[i] = k
    return y

@njit(cache=True)
def pctrank(x, n):
    N = len(x); y = np.full(N, np.nan)
    for i in range(n, N):
        k = 0
        for j in range(1, n + 1):
            if x[i - j] < x[i]: k += 1
        y[i] = 100.0 * k / n
    return y

@njit(cache=True)
def onset(a):
    """True only on the bar where a condition turns true."""
    b = a.copy()
    for i in range(1, len(a)): b[i] = a[i] and not a[i - 1]
    return b

@njit(cache=True)
def meandev(x, m, n):
    y = np.full(len(x), np.nan)
    for i in range(n - 1, len(x)):
        q = 0.0
        for j in range(n): q += abs(x[i - j] - m[i])
        y[i] = q / n
    return y
