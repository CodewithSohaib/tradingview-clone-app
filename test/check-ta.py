# Compares js/ta.js with TA-Lib on the same bars. Usage: node test/dump-ta.mjs out.json && python test/check-ta.py out.json
import json, sys
import numpy as np, talib as T
d = json.load(open(sys.argv[1]))
o, h, l, c, v = (np.array(d[k], float) for k in 'ohlcv')
mine = {k: np.array([np.nan if x is None else x for x in a], float) for k, a in d['out'].items()}
m, s, _ = T.MACD(c, 12, 26, 9); k, dd = T.STOCH(h, l, c, 14, 3, 0, 3, 0); ad, au = T.AROON(h, l, 14)
ref = dict(sma=T.SMA(c, 20), ema=T.EMA(c, 21), wma=T.WMA(c, 14), dema=T.DEMA(c, 20), tema=T.TEMA(c, 20), kama=T.KAMA(c, 30), rsi=T.RSI(c, 14), atr=T.ATR(h, l, c, 14),
  stdev=T.STDDEV(c, 20), macd=m, macdsig=s, stochk=k, stochd=dd, cci=T.CCI(h, l, c, 20), adx=T.ADX(h, l, c, 14), plus=T.PLUS_DI(h, l, c, 14), minus=T.MINUS_DI(h, l, c, 14),
  roc=T.ROC(c, 10), mom=T.MOM(c, 10), willr=T.WILLR(h, l, c, 14), obv=T.OBV(c, v), mfi=T.MFI(h, l, c, v, 14), highest=T.MAX(h, 20), lowest=T.MIN(l, 20),
  sar=T.SAR(h, l, 0.02, 0.2), linreg=T.LINEARREG(c, 20), slope=T.LINEARREG_SLOPE(c, 20), trix=T.TRIX(c, 15), aroonup=au, aroondn=ad)
bad = 0
for name, r in ref.items():
    a = mine[name].copy()
    if name == 'obv': a = a + (r[500] - a[500])   # only the starting value differs
    lo = 400                                       # smoothing that starts differently has converged by here
    both = ~np.isnan(a[lo:]) & ~np.isnan(r[lo:])
    err = np.max(np.abs(a[lo:][both] - r[lo:][both])) / max(1e-9, np.nanstd(r[lo:]))
    ok = both.all() and err < 1e-6
    bad += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {name:9s} worst difference {err:.2e} of one standard deviation, compared {both.sum()} bars")
print('all match' if not bad else f'{bad} do not match'); sys.exit(bool(bad))
