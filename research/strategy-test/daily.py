"""Daily-chart dip buying on the cash indices and gold, held for days. Entry and exit at the close. Costs: spread + nightly CFD financing.
Most of these rules were published by 2008-2009, so 2010 onward is a genuine test on unseen years."""
import sys, json, urllib.request, urllib.parse; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from core import rsi, sma, ema, std, ll, hh, sh, atr
def get(s):
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(s)}?interval=1d&period1=0&period2=1800000000"; r = json.loads(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read())["chart"]["result"][0]; q = r["indicators"]["quote"][0]
    d = pd.DataFrame({"t": r["timestamp"], **{k[0]: q[k] for k in ("open", "high", "low", "close")}}).dropna(); d["date"] = pd.to_datetime(d.t, unit="s").dt.normalize(); return d[(d[["o", "h", "l", "c"]] > 0).all(axis=1)].drop_duplicates("date").reset_index(drop=True)

def run(d, enter, leave, side, spread, night, tp=None, sl=None, maxd=None, delay=0):
    """enter/leave: booleans known at each close. tp/sl in fraction of entry, checked intraday, stop first, gaps filled at the open."""
    o, h, l, c, t = (d[k].to_numpy(float) for k in ("o", "h", "l", "c", "t")); out = []; i = 200; n = len(c)
    while i < n - 1:
        if not enter[i]: i += 1; continue
        e = i + delay
        if e >= n - 1: break
        px = c[e]; x = None; worst = 0.0
        for k in range(e + 1, n):
            adv = side * ((l[k] if side > 0 else h[k]) / px - 1); worst = min(worst, adv)
            if sl and adv <= -sl: x = min(-sl, side * (o[k] / px - 1)); break
            if tp and side * ((h[k] if side > 0 else l[k]) / px - 1) >= tp: x = max(tp, side * (o[k] / px - 1)); break
            if leave is not None and leave(k, px, side): x = side * (c[k] / px - 1); break
            if maxd and k - e >= maxd: x = side * (c[k] / px - 1); break
        if x is None: k = n - 1; x = side * (c[k] / px - 1)
        days = (t[k] - t[e]) / 86400; out.append((d.date[e], (x - spread - night * days) * 1e4, days, worst * 1e4)); i = k if k > i else i + 1
    return pd.DataFrame(out, columns=["date", "net", "days", "worst"])

def strategies(d):
    o, h, l, c = (d[k].to_numpy(float) for k in "ohlc"); r2, r3, r14 = rsi(c, 2), rsi(c, 3), rsi(c, 14); up = c > sma(c, 200); s5, s10 = sma(c, 5), sma(c, 10); rng = h - l; ibs = np.where(rng > 0, (c - l) / np.where(rng > 0, rng, 1), 0.5); dn = (c < sh(c)); d3 = dn & (sh(dn.astype(float)) > 0) & (sh(dn.astype(float), 2) > 0); lb = sma(c, 20) - 2 * std(c, 20)
    past5 = lambda k, p, s: s * (c[k] - s5[k]) > 0; r65 = lambda k, p, s: r2[k] > 65; prof = lambda k, p, s: s * (c[k] / p - 1) > 0.001; h7 = hh(c, 7)
    E = {"RSI2<10 above 200-day avg": (r2 < 10) & up, "RSI2<5 above 200-day avg": (r2 < 5) & up, "RSI2<10, no trend filter": r2 < 10, "3 down closes above 200-day avg": d3 & up, "close is 7-day low above 200-day avg": (c <= ll(c, 7)) & up, "IBS<0.2 above 200-day avg": (ibs < 0.2) & up, "IBS<0.1": ibs < 0.1, "below lower Bollinger band": c < lb, "RSI14<30": r14 < 30, "every day (no signal)": np.ones(len(c), bool)}
    X = {"close above 5-day avg": dict(leave=past5), "RSI2 above 65": dict(leave=r65), "first profitable close": dict(leave=prof), "first profitable close, 5% stop": dict(leave=prof, sl=0.05), "first profitable close, max 10 days": dict(leave=prof, maxd=10), "+1% target, 5% stop": dict(tp=0.01, sl=0.05), "+1% target, no stop": dict(tp=0.01), "7-day high": dict(leave=lambda k, p, s: c[k] >= h7[k])}
    return E, X

if __name__ == "__main__":
    rows = []; P = (("to 2009", "1900", "2010"), ("2010-2017", "2010", "2018"), ("2018-2026", "2018", "2100"))
    for mk, s, sp in (("US500", "^GSPC", 1.0), ("US100", "^NDX", 1.0), ("GOLD", "GC=F", 1.2)):
        d = get(s); d = d[d.date >= "1990"].reset_index(drop=True); E, X = strategies(d); print(mk, s, d.date.iloc[0].date(), "->", d.date.iloc[-1].date(), len(d))
        for en, e in E.items():
            for xn, x in X.items():
                for delay in (0, 1):
                    t = run(d, e, x.get("leave"), 1, sp / 1e4, 0.05 / 365, x.get("tp"), x.get("sl"), x.get("maxd"), delay); r = dict(market=mk, entry=en, exit=xn, delay=delay, n=len(t), win=(t.net > 0).mean() * 100, net=t.net.mean(), pf=t.net[t.net > 0].sum() / max(-t.net[t.net <= 0].sum(), 1e-9), worst=t.net.min() / 100, deepest=t.worst.min() / 100, longest=t.days.max(), t=t.net.mean() / t.net.std() * np.sqrt(len(t)))
                    for nm, a, z in P: q = t[(t.date >= a) & (t.date < z)]; r["win " + nm], r["net " + nm], r["n " + nm] = (q.net > 0).mean() * 100, q.net.mean(), len(q)
                    rows.append(r)
    d = pd.DataFrame(rows); d.to_parquet(sys.argv[1]); pd.set_option("display.width", 260, "display.max_columns", 40, "display.max_colwidth", 40)
    a = d[d.delay == 0]; ok = a[(a[[f"win {p[0]}" for p in P]] >= 80).all(axis=1) & (a[[f"net {p[0]}" for p in P]] > 0).all(axis=1)]; print(f"{len(a)} set-ups; 80%+ wins and a profit in all three periods: {len(ok)}")
    print(ok.sort_values("t", ascending=False).drop(columns=["delay"]).round(1).head(30).to_string(index=False))
