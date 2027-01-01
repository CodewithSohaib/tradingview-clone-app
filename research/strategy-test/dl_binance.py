"""Download full 1-minute history for Binance spot symbols. Usage: dl_binance.py OUTDIR SYMBOL START_MS"""
import json, sys, time, threading, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pandas as pd

OUT, SYM, START = sys.argv[1], sys.argv[2], int(sys.argv[3])
STEP = 1000 * 60_000
NOW = int(time.time() * 1000) // 60_000 * 60_000
URL = "https://data-api.binance.vision/api/v3/klines?symbol={}&interval=1m&startTime={}&endTime={}&limit=1000"
lock, nexttime = threading.Lock(), [0.0]
RATE = 38.0   # requests a second; 2 weight each, limit is 6000 weight a minute

def get(a):
    for k in range(8):
        with lock:
            w = max(0.0, nexttime[0] - time.time())
            nexttime[0] = max(nexttime[0], time.time()) + 1 / RATE
        if w > 0:
            time.sleep(w)
        try:
            with urllib.request.urlopen(URL.format(SYM, a, a + STEP - 1), timeout=30) as r:
                return [[x[0], float(x[1]), float(x[2]), float(x[3]), float(x[4]), float(x[5]), x[8]] for x in json.loads(r.read())]
        except Exception as e:
            time.sleep(min(30, 1.5 ** k))
    raise SystemExit(f"failed at {a}")

starts = list(range(START // 60_000 * 60_000, NOW, STEP))
t0 = time.time()
rows = []
with ThreadPoolExecutor(16) as ex:
    for part in ex.map(get, starts):
        rows.extend(part)
a = np.array(rows, dtype="f8")
d = pd.DataFrame({"t": (a[:, 0] // 1000).astype("i8"), "o": a[:, 1], "h": a[:, 2], "l": a[:, 3], "c": a[:, 4], "v": a[:, 5], "n": a[:, 6].astype("i4")})
d = d.drop_duplicates("t").sort_values("t").reset_index(drop=True)
d.to_parquet(f"{OUT}/{SYM}_1m.parquet")
ts = pd.to_datetime(d.t, unit="s", utc=True)
print(f"{SYM} rows={len(d)} {ts.iloc[0]} -> {ts.iloc[-1]}  calls={len(starts)} secs={time.time()-t0:.0f}")
