"""The strategy library. Each entry is (family, name, signal) with signal +1 buy, -1 sell, 0 nothing, decided at the bar's close.
Everything is also run upside down (fade instead of follow), with trend filters and session filters, by the engine."""
import numpy as np, pandas as pd
from numba import njit
from core import *

def I(up, dn): return np.asarray(up, bool).astype("i1") - np.asarray(dn, bool).astype("i1")
def cross(a, b):
    b = np.broadcast_to(np.asarray(b, float), a.shape)
    pa, pb = sh(a), sh(np.array(b))
    return I((a > b) & (pa <= pb), (a < b) & (pa >= pb))
def flip(d):
    p = sh(d); return np.where((d != p) & (p != 0), d, 0).astype("i1")
def state(up, dn): return I(onset(np.asarray(up, bool)), onset(np.asarray(dn, bool)))

@njit(cache=True)
def first_side(up, dn, sess):
    """First qualifying bar of the day only, whichever side comes first."""
    s = np.zeros(len(up), np.int8); done = -1
    for i in range(len(up)):
        if sess[i] != done and (up[i] or dn[i]): s[i] = 1 if up[i] else -1; done = sess[i]
    return s

@njit(cache=True)
def failed_break(c, hi, lo, ok, sess):
    """Close beyond the range, then the first close back inside it: trade the failure."""
    s = np.zeros(len(c), np.int8); st = 0; cur = -1
    for i in range(len(c)):
        if sess[i] != cur: cur = sess[i]; st = 0
        if not ok[i] or np.isnan(hi[i]): continue
        if st == 1 and c[i] < hi[i]: s[i] = -1; st = 0
        elif st == -1 and c[i] > lo[i]: s[i] = 1; st = 0
        elif c[i] > hi[i]: st = 1
        elif c[i] < lo[i]: st = -1
    return s

def window(b, a0, a1):
    """High, low, open, close of base bars between two session minutes, one value per session."""
    S = int(b.sess[-1]) + 1; m = np.flatnonzero((b.sm >= a0) & (b.sm < a1)); H, L, O, C = (np.full(S, np.nan) for _ in range(4))
    if len(m):
        g = b.sess[m]; cut = np.flatnonzero(np.r_[True, g[1:] != g[:-1]]); e = np.r_[cut[1:], len(g)] - 1; k = g[cut]
        H[k], L[k], O[k], C[k] = np.maximum.reduceat(b.h[m], cut), np.minimum.reduceat(b.l[m], cut), b.o[m][cut], b.c[m][e]
    return H, L, O, C

def prev(x):
    return np.r_[np.nan, x[:-1]]

def value_area(b, a0, a1, share=0.7, bins=60):
    """Volume-profile value area per session, from base bars."""
    S = int(b.sess[-1]) + 1; lo_, hi_, poc = np.full(S, np.nan), np.full(S, np.nan), np.full(S, np.nan)
    m = (b.sm >= a0) & (b.sm < a1); idx = np.flatnonzero(m); g = b.sess[idx]
    if not len(idx): return lo_, hi_, poc
    cut = np.flatnonzero(np.r_[True, g[1:] != g[:-1]]); end = np.r_[cut[1:], len(g)]
    for a, z in zip(cut, end):
        k = idx[a:z]; p = (b.h[k] + b.l[k] + b.c[k]) / 3; lo, hi = p.min(), p.max()
        if hi <= lo: continue
        v, e = np.histogram(p, bins, (lo, hi), weights=b.v[k] + 1e-9); i = j = int(v.argmax()); tot = v[i]; goal = share * v.sum()
        while tot < goal:
            x = v[i - 1] if i > 0 else -1; y = v[j + 1] if j < bins - 1 else -1
            if x >= y: i -= 1; tot += x
            else: j += 1; tot += y
        s = g[a]; lo_[s], hi_[s], poc[s] = e[i], e[j + 1], (e[int(v.argmax())] + e[int(v.argmax()) + 1]) / 2
    return lo_, hi_, poc

def library(s):
    np.seterr(all="ignore")
    o, h, l, c, v, b, sess = s.o, s.h, s.l, s.c, s.v, s.base, s.sess
    gold = s.market == "GOLD"; tf = s.tf // 60
    out = []
    def add(f, n, x): out.append((f, n, np.asarray(x, "i1")))
    A = atr(h, l, c); T = tr(h, l, c); ty = (h + l + c) / 3; rng = h - l; body = np.abs(c - o); pc = sh(c)
    E = {n: ema(c, n) for n in (5, 8, 9, 13, 20, 21, 26, 34, 50, 55, 100, 200)}; M = {n: sma(c, n) for n in (5, 10, 20, 30, 50, 100, 200)}
    R14, R7, R3, R2 = rsi(c, 14), rsi(c, 7), rsi(c, 3), rsi(c, 2); sd20 = std(c, 20)
    up, dn = c > o, c < o; us = h - np.maximum(o, c); ls = np.minimum(o, c) - l

    # ---- trend following
    F = "trend"
    for a, z in ((5, 13), (8, 21), (9, 21), (20, 50), (50, 200)): add(F, f"EMA {a}/{z} cross", cross(E[a], E[z]))
    for a, z in ((5, 20), (10, 30), (20, 50), (50, 200)): add(F, f"SMA {a}/{z} cross", cross(M[a], M[z]))
    for n in (9, 20, 50, 100, 200): add(F, f"price crosses EMA {n}", cross(c, E[n]))
    for n in (9, 21, 55): d = np.sign(np.diff(hma(c, n), prepend=np.nan)); add(F, f"Hull MA {n} turns", flip(np.nan_to_num(d).astype("i1")))
    d9, d21 = (2 * ema(c, n) - ema(ema(c, n), n) for n in (9, 21)); add(F, "DEMA 9/21 cross", cross(d9, d21))
    t9, t21 = (3 * ema(c, n) - 3 * ema(ema(c, n), n) + ema(ema(ema(c, n), n), n) for n in (9, 21)); add(F, "TEMA 9/21 cross", cross(t9, t21))
    add(F, "price crosses KAMA 10", cross(c, kama(c, 10, 2, 30)))
    macd = ema(c, 12) - E[26]; msig = ema(macd, 9); hist = macd - msig
    for a, z, g in ((12, 26, 9), (3, 10, 16), (8, 17, 9)): x = ema(c, a) - ema(c, z); add(F, f"MACD {a}/{z}/{g} signal cross", cross(x, ema(x, g)))
    mc = cross(macd, msig); add(F, "MACD cross below/above zero", I((mc > 0) & (macd < 0), (mc < 0) & (macd > 0))); add(F, "MACD zero cross", cross(macd, 0))
    add(F, "MACD histogram turns", I((hist > sh(hist)) & (sh(hist) <= sh(hist, 2)) & (hist < 0), (hist < sh(hist)) & (sh(hist) >= sh(hist, 2)) & (hist > 0)))
    st = {}
    for n, m in ((7, 2.0), (10, 1.0), (10, 2.0), (10, 3.0), (14, 4.0)): st[n, m] = supertrend(h, l, c, atr(h, l, c, n), m); add(F, f"Supertrend {n}/{m:g} flip", flip(st[n, m]))
    ps = psar(h, l, c, 0.02, 0.2); add(F, "Parabolic SAR flip", flip(ps)); add(F, "Parabolic SAR slow flip", flip(psar(h, l, c, 0.01, 0.1)))
    upm, dnm = np.diff(h, prepend=np.nan), -np.diff(l, prepend=np.nan); a14 = rma(T, 14)
    pdi, mdi = 100 * rma(np.where((upm > dnm) & (upm > 0), upm, 0.0), 14) / a14, 100 * rma(np.where((dnm > upm) & (dnm > 0), dnm, 0.0), 14) / a14
    adx = rma(100 * np.abs(pdi - mdi) / (pdi + mdi), 14); x = cross(pdi, mdi); add(F, "DMI cross", x); add(F, "DMI cross, ADX>25", x * (adx > 25))
    add(F, "ADX rises through 25", I((adx > 25) & (sh(adx) <= 25) & (pdi > mdi), (adx > 25) & (sh(adx) <= 25) & (pdi < mdi)))
    tk, kj = (hh(h, 9) + ll(l, 9)) / 2, (hh(h, 26) + ll(l, 26)) / 2; sa, sb = sh((tk + kj) / 2, 26), sh((hh(h, 52) + ll(l, 52)) / 2, 26)
    add(F, "Ichimoku TK cross", cross(tk, kj)); add(F, "Ichimoku cloud breakout", state(c > np.maximum(sa, sb), c < np.minimum(sa, sb))); add(F, "price crosses Kijun", cross(c, kj))
    au, ad = 100 * (25 - argage(h, 25)) / 25, 100 * (25 - argage(-l, 25)) / 25; add(F, "Aroon 25 cross", cross(au, ad))
    vp, vm = rsum(np.abs(h - sh(l)), 14), rsum(np.abs(l - sh(h)), 14); add(F, "Vortex 14 cross", cross(vp, vm))
    e3 = ema(ema(ema(c, 15), 15), 15); tx = (e3 / sh(e3) - 1) * 1e4; add(F, "TRIX 15 signal cross", cross(tx, ema(tx, 9)))
    for n in (10, 20): add(F, f"ROC {n} zero cross", cross(c - sh(c, n), 0))
    md = (h + l) / 2; ao = sma(md, 5) - sma(md, 34); add(F, "Awesome oscillator zero cross", cross(ao, 0))
    add(F, "Awesome oscillator saucer", I((ao > 0) & (ao > sh(ao)) & (sh(ao) < sh(ao, 2)), (ao < 0) & (ao < sh(ao)) & (sh(ao) > sh(ao, 2))))
    jaw, teeth, lips = sh(rma(md, 13), 8), sh(rma(md, 8), 5), sh(rma(md, 5), 3); add(F, "Alligator opens", state((lips > teeth) & (teeth > jaw), (lips < teeth) & (teeth < jaw)))
    for n in (20, 50): add(F, f"linear regression {n} slope flip", cross(linreg(c, n)[1], 0))
    for a, z in ((9, 21), (20, 50), (50, 200)): add(F, f"pullback to EMA {a} in EMA {z} trend", I((E[a] > E[z]) & (l <= E[a]) & (c > E[a]) & (pc > E[a]), (E[a] < E[z]) & (h >= E[a]) & (c < E[a]) & (pc < E[a])))
    rb = [E[n] for n in (8, 13, 21, 34, 55)]; add(F, "EMA ribbon 8-55 lines up", state(np.all([x > y for x, y in zip(rb, rb[1:])], 0), np.all([x < y for x, y in zip(rb, rb[1:])], 0)))
    e13 = E[13]; add(F, "Elder impulse turns", state((e13 > sh(e13)) & (hist > sh(hist)), (e13 < sh(e13)) & (hist < sh(hist))))
    bp, brp = h - e13, l - e13; add(F, "Elder-ray", I((e13 > sh(e13)) & (brp < 0) & (brp > sh(brp)) & (sh(brp) <= sh(brp, 2)), (e13 < sh(e13)) & (bp > 0) & (bp < sh(bp)) & (sh(bp) >= sh(bp, 2))))
    add(F, "chandelier exit 22/3 flip", flip(chandelier(h, l, c, atr(h, l, c, 22), hh(h, 22), ll(l, 22), 3.0)))
    add(F, "RSI 14 crosses 50", cross(R14, 50)); m1 = np.diff(c, prepend=np.nan); tsi = ema(ema(m1, 25), 13) / ema(ema(np.abs(m1), 25), 13); add(F, "TSI signal cross", cross(tsi, ema(tsi, 7)))
    roc = lambda n: c / sh(c, n) - 1; kst = sma(roc(10), 10) + 2 * sma(roc(15), 10) + 3 * sma(roc(20), 10) + 4 * sma(roc(30), 15); add(F, "KST signal cross", cross(kst, sma(kst, 9)))
    add(F, "VWMA/SMA 20 cross", cross(sma(c * v, 20) / sma(v, 20), M[20]))
    a10 = atr(h, l, c, 10)
    for k in (1.0, 2.0, 3.0): add(F, f"UT Bot {k:g}/10", flip(utbot(c, a10, k)))
    sh10, sl10 = sma(h, 10), sma(l, 10); y = np.where(c > sh10, 1, np.where(c < sl10, -1, 0)); y = pd.Series(np.where(y == 0, np.nan, y)).ffill().fillna(0).to_numpy("i1"); ssl = y; add(F, "SSL channel 10 flip", flip(ssl))
    add(F, "range filter 100/3", flip(rangefilter(c, ema(ema(np.abs(m1), 100), 199) * 3))); add(F, "range filter 20/2", flip(rangefilter(c, ema(ema(np.abs(m1), 20), 39) * 2)))
    add(F, "SuperSmoother 10/30 cross", cross(supersmooth(c, 10), supersmooth(c, 30)))
    fx, hx, lx, cx = heikin(o, h, l, c); ha = np.sign(cx - fx).astype("i1"); add(F, "Heikin-Ashi colour flip", flip(ha))
    add(F, "Heikin-Ashi strong candle", state((cx > fx) & (np.abs(lx - np.minimum(fx, cx)) < 0.02 * A), (cx < fx) & (np.abs(hx - np.maximum(fx, cx)) < 0.02 * A)))
    rs = ema(R14, 5); dar = ema(ema(np.abs(np.diff(rs, prepend=np.nan)), 27), 27) * 4.236; add(F, "QQE flip", flip(qqe(rs, dar)))
    x = ema(c, 23) - E[50]; k1 = stoch(x, x, x, 10); k1 = ema(k1, 3); k2 = ema(stoch(k1, k1, k1, 10), 3); stc = k2; add(F, "Schaff trend cycle", I((stc > 25) & (sh(stc) <= 25), (stc < 75) & (sh(stc) >= 75)))

    # ---- breakouts and momentum bursts
    F = "breakout"
    H_, L_ = {n: sh(hh(h, n)) for n in (10, 20, 55, 100)}, {n: sh(ll(l, n)) for n in (10, 20, 55, 100)}
    for n in H_: add(F, f"Donchian {n} breakout", state(c > H_[n], c < L_[n]))
    for m in (1.5, 2.5): add(F, f"Keltner 20/{m:g} breakout", state(c > E[20] + m * A, c < E[20] - m * A))
    for n, m in ((20, 1.0), (20, 2.0), (50, 2.0)): x, y = M[n], std(c, n); add(F, f"Bollinger {n}/{m:g} breakout", state(c > x + m * y, c < x - m * y))
    sq = (2 * sd20 < 1.5 * sma(T, 20)); held = rsum(sq.astype(float), 6) >= 5.5; mom = linreg(c - ((hh(h, 20) + ll(l, 20)) / 2 + M[20]) / 2, 20)[0]
    rel = ~sq & (sh(held.astype(float)) > 0); add(F, "TTM squeeze release", I(rel & (mom > 0), rel & (mom < 0)))
    for k in (1.5, 2.5): z = (rng > k * sh(A)); add(F, f"momentum bar {k:g} ATR", I(z & (c > l + 0.8 * rng), z & (c < l + 0.2 * rng)))
    sk = streak(c)
    for n in (3, 4, 5, 6, 7): add(F, f"{n} closes in a row", I(sk == n, sk == -n))
    n4, n7 = rng <= ll(rng, 4), rng <= ll(rng, 7)
    for nm, z in (("NR4", n4), ("NR7", n7)): z = sh(z.astype(float)) > 0; add(F, f"{nm} breakout", I(z & (c > sh(h)), z & (c < sh(l))))
    ins = (h <= sh(h)) & (l >= sh(l)); z = sh(ins.astype(float)) > 0; add(F, "inside bar breakout", I(z & (c > sh(h, 2)), z & (c < sh(l, 2))))
    vr = v / sh(sma(v, 20)); d20 = state(c > H_[20], c < L_[20]); add(F, "Donchian 20 breakout on volume", d20 * (vr > 1.5))
    chop = 100 * np.log10(rsum(T, 14) / (hh(h, 14) - ll(l, 14))) / np.log10(14); add(F, "Donchian 20 breakout from chop", d20 * (sh(chop) > 55))
    F_H, F_L, fh, fl = pivots(h, l, 2); add(F, "Williams fractal breakout", cross(c, F_H).clip(0, 1) + cross(c, F_L).clip(-1, 0))

    # ---- mean reversion
    F = "reversion"
    for r, n, a in ((R2, 2, 10), (R2, 2, 5), (R2, 2, 2), (R3, 3, 15), (R7, 7, 25), (R14, 14, 30), (R14, 14, 20)): add(F, f"RSI {n} under {a} / over {100-a}", state(r < a, r > 100 - a))
    for a in (30, 20): add(F, f"RSI 14 comes back through {a}/{100-a}", I((R14 > a) & (sh(R14) <= a), (R14 < 100 - a) & (sh(R14) >= 100 - a)))
    for n, m in ((20, 2.0), (20, 2.5), (20, 3.0), (50, 2.5)):
        x, y = M[n], std(c, n); lo, hi = x - m * y, x + m * y
        add(F, f"Bollinger {n}/{m:g} close outside", state(c < lo, c > hi)); add(F, f"Bollinger {n}/{m:g} back inside", I((c > lo) & (pc <= sh(lo)), (c < hi) & (pc >= sh(hi))))
    for n in (5, 14): k = sma(stoch(h, l, c, n), 3); d = sma(k, 3); x = cross(k, d); add(F, f"stochastic {n}/3/3 cross in extreme", I((x > 0) & (d < 20), (x < 0) & (d > 80)))
    sr = sma(stoch(R14, R14, R14, 14), 3); srd = sma(sr, 3); x = cross(sr, srd); stx = I((x > 0) & (srd < 20), (x < 0) & (srd > 80)); add(F, "StochRSI cross in extreme", stx)
    tm = sma(ty, 20); cci = (ty - tm) / (0.015 * meandev(ty, tm, 20))
    add(F, "CCI 20 back through 100", I((cci > -100) & (sh(cci) <= -100), (cci < 100) & (sh(cci) >= 100))); add(F, "CCI 20 beyond 200", state(cci < -200, cci > 200))
    wr = stoch(h, l, c, 14); add(F, "Williams %R 14 back through 80/20", I((wr > 20) & (sh(wr) <= 20), (wr < 80) & (sh(wr) >= 80))); w2 = stoch(h, l, c, 2); add(F, "Williams %R 2 extreme", state(w2 < 5, w2 > 95))
    for m in (2.0, 3.0): add(F, f"Keltner 20/{m:g} fade", state(c < E[20] - m * A, c > E[20] + m * A))
    for n, k in ((20, 2.0), (50, 2.5), (100, 3.0), (200, 3.0)): z = (c - sma(c, n)) / std(c, n); add(F, f"z-score {n} beyond {k:g}", state(z < -k, z > k))
    ibs = np.where(rng > 0, (c - l) / rng, 0.5); add(F, "IBS under 0.1 / over 0.9", I(ibs < 0.1, ibs > 0.9)); add(F, "IBS extreme after a 3-bar move", I((ibs < 0.15) & (sk <= -3), (ibs > 0.85) & (sk >= 3)))
    mf = ty * v; dt = np.diff(ty, prepend=np.nan); pm, nm_ = rsum(np.where(dt > 0, mf, 0.0), 14), rsum(np.where(dt < 0, mf, 0.0), 14); mfi = 100 * pm / (pm + nm_)
    add(F, "MFI 14 under 20 / over 80", state(mfi < 20, mfi > 80)); add(F, "MFI 14 under 10 / over 90", state(mfi < 10, mfi > 90))
    crsi = (R3 + rsi(sk, 2) + pctrank(c / pc - 1, 100)) / 3
    for a in (10, 5): add(F, f"Connors RSI under {a} / over {100-a}", state(crsi < a, crsi > 100 - a))
    add(F, "Connors RSI2 with SMA 200", I(onset(R2 < 10) & (c > M[200]), onset(R2 > 90) & (c < M[200])))
    for n in (7, 20, 50): add(F, f"lowest/highest close of {n}", state(c <= ll(c, n), c >= hh(c, n)))
    add(F, "RSI divergence", divergence(h, l, R14, 3, 40, 60, 60)); add(F, "MACD histogram divergence", divergence(h, l, hist, 3, 0, 0, 60)); add(F, "RSI divergence, wide swings", divergence(h, l, R14, 5, 40, 60, 120))
    for k in (2.0, 3.0): z = rng > k * sh(A); add(F, f"fade a {k:g} ATR bar", I(z & (c < l + 0.3 * rng), z & (c > l + 0.7 * rng)))
    add(F, "TD sequential 9", tdsetup(c, 9)); bpz = c - np.minimum(l, pc); uo = 100 * (4 * rsum(bpz, 7) / rsum(T, 7) + 2 * rsum(bpz, 14) / rsum(T, 14) + rsum(bpz, 28) / rsum(T, 28)) / 7; add(F, "ultimate oscillator 30/70", state(uo < 30, uo > 70))
    q1, q2 = rsum(np.maximum(m1, 0), 14), rsum(np.maximum(-m1, 0), 14); cmo = 100 * (q1 - q2) / (q1 + q2); add(F, "Chande momentum 50", state(cmo < -50, cmo > 50))
    z = (c - E[200]) / A; add(F, "stretched from EMA 200", state(z < -6, z > 6)); z = (c - E[20]) / A; add(F, "stretched from EMA 20", state(z < -2.5, z > 2.5))
    esa = ema(ty, 10); ci = (ty - esa) / (0.015 * ema(np.abs(ty - esa), 10)); w1 = ema(ci, 21); wt2 = sma(w1, 4); x = cross(w1, wt2); wt = I((x > 0) & (w1 < -53), (x < 0) & (w1 > 53)); add(F, "WaveTrend cross in extreme", wt)
    fz = fisher(h, l, 10, hh(md, 10), ll(md, 10)); x = cross(fz, sh(fz)); add(F, "Fisher transform turn", I((x > 0) & (fz < -1), (x < 0) & (fz > 1)))
    nw = nwe(c, 100, 8.0); mae = sma(np.abs(c - nw), 100) * 3; add(F, "Nadaraya-Watson envelope", state(c < nw - mae, c > nw + mae))

    # ---- candlesticks
    F = "candles"
    pb, po = sh(body), sh(o); eng = I(up & (pc < po) & (c >= po) & (o <= pc) & (body > pb), dn & (pc > po) & (c <= po) & (o >= pc) & (body > pb)); add(F, "engulfing", eng)
    dec, inc = c < sh(c, 5), c > sh(c, 5); pin = I((ls > 2 * body) & (ls > 0.6 * rng) & (rng > 0.7 * A), (us > 2 * body) & (us > 0.6 * rng) & (rng > 0.7 * A)); add(F, "pin bar", pin)
    add(F, "engulfing after a move", I((eng > 0) & (sh(dec.astype(float)) > 0), (eng < 0) & (sh(inc.astype(float)) > 0))); add(F, "hammer / shooting star after a move", I((pin > 0) & dec, (pin < 0) & inc))
    lo20, hi20 = l <= ll(l, 20), h >= hh(h, 20); add(F, "engulfing at a 20-bar extreme", I((eng > 0) & ((l <= ll(l, 20)) | (sh(l) <= ll(l, 20))), (eng < 0) & ((h >= hh(h, 20)) | (sh(h) >= hh(h, 20))))); add(F, "pin bar at a 20-bar extreme", I((pin > 0) & lo20, (pin < 0) & hi20))
    o2, c2, b2 = sh(o, 2), sh(c, 2), sh(body, 2); add(F, "morning / evening star", I((c2 < o2) & (b2 > 0.6 * A) & (pb < 0.3 * b2) & up & (c > (o2 + c2) / 2), (c2 > o2) & (b2 > 0.6 * A) & (pb < 0.3 * b2) & dn & (c < (o2 + c2) / 2)))
    u3, n3 = up & (sh(up.astype(float)) > 0) & (sh(up.astype(float), 2) > 0), dn & (sh(dn.astype(float)) > 0) & (sh(dn.astype(float), 2) > 0); big = (body > 0.5 * A) & (pb > 0.5 * A) & (b2 > 0.5 * A); add(F, "three soldiers / crows", I(u3 & big, n3 & big))
    dj = body < 0.1 * rng; x = sh(dj.astype(float)) > 0; add(F, "doji then reversal", I(x & up & (c > sh(h)) & (sh(c) < sh(c, 6)), x & dn & (c < sh(l)) & (sh(c) > sh(c, 6))))
    add(F, "harami", I((pc < po) & up & (o > pc) & (c < po) & (pb > 0.7 * A), (pc > po) & dn & (o < pc) & (c > po) & (pb > 0.7 * A)))
    mid1 = (po + pc) / 2; add(F, "piercing / dark cloud", I((pc < po) & up & (o <= pc) & (c > mid1) & (c < po) & (pb > 0.7 * A), (pc > po) & dn & (o >= pc) & (c < mid1) & (c > po) & (pb > 0.7 * A)))
    add(F, "tweezers", I((np.abs(l - sh(l)) < 0.05 * A) & (pc < po) & up & lo20, (np.abs(h - sh(h)) < 0.05 * A) & (pc > po) & dn & hi20)); add(F, "marubozu", I(up & (body > 0.9 * rng) & (rng > A), dn & (body > 0.9 * rng) & (rng > A)))
    oub = (h > sh(h)) & (l < sh(l)); add(F, "outside bar close", I(oub & (c > sh(h)), oub & (c < sh(l))))
    add(F, "candle range theory (sweep and close back)", I((l < sh(l)) & (c > sh(l)) & (h < sh(h)) & (sh(rng) > A), (h > sh(h)) & (c < sh(h)) & (l > sh(l)) & (sh(rng) > A)))

    # ---- smart money concepts
    F = "smc"
    for k in (2, 5):
        PH, PL, _, _ = pivots(h, l, k); bos = I((c > PH) & (pc <= PH), (c < PL) & (pc >= PL)); add(F, f"break of structure, swing {k}", bos)
        ls_ = pd.Series(np.where(bos != 0, bos, np.nan)).ffill().shift(1).fillna(0).to_numpy(); add(F, f"change of character, swing {k}", bos * (bos != ls_) * (ls_ != 0))
        add(F, f"order block retest, swing {k}", orderblock(o, h, l, c, PH, PL, 60, 0.0)); add(F, f"optimal trade entry 0.62, swing {k}", orderblock(o, h, l, c, PH, PL, 60, 0.62))
    for n in (10, 20, 50): add(F, f"liquidity sweep of {n}-bar extreme", I((l < sh(ll(l, n))) & (c > sh(ll(l, n))), (h > sh(hh(h, n))) & (c < sh(hh(h, n)))))
    add(F, "sweep then structure shift", sweep_mss(h, l, c, ll(l, 20), hh(h, 20), 3, 12))
    for mode, nm in ((0, "fair value gap, follow"), (1, "fair value gap, retrace entry"), (2, "fair value gap, inversion")): add(F, nm, fvg(h, l, c, A, 0.25, 30, mode))
    x = fvg(h, l, c, A, 0.1, 30, 1); add(F, "silver bullet (FVG retrace 10-11)", x * ((s.endsm > 960) & (s.endsm <= 1020)))

    # ---- volume
    F = "volume"
    add(F, "volume climax reversal", I((vr > 2.5) & (c > l + 0.6 * rng) & (pc < sh(c, 5)), (vr > 2.5) & (c < l + 0.4 * rng) & (pc > sh(c, 5)))); add(F, "volume spike, follow the bar", I((vr > 2.5) & up, (vr > 2.5) & dn))
    obv = np.cumsum(np.sign(np.nan_to_num(m1)) * v); add(F, "OBV crosses its EMA 20", cross(obv, ema(obv, 20))); mfv = np.where(rng > 0, ((c - l) - (h - c)) / np.where(rng > 0, rng, 1), 0) * v; add(F, "Chaikin money flow zero cross", cross(rsum(mfv, 20) / rsum(v, 20), 0))

    # ---- popular multi-indicator recipes
    F = "combo"
    recent = lambda sig, n: I(rsum((sig > 0).astype(float), n) > 0, rsum((sig < 0).astype(float), n) > 0)
    add(F, "EMA 200 + MACD + Parabolic SAR", I((c > E[200]) & (mc > 0) & (ps > 0) & (macd < 0), (c < E[200]) & (mc < 0) & (ps < 0) & (macd > 0)))
    k = sma(stoch(h, l, c, 14), 3); ob = recent(I(k < 20, k > 80), 10); add(F, "stochastic + RSI 50 + MACD", I((ob > 0) & (R14 > 50) & (mc > 0), (rsum((k > 80).astype(float), 10) > 0) & (R14 < 50) & (mc < 0)))
    t3 = st[10, 1.0].astype(int) + st[10, 2.0] + st[10, 3.0]; add(F, "triple Supertrend + StochRSI + EMA 200", I((t3 >= 1) & (stx > 0) & (c > E[200]), (t3 <= -1) & (stx < 0) & (c < E[200])))
    add(F, "Supertrend + EMA 200 + ADX", I((flip(st[10, 3.0]) > 0) & (c > E[200]) & (adx > 20), (flip(st[10, 3.0]) < 0) & (c < E[200]) & (adx > 20)))
    bl, bh = M[20] - 2 * sd20, M[20] + 2 * sd20; add(F, "Bollinger + RSI 30/70", state((c < bl) & (R14 < 30), (c > bh) & (R14 > 70))); add(F, "Bollinger + RSI + stochastic", state((l < bl) & (R14 < 35) & (k < 20), (h > bh) & (R14 > 65) & (k > 80)))
    nf_lo, nf_hi = np.r_[False, fl[1:] != fl[:-1]], np.r_[False, fh[1:] != fh[:-1]]; s20, s50, s100 = E[20], E[50], E[100]
    add(F, "3 EMA + Williams fractal pullback", I(nf_lo & (s20 > s50) & (s50 > s100) & (sh(l, 2) < sh(s20, 2)) & (c > s100), nf_hi & (s20 < s50) & (s50 < s100) & (sh(h, 2) > sh(s20, 2)) & (c < s100)))
    hm = hma(c, 55); hu = hm > sh(hm); ut = flip(utbot(c, a10, 2.0)); add(F, "UT Bot + Hull + Schaff", I((ut > 0) & hu & (stc > sh(stc)), (ut < 0) & ~hu & (stc < sh(stc)))); add(F, "QQE + SSL + EMA 200", I((flip(qqe(rs, dar)) > 0) & (ssl > 0) & (c > E[200]), (flip(qqe(rs, dar)) < 0) & (ssl < 0) & (c < E[200])))
    hf = flip(ha); add(F, "Heikin-Ashi + EMA 200 + StochRSI", I((hf > 0) & (c > E[200]) & (srd < 40), (hf < 0) & (c < E[200]) & (srd > 60))); add(F, "MACD + RSI oversold in the last 10", I((mc > 0) & (rsum((R14 < 30).astype(float), 10) > 0), (mc < 0) & (rsum((R14 > 70).astype(float), 10) > 0)))
    add(F, "EMA 9/21 + RSI 50 + volume", cross(E[9], E[21]) * (vr > 1.2) * np.where(cross(E[9], E[21]) > 0, R14 > 50, R14 < 50)); add(F, "engulfing + RSI + EMA 200", I((eng > 0) & (sh(R14) < 45) & (c > E[200]), (eng < 0) & (sh(R14) > 55) & (c < E[200])))
    add(F, "WaveTrend + EMA 200", I((wt > 0) & (c > E[200]), (wt < 0) & (c < E[200]))); add(F, "pullback: 3 down closes above EMA 200", I((sk == -3) & (c > E[200]), (sk == 3) & (c < E[200])))
    add(F, "RSI 2 + Bollinger + EMA 200", I(onset(R2 < 5) & (c < bl) & (c > E[200]), onset(R2 > 95) & (c > bh) & (c < E[200])))

    # ---- session, level and clock based (session minute 0 = 18:00 New York)
    F = "session"
    sm, em = s.sm, s.endsm; DH, DL, DO, DC = window(b, 0, 1380); pdh, pdl, pdc = (prev(x)[sess] for x in (DH, DL, DC))
    RH, RL, RO, RC = window(b, 930, 1320); rph, rpl, rpc = (prev(x)[sess] for x in (RH, RL, RC)); adr = pd.Series(DH - DL).rolling(14, min_periods=5).mean().shift(1).to_numpy()[sess]
    opens = (("London 03:00", 540), ("08:20", 860) if gold else ("08:30", 870), ("09:30", 930))
    for nm, t0 in opens:
        for w in (5, 15, 30, 60):
            if w < tf: continue
            a, z, _, _ = window(b, t0, t0 + w); a, z = a[sess], z[sess]; ok = (sm >= t0 + w) & (em <= t0 + w + 180)
            add(F, f"opening range {nm} {w}m breakout", first_side(ok & (c > a), ok & (c < z), sess)); add(F, f"opening range {nm} {w}m failed break", failed_break(c, a, z, ok, sess))
    a, z, _, _ = window(b, 60, 540); a, z = a[sess], z[sess]; ok = (sm >= 540) & (em <= 840); add(F, "Asian range breakout in London", first_side(ok & (c > a), ok & (c < z), sess)); add(F, "Asian range failed break (Judas)", failed_break(c, a, z, ok, sess))
    a, z, _, _ = window(b, 0, 930); a, z = a[sess], z[sess]; ok = (sm >= 930) & (em <= 1260); add(F, "overnight range breakout after 09:30", first_side(ok & (c > a), ok & (c < z), sess)); add(F, "overnight range failed break", failed_break(c, a, z, ok, sess))
    for nm, x, y in (("prior day", pdh, pdl), ("prior cash session", rph, rpl)):
        ok = np.ones(len(c), bool) if nm == "prior day" else sm >= 930
        add(F, f"{nm} high/low breakout", first_side(ok & (c > x) & (pc <= x), ok & (c < y) & (pc >= y), sess)); add(F, f"{nm} high/low sweep", I(ok & (l < y) & (c > y), ok & (h > x) & (c < x)))
    P = (pdh + pdl + pdc) / 3; W = pdh - pdl
    for nm, r, q in (("pivot R1/S1", 2 * P - pdl, 2 * P - pdh), ("pivot R2/S2", P + W, P - W), ("Camarilla 3", pdc + 0.275 * W, pdc - 0.275 * W), ("Camarilla 4", pdc + 0.55 * W, pdc - 0.55 * W)):
        add(F, f"{nm} bounce", I((l <= q) & (c > q) & (pc > q), (h >= r) & (c < r) & (pc < r))); add(F, f"{nm} breakout", I((c > r) & (pc <= r), (c < q) & (pc >= q)))
    add(F, "central pivot bounce", I((l <= P) & (c > P) & (pc > P), (h >= P) & (c < P) & (pc < P)))
    new = np.r_[True, sess[1:] != sess[:-1]]; vw, vs = sessvwap(ty, v, new); cash = (sm >= 930); nc = cash & ~np.r_[False, cash[:-1]]; vw2, vs2 = sessvwap(ty, v, nc); vw2[~cash] = np.nan
    for nm, x, y, ok in (("VWAP", vw, vs, sm >= 60), ("cash VWAP", vw2, vs2, sm >= 960)):
        z = np.where(ok & (y > 0), (c - x) / y, np.nan)
        for k in (1.5, 2.0, 2.5, 3.0): add(F, f"{nm} {k:g} SD fade", state(z < -k, z > k))
        add(F, f"{nm} cross", cross(c, x) * ok); add(F, f"{nm} pullback in trend", I(ok & (l <= x) & (c > x) & (pc > x) & (E[20] > E[50]), ok & (h >= x) & (c < x) & (pc < x) & (E[20] < E[50])))
    t0 = 930 if not gold else (860 if tf <= 5 else 870); at = em == t0; ref = prev(RC if not gold else window(b, 540, 1170)[3])[sess]; gap = (c - ref) / adr
    for k in (0.1, 0.3): add(F, f"gap over {k:g} ADR, follow at the open", I(at & (gap > k), at & (gap < -k)))
    add(F, "overnight direction, follow at the open", I(at & (c > DO[sess]), at & (c < DO[sess])))
    for a, z, nm in ((930, 960, "first 30m"), (930, 990, "first hour")): _, _, q, r = window(b, a, z); add(F, f"{nm} direction, follow", I((em == z) & (c > q[sess]), (em == z) & (c < q[sess])))
    r10 = window(b, 930, 960)[3][sess]; add(F, "first 30m decides last 30m", I((em == 1290) & (r10 > rpc), (em == 1290) & (r10 < rpc))); ro = RO[sess]
    for t1, nm in ((1260, "15:00"), (1290, "15:30"), (1140, "13:00")): add(F, f"day direction at {nm}", I((em == t1) & (c > ro), (em == t1) & (c < ro)))
    add(F, "day after a down/up day, at 18:00", I((sm == 0) & (pdc < prev(DO)[sess]), (sm == 0) & (pdc > prev(DO)[sess]))); add(F, "day after a down/up day, at 09:30", I(at & (pdc < prev(DO)[sess]), at & (pdc > prev(DO)[sess])))
    anchor = ro if not gold else window(b, 860, 1380)[2][sess]; on = sm >= (930 if not gold else 860); mv = pd.DataFrame({"s": sess, "e": em, "m": np.where(on, np.abs(c / anchor - 1), np.nan)})
    pv = mv.pivot_table(index="s", columns="e", values="m").reindex(range(int(sess[-1]) + 1)).rolling(14, min_periods=10).mean().shift(1); g = pv.stack().rename("g").reset_index(); mv = mv.merge(g, on=["s", "e"], how="left"); band = mv.g.to_numpy()
    add(F, "noise-area breakout", state(on & (c > anchor * (1 + band)), on & (c < anchor * (1 - band))))
    vl, vhh, poc = (prev(x)[sess] for x in value_area(b, 930, 1320)); ok = (sm >= 930) & (em <= 1260)
    add(F, "value area re-entry (80% rule)", first_side(ok & (ro < vl) & (c > vl), ok & (ro > vhh) & (c < vhh), sess))
    F = "clock"
    for t0 in range(30, 1380, 30):
        if t0 + 30 > 1350: break
        hm_ = (t0 + 1080) % 1440; add(F, f"buy at {hm_//60:02d}:{hm_%60:02d}", (em == t0).astype("i1"))
    return out

def context(s, daily=None):
    """Filter columns: side of EMA 200, daily trend from prior days, and session bucket."""
    c = s.c; e = ema(c, 200); t1 = np.where(np.isnan(e), 0, np.where(c > e, 1, -1)).astype("i1")
    if daily is not None:
        d = daily.sort_index(); up = (d > d.rolling(20).mean()).astype(int) * 2 - 1; up[d.rolling(20).mean().isna()] = 0
        up = up.shift(1).fillna(0)                                                     # only closes of earlier days
        days = np.array(up.index.values.astype("datetime64[D]").astype("i8")); k = np.searchsorted(days, s.date, side="right") - 1
        t2 = np.where(k >= 0, up.to_numpy()[np.maximum(k, 0)], 0).astype("i1")
    else: t2 = np.zeros(len(c), "i1")
    em = s.endsm; bucket = np.select([em < 540, em < 870, em < 1050, em < 1380], [1, 2, 3, 4], 0).astype("i1")   # Asia, London, NY morning, NY afternoon
    return t1, t2, bucket
