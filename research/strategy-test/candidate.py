"""The one 1-minute pick that held up at first (US100), run on earlier months, US500 and gold. It failed there. Usage: candidate.py DATADIR bn_US100:1"""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
import numpy as np, pandas as pd, detail
root = sys.argv[1]; name, tf = sys.argv[2].split(":"); c = detail.Chart(root, name, int(tf))
for sig, inv, flt, ex, mode in (("TA-Lib xsidegap3methods", 1, "day range over normal", "TP 1 SL 6", "both"), ("TA-Lib xsidegap3methods", 1, "no filter", "TP 1 SL 6", "both"), ("cash VWAP cross", 0, "with prior day up", "TP 1.5 SL 6", "both")):
    t = c.trades(sig, inv, flt, ex, mode)
    for nm, q in (("before 25 Sep 2026 (never seen)", t[t.date < "2026-09-25"]), ("25 Sep on", t[t.date >= "2026-09-25"])):
        if len(q) >= 5: s = detail.summary(q); print(f"{name} {tf}m | {sig}{' REV' if inv else ''} | {flt} | {nm}: n={s['trades']} win {s['win']}% net {s['net_bps']} bps ({s['net_ci']}) worst {s['worst']}")
