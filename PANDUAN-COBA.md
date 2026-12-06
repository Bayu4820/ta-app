# Panduan mencoba TA App v0.6

Bagian A: laptop Windows dengan database sungguhan.
Bagian B: VPS staging dengan HTTPS dan N8N sungguhan.

Semua data di sini adalah **data contoh fiktif**. Jangan masukkan data client riil sebelum A4 disahkan dan uji C1 di staging lulus.

---

## A. Laptop Windows — database sungguhan (±30–45 menit)

### A1. Instal (sekali saja)

1. **PostgreSQL 18 untuk Windows.** Unduh dari postgresql.org (Download → Windows → installer EDB).
   - Saat instalasi, biarkan komponen bawaan tercentang, termasuk *Command Line Tools* dan *pgAdmin 4*.
   - Isi **password untuk user `postgres`** dan catat.
   - Catat port-nya. Di laptop Owner terpasang di port `5433`.
   - Di akhir, *Stack Builder* tidak perlu dijalankan.
2. **Node.js LTS.** Unduh dari nodejs.org dan instal dengan pilihan bawaan.

### A2. Siapkan folder

3. Ekstrak `ta-app-v0.2.zip` ke `C:\ta-app`, sehingga ada folder `C:\ta-app\ta-app-v0.2`.
4. Buka **PowerShell** (Start → ketik "PowerShell"), lalu jalankan baris per baris. Ganti `PASSWORD_ANDA`:
   ```powershell
   cd C:\ta-app\ta-app-v0.2\backend
   $env:Path += ";C:\Program Files\PostgreSQL\18\bin"
   $env:PGHOST = "localhost"; $env:PGPORT = "5433"; $env:PGUSER = "postgres"; $env:PGPASSWORD = "PASSWORD_ANDA"
   psql --version
   ```
   Baris terakhir harus menampilkan `psql (PostgreSQL) 18.x`.

### A3. Buat database + jalankan uji otomatis

5. Di jendela PowerShell yang sama:
   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\run_tests.ps1
   ```
   - Di tengah output harus muncul baris `146 | 0 | 146` (146 lulus, 0 gagal).
   - Di akhir harus muncul `OK: pbc_staging siap`. Database sudah bersih dan siap dipakai.
   - Tepat sebelum baris itu muncul tabel **PIN AWAL AKUN STAGING** (5 akun, PIN acak 6 angka). Simpan di password manager. PIN ini tampil sekali dan berganti setiap kali database dibangun ulang.

### A4. Jalankan app

6. Masih di jendela yang sama:
   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\start_gateway.ps1
   ```
   - **Biarkan jendela ini terbuka** selama mencoba; setiap request dari app tercatat di sini.
   - Jika Windows Firewall bertanya, pilih **Allow** untuk jaringan *Private*.
7. Buka **Chrome** → `http://127.0.0.1:8790/`.
8. Dialog **Atur koneksi server** muncul. Isi API key `kunci-uji` → **Uji koneksi** (harus ✓) → **Simpan**.
9. Login dengan ID `ta1` dan **PIN dari Eksekutor** (PIN awal acak yang tampil sekali di akhir langkah A3; saat login pertama, buat PIN pribadi). Lalu coba alurnya:
   - Buat sesi baru dan isi Flow 3.
   - Coba **Tandai Final Candidate** saat field Wajib masih kosong → app menolak dan menunjukkan field mana yang kosong.
   - Lengkapi, tandai Final Candidate, lalu **Minta persetujuan client** → centang ketiga pernyataan → **OK** → status **Signed**.
   - Logout, lalu login `owner` (PIN dari Eksekutor): buka konsol, catat permintaan privasi, beri approval.
   - Logout, lalu login `bayu` (PIN dari Eksekutor): eksekusi permintaan itu.
   - Login `reviewer` (PIN dari Eksekutor): semua terlihat, tanpa tombol ubah.

### A5. Lihat isi database (cara paling mudah: pgAdmin)

10. Buka **pgAdmin 4** → Servers → PostgreSQL 18 (masukkan password) → Databases → **pbc_staging** → Schemas → **ta** → Tables.
11. Klik kanan tabel → **View/Edit Data → All Rows**. Tabel yang menarik:
    - `sessions`, `versions`: sesi dan semua versinya.
    - `consents`: persetujuan client (versi teks, waktu, ID sesi, TA, perangkat).
    - `discovery_final`: versi Signed untuk Head Office.
    - `audit_log`: semua aksi, termasuk yang ditolak.

    Cukup lihat-lihat saja. Jangan mengedit data dari pgAdmin. Mengubah versi Signed atau audit log memang akan ditolak database.

### A6. Coba di tablet sungguhan (opsional, tapi disarankan)

12. Tablet harus terhubung ke **WiFi yang sama** dengan laptop.
13. Jendela gateway menampilkan alamat untuk tablet, misalnya `http://192.168.1.20:8790/`. Buka alamat itu di Chrome tablet, lalu isi API key `kunci-uji`.
14. Coba centang persetujuan client dengan jari, dan coba matikan WiFi tablet di tengah pengisian.

Cara ini hanya untuk uji (belum HTTPS). Versi resmi untuk tablet ada di Bagian B.

### A7. (Opsional) Simulasikan N8N bermasalah

Buka jendela PowerShell kedua:
```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/__gateway/mode -Body '{"mode":"partial"}'
```
- Ubah satu field di app → muncul "Sync incomplete terdeteksi", lalu app mengirim ulang sendiri.
- Mode lain: `fail2` (server gagal 2× lalu pulih), `duplicate` (request terkirim ganda), dan `normal` untuk kembali.

### A8. Selesai / mulai lagi

- **Berhenti:** tekan `Ctrl+C` di jendela gateway.
- **Lain kali:** buka PowerShell, ulangi langkah 4, lalu langkah 6.
- **Hapus semua data uji:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File tools\reset_db.ps1
  ```
  Setelah itu, di Chrome klik **Logout** atau hapus data situs, karena tablet menyimpan cache lokal.

### A9. Pakai N8N sungguhan di laptop (opsional, ±20 menit)

Sampai langkah A8, peran N8N dijalankan oleh server uji (`start_gateway.ps1`).
Langkah ini memasang **N8N asli**. Server uji tetap dipakai untuk menyajikan app, tapi semua request diteruskan ke N8N.

**Catatan:** workflow N8N ini belum pernah dijalankan di N8N sungguhan. Bila ada langkah yang berbeda dari layar N8N Anda, kirimkan screenshot-nya.

1. **Instal N8N** di PowerShell baru (5–10 menit):
   ```powershell
   npm install -g n8n
   n8n start
   ```
   - Biarkan jendela ini terbuka, lalu buka `http://localhost:5678` di Chrome.
   - Buat akun owner N8N; ini akun lokal di laptop Anda.
   - Bila instalasi gagal karena versi Node, coba `npx n8n` atau pasang Node 22 LTS.
2. **Buat user database untuk N8N.** Di PowerShell yang sudah menjalankan baris persiapan langkah 4, termasuk `$env:PGPORT = "5433"`:
   ```powershell
   psql -d pbc_staging -c "CREATE ROLE n8n_ta LOGIN PASSWORD 'n8n-uji-123' IN ROLE ta_api;"
   ```
   Cukup sekali. Bila muncul `already exists`, berarti sudah ada.
3. **Impor workflow:** di N8N → **Workflows** → **Create workflow** → menu **⋯** kanan atas → **Import from File** → pilih `C:\ta-app\ta-app-v0.2\backend\n8n\ta_app_webhook.json`.
4. **Credential API key:**
   - Buka node **Webhook TA App** → *Credential for Header Auth* → **Create new**.
   - Name: `X-TA-App-Key`. Value: `kunci-uji`.
   - Save.
5. **Credential database:**
   - Buka node **Postgres api.handle** → *Credential* → **Create new**.
   - Isi: Host `localhost`, Database `pbc_staging`, User `n8n_ta`, Password `n8n-uji-123`, Port **`5433`**, SSL `disable`.
   - Klik **Test connection** (harus berhasil), lalu Save.
6. **Simpan workflow lalu aktifkan:** tombol **Active** atau **Publish** di kanan atas.
7. **Jalankan server uji dalam mode "teruskan ke N8N":**
   - Di jendela gateway lama, tekan `Ctrl+C`.
   - Jalankan:
     ```powershell
     powershell -ExecutionPolicy Bypass -File tools\start_gateway.ps1 -N8nUrl http://localhost:5678/webhook/ta-app
     ```
   - Jendela harus menampilkan `Mode: diteruskan ke N8N ...`.
8. **Uji di app:**
   - Buka `http://127.0.0.1:8790/` → login.
   - Bila perlu, buka *Pengaturan server* → **Uji koneksi** (harus ✓).
   - Setiap aksi di app sekarang tercatat di jendela gateway sebagai `→ N8N 200` (atau 401/422 untuk penolakan).
9. **Lihat eksekusi di N8N:** menu **Executions**.
   - Bawaan workflow ini hanya menyimpan eksekusi yang **error**, karena eksekusi berisi data client.
   - Untuk mencoba, Anda boleh menyalakan *Workflow settings → Save successful production executions*. **Matikan lagi** sebelum dipakai dengan data riil.

**Kalau ada masalah:**

| Gejala | Penyebab & solusi |
|---|---|
| Uji koneksi ✗ "HTTP 404" | Workflow belum **Active**, atau path webhook bukan `ta-app` |
| Uji koneksi ✗ "Ditolak gateway (403)" | Nilai credential Header Auth harus persis `kunci-uji`, dengan nama `X-TA-App-Key` |
| "N8N tidak terjangkau" | Jendela `n8n start` tertutup |
| Uji koneksi ✗ "Server 500" | Node Postgres gagal. Cek credential: port **5433**, user `n8n_ta`, SSL disable. Error `permission denied for function handle` berarti langkah 2 belum dijalankan |
| Node Postgres menolak parameter | Buka node → *Options* → **Query Parameters**, isi `={{ JSON.stringify($json.body) }}` |
| Node *Balas ke tablet* menolak ekspresi Response Code | Boleh diganti angka tetap `200`; app membaca status dari isi JSON, bukan dari kode HTTP |

### A10. Coba pasang app (PWA) di laptop

App versi produksi kini bisa **dipasang** seperti aplikasi.

1. Buka `http://127.0.0.1:8790/` di Chrome laptop. Server uji harus berjalan.
2. Di layar login, tekan **⬇ Pasang TA App di tablet ini**, atau ikon *Install* di ujung kanan kolom alamat Chrome.
3. TA App terbuka di jendela sendiri dan muncul di menu Start, dengan ikon hijau bertulisan "TA".

**Tablet lewat WiFi** (`http://192.168.x.x:8790`) belum bisa memasang app. Browser hanya mengizinkan pemasangan lewat **HTTPS**,
atau lewat `127.0.0.1` di perangkat yang sama. Di tablet, pemasangan baru bisa dicoba setelah VPS staging memakai HTTPS (Bagian B).
Untuk menghapus dari laptop: buka app → menu **⋮** → **Uninstall TA App**.

### A12. Yang baru di v0.5 (Review Owner 26 Nov 2026)

**Sekali saja setelah memasang v0.5:** database perlu dibangun ulang dengan langkah A3 (`tools\run_tests.ps1`), karena tabel tanda tangan diganti tabel persetujuan.
Harus muncul `146 | 0 | 146`.

1. **Persetujuan klik menggantikan tanda tangan.** Sesi → **Versi & Persetujuan** → **Minta persetujuan client**.
   Client membaca ringkasan, mencentang ketiga pernyataan (Consent v1.0), lalu menekan **OK**. Tombol OK baru aktif setelah semua dicentang.
   Yang tersimpan: waktu, versi teks (`CONSENT-v1.0`), ID sesi, TA yang bertugas, perangkat.
2. **Layar login tanpa daftar akun/PIN**, di semua versi termasuk review Vercel.
3. **Akun Arruum diganti** akun `reviewer` (nama "Owner (Reviewer)", hanya melihat).
4. Mengganti teks consent tanpa ubah kode: lihat `backend/README.md` → *Teks consent*.

### Akun uji staging (tidak tampil di layar login)

| Peran | ID |
|---|---|
| Travel Advisor | `ta1`, `ta2` |
| Owner | `owner` |
| Eksekutor | `bayu` |
| Owner (Reviewer) | `reviewer` |

**PIN: dari Eksekutor.** Setiap kali database dibangun ulang (`reset_db` / akhir `run_tests`), kelima akun mendapat
**PIN awal acak 6 angka** yang tampil **sekali** di layar. Eksekutor menyimpannya di password manager, lalu
memberikannya langsung ke orang yang memakai akun itu. Saat login pertama, setiap akun wajib membuat PIN pribadi.
**Jangan menulis PIN di chat, dokumen, atau repo** (Dokumen 1 Perbaikan, perbaikan 1).

Uji otomatis (C1, E2E, browser) memakai PIN uji tetap lewat **mode uji** (`reset_db -Test`), hanya di laptop.

### A11. Kelola akun TA (baru di v0.4)

**Sekali saja setelah memasang v0.4:** database perlu dibangun ulang karena tabel akun berubah.
Jalankan langkah A3 (`tools\run_tests.ps1`). Data uji lama di database ikut terhapus; akun uji `ta1`, `owner`, dll. dibuat ulang.
N8N tidak perlu diubah.

1. Login `owner` (PIN dari Eksekutor) → tab **Kelola akun**.
2. **+ Tambah TA** → isi ID (mis. `ta-putu`) dan nama → **Buat akun**.
   PIN awal 6 angka tampil **sekali**. Catat, lalu **Sudah dicatat, tutup**.
3. **Impor CSV…** → **Unduh contoh CSV** untuk melihat formatnya (kolom `ID,Nama`), atau tempel isinya.
   - Bisa dari Excel: *Save As → CSV*. Titik koma (Excel versi Indonesia) juga terbaca.
   - Baris yang salah ditandai merah. Impor hanya jalan bila **semua** baris benar.
   - Setelah dibuat, **Unduh daftar PIN (CSV)** untuk membagikan PIN awal. Hapus file itu setelah dibagikan.
4. Logout → login dengan akun baru + PIN awal → muncul **Buat PIN pribadi** → isi PIN 6 angka dua kali.
5. Coba PIN salah 5× → akun **terkunci 15 menit**. Login `owner` → Kelola akun → **Buka kunci / reset PIN** → PIN awal baru.
6. Setiap orang bisa mengganti PIN sendiri lewat tombol **Ganti PIN** di kanan atas.

Semua aksi ini tercatat di **Audit log** (tanpa PIN).

### Kalau ada masalah

| Pesan | Penyebab & solusi |
|---|---|
| `psql : The term 'psql' is not recognized` | Langkah 4 baris `$env:Path` belum dijalankan di jendela ini, atau versi Postgres bukan 18 (ganti angka 18 di path) |
| `password authentication failed for user "postgres"` | `PGPASSWORD` salah; ulangi langkah 4 |
| Login: *Akun terkunci sementara* | PIN salah 5×. Tunggu 15 menit, atau Owner/Eksekutor → Kelola akun → Buka kunci / reset PIN |
| Error `column "must_change_pin" does not exist` | Database masih versi lama: jalankan langkah A3 sekali |
| `running scripts is disabled on this system` | Jalankan skrip persis seperti contoh, dengan `powershell -ExecutionPolicy Bypass -File ...` |
| `EADDRINUSE` / port terpakai | Jalankan `tools\start_gateway.ps1 -Port 8791`, lalu buka `http://127.0.0.1:8791/` |
| Uji koneksi ✗ di app | Jendela gateway harus tetap terbuka; API key harus `kunci-uji` |
| Tablet tidak bisa membuka alamat | Laptop & tablet di WiFi yang sama; izinkan Node.js di Windows Firewall; WiFi kantor/tamu kadang memblokir antar-perangkat |

---

## B. VPS staging — HTTPS + N8N sungguhan

Butuh akses SSH (sudo) ke VPS, akses editor N8N, dan satu subdomain. Biasanya dikerjakan Bayu, dengan Owner ikut mencoba di akhir.
Rincian perintahnya ada di `backend/DEPLOY.md`. Urutannya:

1. **Cek server** (DEPLOY §0): versi Ubuntu, Postgres, N8N, nginx.
   - **Pastikan nama database `pbc_staging` belum dipakai**, karena skrip reset menghapus database dengan nama itu.
2. **Siapkan domain:**
   - Buat subdomain, misalnya `ta-staging.<domain>`, dengan record A ke IP VPS.
   - Buka port 80/443 di *security group* Alibaba Cloud.
3. **Unggah paket** dari laptop dengan PowerShell:
   ```powershell
   scp C:\ta-app\ta-app-v0.2.zip user@IP-VPS:/tmp/
   ```
4. **Database** (DEPLOY §1):
   - Ekstrak ke `/opt/ta-app`.
   - Buat database dengan `sudo -u postgres ./tools/reset_db.sh pbc_staging`.
   - Jalankan uji (harus 100 lulus), lalu reset lagi.
   - Buat role `n8n_ta` dengan password acak.
5. **N8N** (DEPLOY §2):
   - Impor `backend/n8n/ta_app_webhook.json`.
   - Buat credential Header Auth `X-TA-App-Key` dengan kunci acak panjang, dan credential Postgres (`n8n_ta`, `pbc_staging`, host `127.0.0.1`).
   - Aktifkan workflow, lalu uji dengan `curl` dari VPS (harus HTTP 401).
6. **File app** (DEPLOY §3): salin `app/dist/ta-app.html` ke `/var/www/ta-app/`.
7. **nginx + HTTPS** (DEPLOY §4):
   - Pasang konfigurasi server block, lalu jalankan `sudo nginx -t` dan `sudo systemctl reload nginx`.
   - Pasang sertifikat dengan `sudo certbot --nginx -d ta-staging.<domain>`.
8. **Backup harian** (DEPLOY §5): coba sekali secara manual, lalu pasang cron untuk user `postgres`.
9. **Tablet** (DEPLOY §6):
   - Buka `https://ta-staging.<domain>/` → **Add to Home Screen**.
   - Isi API key dari langkah 5 → login.
10. **Checklist uji di tablet** (akhir DEPLOY.md): persetujuan client dengan jari, WiFi putus, satu akun di dua tablet, tablet hilang, cetak PDF, HTTPS.
11. **Serahkan ke Owner (Reviewer)** untuk uji C1 lengkap di staging.

Bila ada langkah yang gagal, simpan pesan error-nya (teks atau screenshot) supaya mudah ditelusuri.
