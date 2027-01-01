"""The one rule that held up. Daily chart, long only, US100 and US500.

Buy   at the close when RSI(2) closes under 10.
Sell  at the first daily close that is 0.1% or more above the buy price, or at the 10th close.
Stop  5% under the buy price (a gap through it fills at that day's open).

Prints the full record and writes every trade to results/daily-rule-trades.csv. The packages it needs are in README.md.
Usage: python final_rule.py"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np, pandas as pd
from daily import get
from daily_check import rsi2
from daily_stop import sim

def record(symbol, seed=11):
    d = get(symbol); d = d[d.date >= "1990"].reset_index(drop=True)
    r = rsi2(d.c.tolist()); signal = [v is not None and v < 10 for v in r]
    trades, equity, drawdown = sim(d, signal, maxd=10, stop=0.05)
    x = np.array([g for _, _, g in trades]); year = d.date.dt.year.to_numpy()[[i for i, _, _ in trades]]; held = np.array([k - i for i, k, _ in trades])
    years = (d.t.iloc[-1] - d.t.iloc[200]) / 86400 / 365.25; by_year = pd.Series(x, year).groupby(level=0).sum() * 100; late = year >= 2010
    rs = np.random.default_rng(seed); parts = {y: x[year == y] for y in by_year.index}
    spread = [np.concatenate([parts[y] for y in rs.choice(by_year.index, len(by_year))]).mean() * 100 for _ in range(4000)]
    share = 1.3 * len(x) / (len(d) - 200 - held.sum() + len(x)); chance = []
    for _ in range(200):                                                       # same exits, but buying on random days
        q, _, _ = sim(d, (rs.random(len(d)) < share).tolist(), maxd=10, stop=0.05); chance.append(np.mean([g for _, _, g in q]) * 100)
    print(f"{symbol}  {d.date.iloc[200].date()} to {d.date.iloc[-1].date()}")
    print(f"  {len(x)} trades ({len(x)/years:.0f} a year), {(x>0).mean()*100:.1f}% won, {x.mean()*100:+.2f}% per trade after costs (95% range {np.percentile(spread,2.5):+.2f} to {np.percentile(spread,97.5):+.2f})")
    print(f"  average win {x[x>0].mean()*100:+.2f}%, average loss {x[x<=0].mean()*100:+.2f}%, worst {x.min()*100:.1f}%, held {held.mean():.1f} days on average")
    print(f"  without leverage: {(equity**(1/years)-1)*100:.1f}% a year, deepest drawdown {drawdown*100:.0f}%, losing years {int((by_year<0).sum())} of {len(by_year)}")
    print(f"  2010 on: {late.sum()} trades, {(x[late]>0).mean()*100:.1f}% won, {x[late].mean()*100:+.2f}% per trade")
    print(f"  buying on random days instead: {np.mean(chance):+.2f}% per trade, best of {len(chance)} tries {max(chance):+.2f}%")
    print(f"  RSI(2) at the last close: {r[-1]:.1f}{'  <- buy signal' if r[-1] < 10 else ''}")
    return pd.DataFrame([dict(symbol=symbol, bought=d.date[i].date(), rsi2=round(r[i], 1), buy=round(d.c[i], 2), sold=d.date[k].date(), days=k - i, net_percent=round(g * 100, 2)) for i, k, g in trades])

if __name__ == "__main__":
    t = [record(s) for s in ("^NDX", "^GSPC", "GC=F")]                         # gold is shown because it fails
    pd.concat(t[:2]).to_csv(os.path.join(HERE, "results", "daily-rule-trades.csv"), index=False)
