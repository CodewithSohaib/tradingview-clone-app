// The small Python program behind the phone link. It listens on the home network, answers
// only questions signed with the key it is given, and says only what Assay's page tells it.
export const DOOR = String.raw`
import sys, os, json, time, socket, hmac, hashlib, threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
cfg = json.loads(sys.stdin.readline()); KEY = bytes.fromhex(cfg["key"]); NAME = socket.gethostname()
out = threading.Lock(); wait = {}; used = {}; count = [0]
def say(x):
    with out:
        sys.stdout.write(json.dumps(x, separators=(",", ":")) + "\n"); sys.stdout.flush()
def sign(kind, nonce, body):
    return hmac.new(KEY, kind + b"\n" + nonce.encode() + b"\n" + body, hashlib.sha256).hexdigest()
def here():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.254.254.254", 9)); return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()
class Door(BaseHTTPRequestHandler):
    timeout = 20
    def log_message(self, *a): pass
    def answer(self, code, body=b"", mark=""):
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body)))
        if mark: self.send_header("X-Sign", mark)
        self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 4000000: return self.answer(413)
        body = self.rfile.read(n); nonce, _, mark = (self.headers.get("X-Sign") or "").partition(".")
        with out:
            ok = 16 <= len(nonce) <= 64 and nonce not in used and hmac.compare_digest(mark.encode(), sign(b"q", nonce, body).encode())
            if ok:
                if len(used) > 40000: used.clear()
                used[nonce] = 1; count[0] += 1
            i = count[0]
        if not ok:
            time.sleep(0.4); return self.answer(403)
        e = wait[i] = [threading.Event(), None]
        say({"id": i, "q": body.decode("utf-8", "replace"), "from": self.client_address[0]})
        e[0].wait(65); wait.pop(i, None)
        if e[1] is None: return self.answer(504)
        text = e[1].encode(); self.answer(200, text, sign(b"a", nonce, text))
class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"
srv = None
# Phones remember the port, so a restart waits a moment for the one it had.
for port in [cfg.get("again")] * 10 + list(range(cfg["port"], cfg["port"] + 8)):
    if not port: continue
    try:
        srv = Server(("", port), Door); break
    except OSError:
        if port == cfg.get("again"): time.sleep(0.2)
if srv is None:
    say({"id": 0, "error": "port"}); sys.exit(5)
def found():
    # Phones call out on the same port number; the answer says where this PC listens.
    u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        u.bind(("", cfg["port"]))
    except OSError:
        return
    while True:
        try:
            d, who = u.recvfrom(64)
            if d == b"assay?": u.sendto(("assay %d %s" % (srv.server_port, NAME)).encode(), who)
        except OSError:
            time.sleep(0.2)
for f in (srv.serve_forever, found): threading.Thread(target=f, daemon=True).start()
def where(): return {"name": NAME, "host": here(), "port": srv.server_port}
say({"id": 0, "ok": where()})
for line in sys.stdin:
    m = json.loads(line)
    if m.get("where"): say({"where": where()}); continue
    e = wait.get(m["id"])
    if e: e[1] = m["a"]; e[0].set()
os._exit(0)
`;
