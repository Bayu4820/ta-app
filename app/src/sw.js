/* sw.js — service worker TA App (build produksi).
   - Membuat app bisa dipasang ("Install app" / "Add to Home Screen").
   - TIDAK pernah menyentuh request ke /webhook/ (data selalu langsung ke server; antrean sync dikelola app di IndexedDB).
   - OFFLINE_SHELL = true : halaman app disimpan, sehingga app tetap BISA DIBUKA saat tidak ada internet
                            (network-first: selalu ambil versi terbaru bila online).
     OFFLINE_SHELL = false: hanya meneruskan request, tidak menyimpan apa pun.
   Nilai diisi build.py dari TA_DEPLOY.offlineShell — keputusan Owner (A2 §2.2: offline penuh di luar cakupan). */
const CACHE = '__CACHE__';
const OFFLINE_SHELL = __OFFLINE__;
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', e => {
  self.skipWaiting();
  if (OFFLINE_SHELL) e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/webhook')) return; // biarkan lewat apa adanya
  if (!OFFLINE_SHELL) return;
  const isPage = req.mode === 'navigate';
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(isPage ? '/' : req, copy)); }
      return res;
    }).catch(() => caches.match(isPage ? '/' : req).then(r => r || Response.error()))
  );
});
