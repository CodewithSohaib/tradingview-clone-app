"""Dukascopy client that respects the server's allowance: one connection, 100 files, then a quiet pause. Safe to stop and restart."""
import sys, os, ssl, time, http.client, urllib.parse, datetime as dt, collections
RAW, MINUTES, REST, PACE = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]); HOST = "datafeed.dukascopy.com"; px = urllib.parse.urlparse(os.environ["HTTPS_PROXY"]); ctx = ssl.create_default_context(cafile="/root/.ccr/ca-bundle.crt"); t0 = time.time(); stop = t0 + MINUTES * 60
IDX, XAU = ["USATECHIDXUSD", "USA500IDXUSD"], ["XAUUSD"]; jobs = collections.deque(); seen = set()
def add(syms, side, y1, y0, every=1):
    d = dt.date(y1, 12, 31)
    while d >= dt.date(y0, 1, 1):
        if d.weekday() != 5 and (every == 1 or d.toordinal() % every == 0):
            for s in syms:
                j = (s, d, side)
                if j not in seen and not os.path.exists(f"{RAW}/{s}/{d:%Y%m%d}_{side}.bi5"): jobs.append(j); seen.add(j)
        d -= dt.timedelta(1)
add(IDX, "ASK", 2026, 2025, 18)
for y in range(2026, 2017, -1): add(IDX, "BID", y, y); add(IDX, "ASK", y, y, 18); (add(XAU, "BID", y, y), add(XAU, "ASK", y, y, 18)) if y < 2025 else None
print(f"{len(jobs)} files wanted", flush=True); last = 0.0; tries = 0; total = 0
while jobs and time.time() < stop:
    c = None; n = 0; err = ""
    try:
        c = http.client.HTTPSConnection(px.hostname, px.port, timeout=50, context=ctx); c.set_tunnel(HOST, 443); c.connect()
        while jobs and n < 100:
            s, d, x = jobs[0]; t = time.time(); c.request("GET", f"/datafeed/{s}/{d.year:04d}/{d.month-1:02d}/{d.day:02d}/{x}_candles_min_1.bi5", headers={"User-Agent": "Mozilla/5.0", "Connection": "keep-alive"}); r = c.getresponse(); b = r.read()
            if r.status not in (200, 404): err = str(r.status); break
            os.makedirs(f"{RAW}/{s}", exist_ok=True); p = f"{RAW}/{s}/{d:%Y%m%d}_{x}.bi5"; open(p + ".part", "wb").write(b if r.status == 200 else b""); os.replace(p + ".part", p); jobs.popleft(); n += 1; time.sleep(PACE)
            if time.time() - t > 6 and n > 3: err = "slowed down"; break
    except Exception as e: err = type(e).__name__
    finally:
        if c: c.close()
    total += n; now = time.time()
    if n: print(f"{now-t0:6.0f}s  got {n} (total {total}, left {len(jobs)}), idle before {0 if not last else now-last:.0f}s, refusals {tries} {err}", flush=True); last = time.time(); tries = 0; time.sleep(REST)
    else: tries += 1; print(f"{now-t0:6.0f}s  refused ({err})", flush=True); time.sleep(150)
print("finished" if not jobs else "time up", flush=True)
