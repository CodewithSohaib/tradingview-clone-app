# Is there an 80-90% win rate strategy for gold, US500 and US100?

Tested on 1 January 2027 with data up to 31 December 2026.

**On 1, 5, 15 and 30 minute charts: no.** About 660 million backtests were run. Around 22 million set-ups won 80% or more of their trades and made money in the first half of the data. Only 31% of those still made money afterwards.

**On the daily chart of US100 and US500: yes, one simple rule held up.** It does not work on gold.

## The rule that held up

Daily chart, long only, US100 and US500.

- Buy at the close when RSI(2) closes under 10.
- Sell at the first daily close that is at least 0.1% above your buy price, or at the 10th close.
- Stop 5% under the buy price.

| | US100 | US500 |
| --- | --- | --- |
| Trades, 1990-2026 | 540 | 518 |
| Won | 84.8% | 86.7% |
| Average per trade after costs | +0.55% | +0.38% |
| Average win / average loss | +1.49% / -4.72% | +1.01% / -3.73% |
| Worst trade | -12.3% | -5.4% |
| Deepest drawdown, no leverage | 20% | 23% |
| Return a year, no leverage | 7.8% | 5.2% |
| Won, 2010-2026 only | 86.9% | 88.4% |
| Buying on random days, same exits | +0.13% | +0.10% |

Larry Connors and Cesar Alvarez published the RSI(2) entry around 2008, so the years from 2010 on are a fair test.

What to know before using it:

- One average loss costs about three to four average wins.
- The stop can be jumped. On 24 August 2015 the market opened far below it and the trade lost 12.3%. With 10x leverage that is more than the whole account.
- On the index futures, which trade like a broker's CFD, the rule won 83-86% and made 0.30% to 0.35% per trade (2001-2026).
- Holding the index the whole time earned more (US100 15.1% a year before financing), with an 83% drawdown on the way.
- Most of the win rate comes from the exit. Buying on random days with a similar exit already wins 81-85%. The RSI signal is what adds the profit.

Every trade is in `results/daily-rule-trades.csv`, so each one can be checked on a chart.

## Why 80-90% on short charts proves nothing

- **The exit makes the win rate.** Entering at random with a target of 0.25 ATR and no stop wins 88-98% of trades on these charts and loses money on all of them (`results/random-entries.csv`).
- **The entry hardly matters.** 40 famous strategies, from EMA crosses to order blocks, won 76-84% with a small target and wide stop. All 40 lost money after costs (`results/famous-strategies.csv`).
- **Random prices look just as good.** The same search was run on scrambled prices, which have real volatility but no pattern. On 10 of 12 charts the real winner scored below the average scrambled winner (`results/real-vs-scrambled.csv`).
- **Grid and martingale.** All 390 set-ups on two years of gold won 90% or more of their baskets. 87% of them emptied the account and 99% lost money.

`results/best-per-chart.csv` has the best 80%+ strategy for each market and timeframe, picked on the first 75% of the days, and what it did on the rest. 10 of the 12 fell below 80% and 7 lost money. The one with a clear profit at 80%+ (US100, 1 minute) then failed on earlier months, on US500 and on two years of gold.

One four-week sample of 1-minute gold did look better than chance. Its 38 best 80% strategies were run on the two years before, and none made money.

## What was tested

- About 550 entry rules: trend, breakout, mean reversion, all TA-Lib candle patterns that occurred, chart patterns, harmonics, smart money concepts, sessions and opening ranges, pivots, volume, Renko, classic systems, calendar effects, cross-market signals, and popular combinations.
- Each one also reversed, with 86 filters and 102 exits, for long, short and both.
- Separately: machine learning (343 set-ups), pairs trading US100 against US500 (341) and grid or martingale systems (2,014).

Not tested: order flow, news reactions, options or sentiment data, and anything that depends on a trader's judgement.

## Data

| Market | 5, 15, 30 minutes | 1 minute | Daily |
| --- | --- | --- | --- |
| Gold | 2 years (PAXG token, 0.96 correlation with futures) and 60 days of futures | 2 years | 2000-2026 |
| US500, US100 | 6 months (fund tokens) and 60 days of futures | 3 months (Dukascopy) | 1990-2026 |

The index minute data is short. More history could change details, but the random and scrambled tests give no reason to expect an 80% strategy to appear.

Costs: gold $0.30 spread, US500 0.5 points, US100 1.5 points, plus slippage. A bar that touches both stop and target counts as a loss. Entries fill at the next bar's open.

## Checks on the test itself

- Two separately written simulators agreed on all 83,326 trades compared (`test_engine.py`).
- Cutting off the future changed no signal in about 283,000 comparisons (`test_lookahead.py`).
- On random prices the average result equals the trading cost (`test_random.py`).
- The grid simulator breaks even in a fair game (`test_grid.py`).

## Running it

```
pip install numpy pandas numba pyarrow TA-Lib lightgbm
python final_rule.py                          # the daily rule, downloads its own data
mkdir -p data/yahoo data/binance out
python dl_yahoo.py data/yahoo                 # 60 days of futures
python dl_binance.py data/binance PAXGUSDT 1598572800000
python run2.py data out y5_GOLD:5,15,30       # full search on one market
python analyze.py out 3                       # best picks and what they did afterwards
```
