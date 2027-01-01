"""Download every intraday bar Yahoo will give for the futures, save raw JSON + tidy parquet."""
import json, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pandas as pd

OUT = sys.argv[1]
SYMS = {"GC=F": "GC", "ES=F": "ES", "NQ=F": "NQ", "YM=F": "YM", "RTY=F": "RTY", "SI=F": "SI"}
NOW = int(time.time())
HOST = "https://query1.finance.yahoo.com/v8/finance/chart/"

def get(url, tries=5):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            body = e.read()[:200]
            if e.code in (404, 422):
                return {"_err": e.code, "_body": body.decode("utf8", "replace")}
            time.sleep(2 ** k)
        except Exception:
            time.sleep(2 ** k)
    return {"_err": "gave up"}

def frame(j):
    if "_err" in j or not j.get("chart", {}).get("result"):
        return None, j.get("_err") or j["chart"].get("error")
    r = j["chart"]["result"][0]
    if not r.get("timestamp"):
        return None, "no rows"
    q = r["indicators"]["quote"][0]
    df = pd.DataFrame({"t": r["timestamp"], "o": q["open"], "h": q["high"], "l": q["low"], "c": q["close"], "v": q["volume"]})
    return df, None

jobs = []
for s, n in SYMS.items():
    for k in range(4):
        p2 = NOW - k * 7 * 86400
        p1 = max(p2 - int(7.15 * 86400), NOW - int(29.9 * 86400))
        jobs.append((n, "1m", f"{HOST}{urllib.parse.quote(s)}?interval=1m&period1={p1}&period2={p2}&includePrePost=true"))
    for iv in ("5m", "15m", "30m"):
        jobs.append((n, iv, f"{HOST}{urllib.parse.quote(s)}?interval={iv}&range=60d&includePrePost=true"))
    jobs.append((n, "60m", f"{HOST}{urllib.parse.quote(s)}?interval=60m&range=730d&includePrePost=true"))
    jobs.append((n, "1d", f"{HOST}{urllib.parse.quote(s)}?interval=1d&period1=0&period2={NOW}"))

def run(job):
    n, iv, url = job
    df, err = frame(get(url))
    return n, iv, df, err

with ThreadPoolExecutor(6) as ex:
    res = list(ex.map(run, jobs))
parts = {}
for n, iv, df, err in res:
    if df is None:
        print("MISS", n, iv, err)
        continue
    parts.setdefault((n, iv), []).append(df)
for (n, iv), dfs in sorted(parts.items()):
    d = pd.concat(dfs, ignore_index=True)
    d = d.dropna(subset=["c"]).drop_duplicates("t", keep="first").sort_values("t").reset_index(drop=True)
    d.to_parquet(os.path.join(OUT, f"{n}_{iv}.parquet"))
    ts = pd.to_datetime(d.t, unit="s", utc=True)
    print(f"{n:4s} {iv:4s} rows={len(d):6d} {ts.iloc[0]} -> {ts.iloc[-1]}")
