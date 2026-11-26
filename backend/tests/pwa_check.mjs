// Cek PWA build produksi: manifest terbaca, service worker aktif, installable menurut Chrome,
// request webhook TIDAK di-cache, dan (opsional) app bisa dibuka offline bila offlineShell = true.
//   node tests/pwa_check.mjs http://127.0.0.1:8790 [expectOffline]
const { chromium } = await import('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8790';
const EXPECT_OFFLINE = process.argv[3] === 'offline';
const res = []; const ok = (n, c, i) => { res.push(!!c); console.log(c ? 'LULUS' : '*** GAGAL ***', n, i ? '— ' + i : ''); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(BASE + '/'); await page.waitForTimeout(2500);

const cdp = await ctx.newCDPSession(page);
const man = await cdp.send('Page.getAppManifest');
ok('Manifest terbaca tanpa error', man.url && !(man.errors || []).length, JSON.stringify(man.errors || []));
let inst; try { inst = await cdp.send('Page.getInstallabilityErrors'); } catch (e) { inst = { installabilityErrors: [{ errorId: 'cdp-tidak-mendukung' }] }; }
ok('Chrome menganggap app bisa dipasang (installable)', !inst.installabilityErrors.length, JSON.stringify(inst.installabilityErrors));
const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return r && (r.active || r.waiting || r.installing) ? r.scope : null; });
ok('Service worker terdaftar', !!sw, sw);
ok('Ikon & tema dari manifest', await page.evaluate(() => !!document.querySelector('link[rel=manifest]') && document.querySelector('meta[name=theme-color]').content === '#0f6e66'));

// login & satu operasi: webhook tetap ke server (tidak lewat cache)
await page.locator('.modal input[type=password]').fill('kunci-uji');
await page.locator('.modal .actions button', { hasText: 'Simpan' }).click(); await page.waitForTimeout(1500);
await page.reload(); await page.waitForTimeout(1500);   // dikontrol service worker
const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
await page.fill('#login-id', 'ta1'); await page.fill('.pin', '1111'); await page.getByRole('button', { name: 'Masuk' }).click(); await page.waitForTimeout(1500);
ok('Login lewat webhook saat halaman dikontrol service worker', controlled && await page.locator('h2', { hasText: 'Sesi discovery saya' }).count());
const cached = await page.evaluate(async () => { const keys = await caches.keys(); let n = 0; for (const k of keys) for (const r of await (await caches.open(k)).keys()) if (r.url.includes('/webhook')) n++; return n; });
ok('Tidak ada request webhook di cache browser', cached === 0, 'jumlah: ' + cached);
await page.screenshot({ path: (process.env.SHOTS || '/tmp/') + 'pwa-home.png' });

// buka ulang tanpa internet
await ctx.setOffline(true);
let opened = false;
try { await page.reload({ timeout: 8000 }); await page.waitForTimeout(1500); opened = await page.locator('.topbar, .login').count() > 0; } catch (e) { opened = false; }
if (EXPECT_OFFLINE) {
  ok('offlineShell=true: app tetap terbuka tanpa internet', opened);
  if (opened) {
    await page.getByRole('button', { name: '+ Sesi baru' }).click(); await page.waitForTimeout(300);
    await page.locator('.modal .actions button', { hasText: 'Buat sesi' }).click(); await page.waitForTimeout(500);
    await page.locator('.field[data-k="h_dealname"] input').fill('Dibuat saat offline'); await page.waitForTimeout(800);
    ok('…dan isian tersimpan lokal menunggu sync', /Offline|mencoba|menunggu/i.test(await page.locator('#syncchip').textContent()));
    await ctx.setOffline(false);
    await page.evaluate(() => { UI.tablet.part().outbox.forEach(o => o.nextAt = 0); UI.tablet.kick(0); });
    await page.waitForTimeout(4000);
    ok('…lalu tersinkron saat online lagi', (await page.locator('#syncchip').textContent()).includes('Tersinkron'));
  }
} else {
  ok('offlineShell=false: app TIDAK terbuka tanpa internet (sesuai A2 §2.2 saat ini)', !opened);
}
console.log('ERRORS:', errors.length ? errors : 'none');
console.log(`HASIL: ${res.filter(Boolean).length} lulus, ${res.filter(x => !x).length} gagal`);
await browser.close();
