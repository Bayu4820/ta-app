// dev_gateway.mjs — pengganti N8N untuk uji LOKAL/STAGING tanpa N8N.
// Perilakunya sama dengan n8n/ta_app_webhook.json: cek header X-TA-App-Key → SELECT api.handle(body) → balas JSON
// dengan HTTP status = res.code. Sekaligus menyajikan file app (satu origin, tanpa CORS).
//
//   Linux/Mac : TA_APP_KEY=rahasia PGDATABASE=pbc_staging node tools/dev_gateway.mjs ../app/dist 8790
//   Windows   : powershell -ExecutionPolicy Bypass -File tools\\start_gateway.ps1
//
// Mode kegagalan untuk uji TC-G5 (HANYA dev): POST /__gateway/mode {"mode":"normal|fail2|failAlways|partial|duplicate"}
// Bukan untuk produksi: di produksi pakai N8N (A1 §4, D-014).
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const STATIC = path.resolve(process.argv[2] || '.');
const PORT = Number(process.argv[3] || 8790);
const KEY = process.env.TA_APP_KEY || 'dev-key';
// Bila N8N_URL diisi, gateway TIDAK memanggil Postgres sendiri: request diteruskan apa adanya ke webhook N8N
// (header X-TA-App-Key ikut diteruskan; N8N yang memeriksa key & memanggil api.handle).
const N8N_URL = process.env.N8N_URL || '';
const DEV_MODES = process.env.GATEWAY_DEV_MODES !== '0';
let mode = 'normal';
const attempts = new Map();

function sql(body) {
  return new Promise((resolve, reject) => {
    const b64 = Buffer.from(JSON.stringify(body)).toString('base64');
    const p = spawn('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { env: Object.assign({}, process.env, { PGCLIENTENCODING: 'UTF8' }) });
    let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.stdout.setEncoding('utf8');
    p.on('close', code => code === 0 ? resolve(JSON.parse(out.trim())) : reject(new Error(err.trim() || 'psql exit ' + code)));
    p.stdin.end(`SELECT api.handle(convert_from(decode('${b64}', 'base64'), 'UTF8')::jsonb);\n`);
  });
}
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

http.createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/__gateway/mode' && DEV_MODES) {
      let b = ''; for await (const c of req) b += c;
      mode = JSON.parse(b || '{}').mode || 'normal'; attempts.clear(); log('mode =', mode);
      return send(res, 200, { ok: true, mode });
    }
    if (req.method === 'POST' && req.url === '/webhook/ta-app') {
      let b = ''; for await (const c of req) { b += c; if (b.length > 2e6) return send(res, 413, { message: 'too large' }); }
      const body = JSON.parse(b);
      const k = body.action === 'op' && body.op ? body.op.key : null;
      const n = k ? (attempts.get(k) || 0) + 1 : 0; if (k) attempts.set(k, n);
      const tag = `${body.action}${body.op ? ':' + body.op.type : ''}${k ? ' #' + n : ''}`;
      if (k && ((mode === 'fail2' && n <= 2) || mode === 'failAlways')) { log(tag, '→ 503 (simulasi)'); return send(res, 503, { message: 'simulated' }); }
      if (k && mode === 'partial' && n === 1) { log(tag, '→ 200 tanpa menulis DB (simulasi partial failure)'); return send(res, 200, { ok: true }); }
      if (N8N_URL) {                                   // mode teruskan ke N8N sungguhan
        try {
          const r = await fetch(N8N_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TA-App-Key': req.headers['x-ta-app-key'] || '' }, body: b, signal: AbortSignal.timeout(30000) });
          const text = await r.text();
          log(`${body.action}${body.op ? ':' + body.op.type : ''} → N8N ${r.status}`);
          res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' });
          return res.end(text);
        } catch (e) { log('N8N tidak terjangkau:', e.message); return send(res, 502, { message: 'N8N tidak terjangkau: ' + e.message }); }
      }
      if (req.headers['x-ta-app-key'] !== KEY) return send(res, 403, { message: 'Authorization data is wrong!' });  // seperti Header Auth N8N
      const r = await sql(body);
      if (k && mode === 'duplicate') { const d = await sql(body); log(tag, 'dikirim ganda → dedup =', !!d.dedup); }
      log(tag, '→', r.ok ? 200 : r.code, r.ok ? '' : r.msg);
      return send(res, r.ok ? 200 : (Number(r.code) || 400), r);
    }
    if (req.method === 'GET') {
      const rel = decodeURIComponent((req.url.split('?')[0] === '/' ? '/ta-app.html' : req.url.split('?')[0]));
      const f = path.join(STATIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
      if (f.startsWith(STATIC) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json',
                        '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream',
                             'Cache-Control': f.endsWith('sw.js') || f.endsWith('.html') ? 'no-cache' : 'max-age=3600' });
        return fs.createReadStream(f).pipe(res);
      }
    }
    send(res, 404, { message: 'not found' });
  } catch (e) {
    log('ERROR', e.message);
    send(res, 500, { message: 'gateway error' });   // seperti N8N saat node Postgres gagal → tablet akan retry
  }
}).listen(PORT, () => log(`gateway dev di http://127.0.0.1:${PORT}  (static: ${STATIC})` + (N8N_URL ? `  → meneruskan ke N8N ${N8N_URL}` : '  → langsung ke Postgres (tanpa N8N)')));
