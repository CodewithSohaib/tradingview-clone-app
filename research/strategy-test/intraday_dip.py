"""The daily dip rule moved to intraday bars, overnight holds allowed, compared with random entry bars under the same exit."""
import sys, json, urllib.request, urllib.parse; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
from daily_check import rsi2
ROOT = sys.argv[1]; rs = np.random.default_rng(3)
def yahoo(s, iv, rg):
    u = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(s)}?interval={iv}&range={rg}&includePrePost=false"; r = json.loads(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=40).read())["chart"]["result"][0]; q = r["indicators"]["quote"][0]
    return pd.DataFrame({"t": r["timestamp"], "c": q["close"], "o": q["open"]}).dropna().reset_index(drop=True)
def outcomes(c, t, maxb, minp, cost):
    n = len(c); R = np.full(n, np.nan); K = np.zeros(n, int)
    for i in range(200, n - 1):
        k = i
        while True:
            k += 1; g = c[k] / c[i] - 1
            if g > minp or k - i >= maxb or k == n - 1: break
        R[i] = g - cost - 0.05 / 365 * max(0, round((t[k] - t[i]) / 86400)); K[i] = k
    return R, K
def walk(idx, R, K):
    free = -1; out = []
    for i in idx:
        if i >= free and not np.isnan(R[i]): out.append(R[i]); free = K[i]
    return np.array(out)
rows = []; src = []
for s in ("QQQ", "SPY", "GLD"): src.append((s + " 60m fund, 2.9y", yahoo(s, "60m", "730d"), 1.0e-4, 7))
for s, nm in (("NQ", "US100"), ("ES", "US500"), ("GC", "GOLD")):
    d = pd.read_parquet(f"{ROOT}/yahoo/{s}_5m.parquet")[["t", "o", "c"]]
    for tf in (30, 15, 5): g = d.assign(k=d.t // (tf * 60)).groupby("k").agg(t=("t", "first"), o=("o", "first"), c=("c", "last")).reset_index(drop=True); src.append((f"{nm} {tf}m futures, 60d", g, 1.0e-4, 1380 // tf))
p = pd.read_parquet(f"{ROOT}/binance/PAXGUSDT_1m.parquet"); p = p[p.t >= 1735689600]
for tf in (30, 15, 5): src.append((f"GOLD {tf}m token, 2y", p.assign(k=p.t // (tf * 60)).groupby("k").agg(t=("t", "first"), o=("o", "first"), c=("c", "last")).reset_index(drop=True), 1.0e-4, 1440 // tf))
for nm, d, cost, perday in src:
    c, t = d.c.to_numpy(float), d.t.to_numpy(float); r = np.array([np.nan if v is None else v for v in rsi2(c.tolist())])
    for maxb, minp in ((10, 0.001), (2 * perday, 0.001), (10 * perday, 0.001)):
        R, K = outcomes(c, t, maxb, minp, cost); x = walk(np.flatnonzero(r < 10), R, K); alld = np.arange(200, len(c) - 1); dens = min(1.0, 1.3 * len(x) / max(len(alld) * 0.6, 1)); m = []; w = []
        for _ in range(300): y = walk(alld[rs.random(len(alld)) < dens], R, K); m.append(y.mean()); w.append((y > 0).mean())
        m = np.array(m); rows.append((nm, f"{maxb} bars", len(x), round((x > 0).mean() * 100), round(x.mean() * 1e4, 1), round(np.mean(w) * 100), round(m.mean() * 1e4, 1), round((m >= x.mean()).mean(), 3), round(x.min() * 100, 1)))
pd.set_option("display.width", 200); print(pd.DataFrame(rows, columns=["data", "max hold", "trades", "win %", "net bps", "random win %", "random net", "chance", "worst %"]).to_string(index=False))
