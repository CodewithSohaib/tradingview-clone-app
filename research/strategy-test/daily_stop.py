"""Stops and the 200-day filter for the daily dip rule: win rate, profit, tail and drawdown at 1x."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from daily import get
from daily_check import rsi2
def sim(d, sig, maxd=10, stop=None, minp=0.001, spread=1e-4, night=0.05 / 365):
    """Stop is checked against every day's low; a gap through it fills at that day's open. Account marked at every day's low."""
    o, l, c, t = (d[k].tolist() for k in "olct"); out = []; i = 200; n = len(c)
    while i < n - 1:
        if not sig[i]: i += 1; continue
        k = i; px = c[i]
        while True:
            k += 1
            if stop and l[k] <= px * (1 - stop): g = min(o[k] / px, 1 - stop) - 1; break
            g = c[k] / px - 1
            if g > minp or k - i >= maxd or k == n - 1: break
        out.append((i, k, g - spread - night * (t[k] - t[i]) / 86400)); i = k
    eq = 1.0; path = np.ones(n); last = 0
    for i, k, g in out:
        path[last:i + 1] = np.where(np.arange(last, i + 1) == last, np.minimum(path[last], eq) if last else eq, eq)
        for m in range(i + 1, k + 1): path[m] = eq * max(l[m] / c[i], 1 + g if (stop and m == k and g <= -stop * 0.99) else 0)
        eq *= 1 + g; last = k
    path[last + 1:] = eq; return out, eq, (1 - path / np.maximum.accumulate(path)).max()
if __name__ == "__main__":
    rows = []
    for s in ("^NDX", "^GSPC", "QQQ", "SPY", "NQ=F", "ES=F"):
        d = get(s); d = d[d.date >= "1990"].reset_index(drop=True); c = d.c.tolist(); r = rsi2(c); up = (d.c > d.c.rolling(200).mean()).tolist(); y = d.date.dt.year.to_numpy()
        for nm, flt, stop in (("no stop", 0, None), ("8% stop", 0, .08), ("5% stop", 0, .05), ("3% stop", 0, .03), ("2% stop", 0, .02), ("200-day filter", 1, None), ("200-day filter, 5% stop", 1, .05)):
            sig = [v is not None and v < 10 and (not flt or u) for v, u in zip(r, up)]; q, eq, dd = sim(d, sig, 10, stop); x = np.array([v[2] for v in q]); yy = y[[v[0] for v in q]]; yrs = (d.t.iloc[-1] - d.t.iloc[200]) / 86400 / 365.25; b = yy >= 2010
            rows.append((s, nm, len(x), round((x > 0).mean() * 100, 1), round(x.mean() * 1e4, 1), round(x[x > 0].mean() * 100, 2), round(x[x <= 0].mean() * 100, 2), round(x[x > 0].sum() / -x[x <= 0].sum(), 2), round(x.min() * 100, 1), round((eq ** (1 / yrs) - 1) * 100, 1), round(dd * 100), f"{(x[b]>0).mean()*100:.0f}% {x[b].mean()*1e4:+.0f}"))
    pd.set_option("display.width", 220); print(pd.DataFrame(rows, columns=["symbol", "version", "n", "win", "net bps", "avg win%", "avg loss%", "PF", "worst%", "%/yr 1x", "maxDD%", "2010-26"]).to_string(index=False))
