// Uji regresi 0.6.1: event beforeinstallprompt datang sebelum boot selesai (terlihat di Galaxy Tab A11+).
// Jalankan setelah `python3 build.py`:  node app/tests/pwa_event_awal.mjs
// Lulus bila tidak ada pageerror dan layar login tampil.
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const dir = new URL('../dist', import.meta.url).pathname;
const srv = http.createServer((q,r)=>{ let p=q.url.split('?')[0]; if(p==='/')p='/ta-app.html'; const f=path.join(dir,p);
 if(fs.existsSync(f)){ r.writeHead(200,{'Content-Type': p.endsWith('.html')?'text/html':p.endsWith('.js')?'application/javascript':'application/octet-stream'}); r.end(fs.readFileSync(f)); } else { r.writeHead(404); r.end(); } }).listen(8799);
const b = await chromium.launch(); const pg = await b.newPage();
pg.on('console', m=>console.log('console:', m.type(), m.text()));
let errs = 0; pg.on('pageerror', e=>{ errs++; console.log('pageerror:', e.message); });
await pg.addInitScript(()=>{ // fire beforeinstallprompt as early as possible (as a WebAPK/tab may)
  const orig = window.addEventListener.bind(window);
  window.addEventListener = (t, fn, o) => { orig(t, fn, o); if (t==='beforeinstallprompt') { const e = new Event('beforeinstallprompt'); e.prompt=()=>{}; e.userChoice=Promise.resolve(); setTimeout(()=>fn(e),0); } };
});
await pg.goto('http://localhost:8799/'); await pg.waitForTimeout(2500);
console.log('app html length:', (await pg.innerHTML('#app')).length);
console.log((await pg.innerText('body')).slice(0,200));
const ok = errs === 0 && (await pg.innerText('body')).includes('Masuk ke TA App');
console.log(ok ? 'LULUS: tanpa error, layar login tampil' : 'GAGAL');
await b.close(); srv.close(); process.exit(ok ? 0 : 1);
