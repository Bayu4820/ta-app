# TA App — source code (prototipe-0.6, 6 Des 2026)

Isi zip ini adalah source code lengkap. Tidak ada `node_modules`, `.env`, password, atau kunci akses sungguhan.
Satu-satunya kunci yang tertulis adalah `kunci-uji`, kunci uji untuk laptop. Di VPS wajib diganti kunci acak panjang.

## Struktur

| Folder | Isi |
|---|---|
| `app/src/` | Aplikasi tablet (JavaScript tanpa framework): tampilan, aturan, antrean sync, server simulasi |
| `app/build.py` | Menggabungkan `src/` menjadi file HTML siap pakai (hanya butuh Python 3) |
| `backend/sql/` | Database PBC (Postgres): tabel, data referensi B1A/B1B/B1C, API `api.handle`, peran, akun uji staging |
| `backend/n8n/` | Workflow N8N (webhook → Postgres) untuk diimpor |
| `backend/tools/` | Reset database, server uji laptop (`dev_gateway.mjs`), backup |
| `backend/tests/` | Uji C1 (SQL), uji ujung-ke-ujung, uji PWA |
| `PANDUAN-COBA.md` | Langkah lengkap: laptop Windows (bagian A) dan VPS staging (bagian B) |

## 1. Build aplikasi (semua mode)

```
cd app
python3 build.py
```

Hasilnya:
- `dist/index.html`: prototipe dengan server simulasi di browser. Cukup dibuka di Chrome, tanpa server.
- `dist-vercel/`: versi review untuk Vercel Drop (simulasi, data fiktif, tidak diindeks Google).
- `dist/ta-app.html` + `sw.js` + `manifest.webmanifest` + `icons/`: versi staging/produksi yang terhubung ke N8N dan Postgres.

## 2. Menjalankan dengan database sungguhan (laptop)

Butuh PostgreSQL 16+ dan Node.js 18+. Langkah Windows yang lengkap ada di `PANDUAN-COBA.md` bagian A.

**Linux/Mac:**

```
cd backend
./tools/reset_db.sh pbc_staging --test                # MODE UJI: akun uji dengan PIN uji tetap
psql -d pbc_staging -f tests/c1_tests.sql             # uji C1 → harus 0 gagal
./tools/reset_db.sh pbc_staging                       # bangun ulang: akun staging dengan PIN awal acak (tampil sekali)
TA_APP_KEY=kunci-uji PGDATABASE=pbc_staging node tools/dev_gateway.mjs ../app/dist 8790
```

Buka `http://127.0.0.1:8790/`, isi API key `kunci-uji`.

**Windows (PowerShell):** sesuaikan versi, port, dan password Postgres.

```
cd backend
$env:Path += ";C:\Program Files\PostgreSQL\18\bin"
$env:PGHOST="localhost"; $env:PGPORT="5432"; $env:PGUSER="postgres"; $env:PGPASSWORD="..."
powershell -ExecutionPolicy Bypass -File tools\run_tests.ps1
powershell -ExecutionPolicy Bypass -File tools\start_gateway.ps1
```

Untuk lewat N8N lokal: tambahkan `-N8nUrl http://localhost:5678/webhook/ta-app` (lihat `PANDUAN-COBA.md` A9).

## 3. VPS staging / produksi

Ikuti `backend/DEPLOY.md`: Postgres, N8N, file app, nginx + HTTPS, backup, pemasangan di tablet.
**`05_staging_seed.sql` tidak pernah dijalankan di produksi**: file itu membuat akun uji staging. Mode uji (`reset_db -Test` / `--test`) hanya untuk uji otomatis di laptop, tidak pernah di staging yang dibuka lewat HTTPS.

## Akun uji (hanya database staging/laptop)

Akun uji dibuat oleh `05_staging_seed.sql` dengan **PIN awal acak** yang tampil sekali saat database dibangun ulang. **PIN dari Eksekutor**: tidak ditulis di dokumen, chat, atau repo, dan tidak ditampilkan di layar login. Daftar ID-nya ada di `PANDUAN-COBA.md`.
