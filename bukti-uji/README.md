# Bukti uji — prototipe-0.6 (6 Des 2026)

Folder ini menyimpan hasil jalan semua uji otomatis. Isinya adalah bukti untuk kolom **"Bukti uji otomatis"**
di lembar *Hasil Uji Mandiri C1 — TA App prototipe-0.5*.

Lingkungan: laptop uji (Linux), Postgres 16, server uji `backend/tools/dev_gateway.mjs` langsung ke Postgres, Chromium (Playwright).
Belum di VPS staging, belum di tablet sungguhan. Database uji dibangun ulang dari nol sebelum setiap uji.

## Dari kolom D ke file

| Di kolom D | File bukti | Isi |
|---|---|---|
| **SQL n** | [`c1_sql.txt`](c1_sql.txt) | 146 cek, satu baris per cek, dengan label TC-nya. Cari `TC-F3`, dst. Angka n = jumlah baris berlabel TC itu |
| **E2E n** | [`e2e.txt`](e2e.txt) | 31 cek ujung-ke-ujung: tablet → server uji → Postgres, termasuk WiFi putus, N8N gagal, retry |
| **Browser n** | [`browser_c1_tambahan.txt`](browser_c1_tambahan.txt) | TC-F7, F8, F9, S3, P3 |
| | [`browser_persetujuan_simulasi.txt`](browser_persetujuan_simulasi.txt), [`browser_persetujuan_postgres.txt`](browser_persetujuan_postgres.txt) | TC-G1 (di browser), TC-G6 (cetak), login tanpa akun demo, akun reviewer |
| | [`browser_kelola_akun_simulasi.txt`](browser_kelola_akun_simulasi.txt), [`browser_kelola_akun_postgres.txt`](browser_kelola_akun_postgres.txt) | Kelola akun (di luar C1) dan TC-P6 (Reviewer tanpa tombol ubah) |
| | [`browser_reset_pin_draft_aman.txt`](browser_reset_pin_draft_aman.txt) | TC-X5: draft lokal yang belum sync tidak hilang |
| **Cek audit log** | [`p9_audit_eksekutor.txt`](p9_audit_eksekutor.txt) | TC-P9: semua aksi Eksekutor tercatat di audit log |
| Uji ringan Dokumen 1 perbaikan 5 | [`uji_ringan_jalur_A.txt`](uji_ringan_jalur_A.txt), [`uji_ringan_build_tablet.txt`](uji_ringan_build_tablet.txt) | 10 langkah satu sesi Flow 3 sampai OK, di build review (jalur A) dan build tablet dengan PIN staging acak |
| (pemasangan app) | [`pwa.txt`](pwa.txt) | 7 cek PWA: manifest, ikon, service worker, tidak bisa dibuka tanpa internet (A2 §2.2) |

## Menjalankan ulang

Langkah lengkap ada di [`CARA-MENJALANKAN.md`](../CARA-MENJALANKAN.md). Ringkasnya:

```
cd backend
./tools/reset_db.sh pbc_staging --test && psql -d pbc_staging -f tests/c1_tests.sql   # SQL (Windows: tools\run_tests.ps1)
./tools/reset_db.sh pbc_staging --test                                           # mode uji: PIN uji tetap
TA_APP_KEY=kunci-uji PGDATABASE=pbc_staging node tools/dev_gateway.mjs ../app/dist 8790 &
node tests/e2e_api.mjs http://127.0.0.1:8790 kunci-uji                              # E2E
cd ../app && python3 build.py && python3 tests/c1_tambahan_browser.py               # browser (simulasi)
```

Uji browser dan E2E butuh Node.js 18+ dan Playwright (`npm i playwright` / `pip install playwright`, lalu `playwright install chromium`).
