# Catatan perubahan — TA App

## Versi : prototipe-0.6.1 (8 Des 2026)

Mengacu ke: *Dokumen 2 — Pemasangan di Galaxy Tab A11+ dan Pengiriman, v1.0 (4 Des 2026)*.

**Yang diubah dari 0.6:**
- `app/src/main.js`: `render()` tidak lagi error bila event pemasangan PWA (`beforeinstallprompt`) datang sebelum app selesai dimuat.
  Ditemukan saat uji pasang di Galaxy Tab A11+ lewat USB (`localhost`): Console menampilkan
  *Cannot read properties of null (reading 'st')* dan app tertahan di layar pembuka. Uji regresi: `app/tests/pwa_event_awal.mjs`.
- `app/src/main.js`: app meminta penyimpanan permanen dengan `navigator.storage.persist()`. *Dokumen 2 §6 butir 2.*
  Cek di tablet lewat chrome://inspect: `await navigator.storage.persisted()` harus `true`.
- `app/src/config.js`: `APP_VERSION` = prototipe-0.6.1 (8 Des 2026).

**Hasil uji 0.6.1 (laptop/sandbox):** SQL C1 146/146, E2E 31/31, PWA 7/7, browser 10/10, 16/16, 27/27, reset-PIN draf aman lulus, `pwa_event_awal` lulus.
Belum diuji ulang di tablet. Pemasangan penuh sesuai Dokumen 2 §5 tetap menunggu VPS dengan HTTPS.


## Versi : prototipe-0.6 (6 Des 2026)

Mengacu ke: *Dokumen 1 — Perbaikan TA App Sebelum Dipasang di Tablet, v1.0 (4 Des 2026)*.
Zip: `ta-app-source-0.6-2026-12-06.zip` · repo: `Bayu4820/ta-app` (branch `main`).

**Jalur : A (Vercel)** — alamat: https://ta-app-review-vercel-06.vercel.app/
(file yang di-upload: `ta-app-review-vercel.zip` dari build prototipe-0.6). Alasan: VPS dengan HTTPS belum berdiri.
Dokumen 1 §2 mengizinkan jalur A untuk Review Kedua (tampilan dan alur, data fiktif).

**Batasan jalur A (yang tidak ada di jalur ini):**
- Server disimulasikan di browser. Tidak tersambung ke N8N maupun Postgres. Pesan app seperti
  "dikirim ke DB PBC via N8N" juga hanya simulasi.
- Data tersimpan di tablet itu saja dan hilang bila data browser dihapus. Tidak ada backup.
- Hanya pintasan di layar utama, bukan aplikasi terpasang penuh (tanpa manifest dan service worker).
- Akun uji simulasi (dengan PIN uji) memang ada di build review. Ini sengaja, sesuai perbaikan 1 langkah 1.
  Build tablet (`ta-app.html`) bersih.
- Tidak bisa menguji TC-X2 (HTTPS ke server) dan TC-A8 (backup). Keduanya menunggu jalur B (VPS).

**Yang diubah dari 0.5:**
- `app/src/sim_data.js` (baru), `sim_data_prod.js` (baru), `config.js`, `main.js`: akun dan PIN uji serta teks "Tentang prototipe" dipindah ke `sim_data.js`, yang hanya masuk build simulasi/review. Build tablet memakai `sim_data_prod.js` (kosong). *Perbaikan 1.*
- `app/build.py`: bundle per jenis build, dan build **gagal** bila `ta-app.html` memuat 1111/2222/5555/7777/9999 atau akun ber-PIN. *Perbaikan 1.*
- `app/src/ui.js`: contoh PIN di layar ganti PIN diubah dari "111111" ke "000000", supaya pencarian "1111" bersih. *Perbaikan 1.* Ditambah baris kecil "Versi …" di kaki layar login. *Perbaikan 3.*
- `backend/sql/05_staging_seed.sql`: PIN awal acak via `ta.gen_pin()`, tampil sekali, dan wajib membuat PIN pribadi saat login pertama. PIN lama ditolak. Ditambah peringatan "tidak pernah dijalankan di produksi". *Perbaikan 1.*
- `backend/tests/test_pins.sql` (baru) dan mode uji `reset_db -Test`/`--test` (dipakai `run_tests.ps1`). **Di luar teks Dokumen 1, alasannya:** tanpa ini uji otomatis C1/E2E/browser tidak bisa login setelah PIN staging menjadi acak. Mode uji hanya untuk laptop, tidak pernah di staging/produksi.
- `PANDUAN-COBA.md`, `CARA-MENJALANKAN.md`, `backend/DEPLOY.md`, `bukti-uji/README.md`: PIN uji dihapus dan diganti "PIN dari Eksekutor", ditambah peringatan seed dan mode uji. *Perbaikan 1.*
- `app/src/config.js`: `APP_VERSION` = prototipe-0.6 (6 Des 2026). *Perbaikan 3.*
- `app/tests/uji_ringan_perbaikan5.py` (baru) dan `bukti-uji/*` dijalankan ulang untuk 0.6. *Perbaikan 5.*
- `CATATAN-PERUBAHAN.md` (baru). *Perbaikan 4.*

**Yang sengaja tidak diubah:**
- CONSENT-v1.0, daftar field B1 v0.8, nilai dropdown (keputusan Owner #3: nilai sementara untuk Review Kedua).
- Skema dan API database (`01`–`04`), alur app, tampilan selain baris versi di layar login. Tidak ada fitur baru.

**Hasil uji ringan (perbaikan 5): LULUS**
- Jalur A, build review yang akan dipasang: **11/11** (`bukti-uji/uji_ringan_jalur_A.txt`).
- Build tablet ke Postgres dengan PIN staging acak: **11/11**, PIN lama `1111` ditolak (401) (`bukti-uji/uji_ringan_build_tablet.txt`).
- Tangkapan layar: `perbaikan5-1-layar-consent.png`, `perbaikan5-2-status-signed.png` (dari uji otomatis di laptop, build review yang sama dengan yang di-upload).
- **Di alamat Vercel: LULUS.** Langkah 1–10 diulang manual di Chrome **laptop** pada alamat Vercel di atas (Bayu, 6 Des 2026).
- **Jalur B di laptop: LULUS.** Build tablet (`ta-app.html`) → N8N lokal → Postgres, akun staging ber-PIN acak; diuji manual di Chrome laptop (Bayu, 6 Des 2026): PIN lama `1111` ditolak, PIN awal → wajib PIN pribadi (TA dan Owner), sesi Flow 3: FC ditolak saat 23/24 lalu diterima di 24/24, consent 3 pernyataan + retensi, OK aktif setelah 3 centang, Signed; konsol Owner menampilkan `CONSENT-v1.0` + waktu, audit log FC → SIGNED, semua permintaan `→ N8N 200`. Belum di VPS/HTTPS (TC-X2).
- **Di Chrome tablet: LULUS.** Alamat Vercel di atas dibuka di Chrome tablet dan langkah 1–10 diulang manual (dilaporkan Bayu, 6 Des 2026). Syarat perbaikan 2 ("alamat bisa dibuka di Chrome tablet") terpenuhi.

**Uji regresi 0.6 (semua dari database kosong):** SQL C1 146/146 · E2E 31/31 · PWA 7/7 · browser 10/10, 16/16, 15/15, 27/27, 27/27.
