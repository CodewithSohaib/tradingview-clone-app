"""The best-known strategies as commonly taught (no extra filter, both directions), whole period, per chart."""
import sys, json, glob, os; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd
POP = ["EMA 9/21 cross", "SMA 50/200 cross", "MACD 12/26/9 signal cross", "EMA 200 + MACD + Parabolic SAR", "Supertrend 10/3 flip", "Supertrend + EMA 200 + ADX", "Ichimoku TK cross", "Donchian 20 breakout", "TTM squeeze release",
       "RSI 14 under 30 / over 70", "RSI 2 under 5 / over 95", "Bollinger 20/2 close outside", "Bollinger + RSI 30/70", "stochastic 14/3/3 cross in extreme", "RSI divergence", "VWAP 2 SD fade", "cash VWAP pullback in trend", "engulfing", "pin bar", "inside bar breakout",
       "opening range 09:30 15m breakout", "opening range 09:30 30m breakout", "Asian range breakout in London", "prior day high/low sweep", "fair value gap, retrace entry", "silver bullet (FVG retrace 10-11)", "order block retest, swing 5", "liquidity sweep of 20-bar extreme", "sweep then structure shift", "optimal trade entry 0.62, swing 5",
       "supply/demand zone retest", "head and shoulders, swing 5", "double bottom/top, neckline break, swing 5", "3 EMA + Williams fractal pullback", "stochastic + RSI 50 + MACD", "UT Bot + Hull + Schaff", "Heikin-Ashi strong candle", "noise-area breakout", "Gartley, swing 5", "Elliott wave 3 start, swing 5"]
def table(folder, exits, charts=None):
    rows = []
    for p in sorted(glob.glob(folder + "/*.json")):
        ch = os.path.basename(p)[:-5]
        if charts and ch not in charts: continue
        m = json.load(open(p)); base = np.load(p[:-5] + ".npz")["base"]; nm = {n: i for i, (_, n) in enumerate(m["signals"])}
        for s in POP:
            for e in exits:
                if s in nm: r = base[m["exits"].index(e), nm[s], 0, 2].sum(0); rows.append((s, e, ch, int(r[0]), r[1] / max(r[0], 1) * 100, r[2] / max(r[0], 1)))
    return pd.DataFrame(rows, columns=["strategy", "exit", "chart", "n", "win", "net"])
if __name__ == "__main__":
    ex = ["TP 2 SL 1", "TP 0.5 SL 2", "TP 0.5 SL 4"]; d = table(sys.argv[1], ex, sys.argv[2].split(",") if len(sys.argv) > 2 else None); d = d[d.n >= 20]
    g = d.groupby(["strategy", "exit"]).apply(lambda x: pd.Series({"charts": len(x), "trades": x.n.sum(), "win": (x.win * x.n).sum() / x.n.sum(), "net": (x.net * x.n).sum() / x.n.sum(), "profitable charts": (x.net > 0).sum()})).unstack("exit")
    pd.set_option("display.width", 220, "display.max_columns", 30); print(pd.concat({e: g.xs(e, axis=1, level=1)[["trades", "win", "net", "profitable charts"]] for e in ex}, axis=1).round(1).to_string())
    print("charts:", d.chart.nunique())
