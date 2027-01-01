"""Attack on the daily dip strategy. Plain Python, no shared code with daily.py except the downloader."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from daily import get

def rsi2(c, n=2):
    out = [None] * len(c); up = dn = None
    for i in range(1, len(c)):
        ch = c[i] - c[i - 1]; u, d = max(ch, 0.0), max(-ch, 0.0)
        up, dn = (u, d) if up is None else (up + (u - up) / n, dn + (d - dn) / n)
        if i >= n: out[i] = 50.0 if up + dn == 0 else 100 * up / (up + dn)
    return out

def sim(c, t, sig, maxd, stop=None, minp=0.001, delay=0, spread=1e-4, night=0.05 / 365):
    """Buy at the close of a signal day; sell at the first close that is up at least minp, or down more than `stop`, or after maxd days."""
    out = []; i = 200
    while i < len(c) - 1:
        if not sig[i]: i += 1; continue
        e = i + delay
        if e >= len(c) - 1: break
        k = e; low = 0.0
        while True:
            k += 1; g = c[k] / c[e] - 1; low = min(low, g)
            if g > minp or k - e >= maxd or k == len(c) - 1 or (stop and g <= -stop): break
        out.append((e, k, g - spread - night * (t[k] - t[e]) / 86400, low)); i = k
    return out

def stats(r, d):
    x = np.array([q[2] for q in r]); y = d.date.dt.year.to_numpy()[[q[0] for q in r]]; return x, y

if __name__ == "__main__":
    D = {s: get(s) for s in ("^NDX", "QQQ", "NQ=F", "^GSPC", "SPY", "ES=F", "GC=F", "GLD", "^DJI", "^RUT", "^GDAXI", "^FTSE", "^N225")}
    print("same rule everywhere: RSI(2) < 10 at the close -> buy; sell at the first profitable close, or after 10 trading days"); rows = []
    for s, d in D.items():
        d = d[d.date >= "1990"].reset_index(drop=True); c, t = d.c.tolist(), d.t.tolist(); r = rsi2(c); sig = [v is not None and v < 10 for v in r]; n200 = d.c.rolling(200).mean(); q = {}
        for nm, kw in (("10 days", dict(maxd=10)), ("10 days, next-day entry", dict(maxd=10, delay=1)), ("10 days, 5% stop on close", dict(maxd=10, stop=0.05)), ("random day", None)):
            if kw: x, y = stats(sim(c, t, sig, **kw), d); q[nm] = f"{(x>0).mean()*100:.0f}% {x.mean()*1e4:+.0f}"; 
            else: x0, _ = stats(sim(c, t, [True] * len(c), maxd=10), d); q[nm] = f"{(x0>0).mean()*100:.0f}% {x0.mean()*1e4:+.0f}"
        x, y = stats(sim(c, t, sig, maxd=10), d); q.update({"n": len(x), "since": d.date.iloc[0].year, "PF": round(x[x > 0].sum() / -x[x <= 0].sum(), 2), "worst %": round(x.min() * 100, 1), **{k: f"{(x[m]>0).mean()*100:.0f}% {x[m].mean()*1e4:+.0f}" for k, m in (("to 2009", y < 2010), ("2010-17", (y >= 2010) & (y < 2018)), ("2018-26", y >= 2018)) if m.sum() > 5}}); rows.append({"symbol": s, **q})
    pd.set_option("display.width", 250, "display.max_columns", 30); print(pd.DataFrame(rows).to_string(index=False))
    print("\nparameter map for ^NDX / ^GSPC: win % and net bps per trade")
    for s in ("^NDX", "^GSPC"):
        d = D[s]; d = d[d.date >= "1990"].reset_index(drop=True); c, t = d.c.tolist(), d.t.tolist(); tab = {}
        for n in (2, 3, 4):
            r = rsi2(c, n)
            for th in (5, 10, 15, 20, 25):
                sig = [v is not None and v < th for v in r]; tab[f"RSI({n})<{th}"] = {f"max {m}d": (lambda x: f"{(x>0).mean()*100:.0f}% {x.mean()*1e4:+.0f} n{len(x)}")(stats(sim(c, t, sig, maxd=m), d)[0]) for m in (3, 5, 10, 15, 20, 40)}
        print(s); print(pd.DataFrame(tab).T.to_string())
