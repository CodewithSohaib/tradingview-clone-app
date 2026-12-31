// Runs Assay without the Claude desktop app: `node server.mjs`, then open the address
// it prints. Listens on this computer only and passes requests on to Yahoo, nothing else.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url)), port = Number(process.env.PORT || 4173), upstream = process.env.ASSAY_UPSTREAM || '';
// Nothing on the page, custom scripts included, may talk to any other site.
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; worker-src blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'";
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png' };
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), host = (req.headers.host || '').split(':')[0], from = req.headers['sec-fetch-site'];
  if (host !== 'localhost' && host !== '127.0.0.1') { res.writeHead(403).end(); return; }
  if (url.pathname === '/yahoo') {
    let to; try { to = new URL(url.searchParams.get('u')); } catch { res.writeHead(400).end(); return; }
    if (to.origin !== 'https://query1.finance.yahoo.com' || (from && from !== 'same-origin')) { res.writeHead(403).end(); return; }
    try { const r = await fetch(upstream ? upstream + to.pathname + to.search : to, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(25000) }); res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(Buffer.from(await r.arrayBuffer())); } catch { res.writeHead(502).end(); }
    return;
  }
  const path = normalize(join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
  if (!path.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    let body = await readFile(path);
    if (path.endsWith('index.html') && !url.searchParams.has('plain')) body = body.toString().replace('<title>', '<meta name="assay-proxy" content="/yahoo?u=">\n<title>');
    res.writeHead(200, { 'Content-Type': `${TYPES[extname(path)] || 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Assay is at http://localhost:${port}`));
