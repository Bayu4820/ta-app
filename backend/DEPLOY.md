# Deploy ke VPS staging — TA App

Tujuan tahap ini: app berjalan di tablet sungguhan, lewat HTTPS, tersambung ke N8N dan DB PBC **staging**,
dengan data contoh fiktif (A1 §7, C1 §3).

Data client riil baru boleh masuk setelah:

- A4 disahkan Owner (gerbang Fase 2);
- Reviewer menyelesaikan uji C1 di staging.

## Gambaran

```
Tablet (Chrome/Safari)
   │  https://ta-staging.<domain>/                 → nginx → /var/www/ta-app/ta-app.html
   │  https://ta-staging.<domain>/webhook/ta-app   → nginx → N8N :5678 → Postgres api.handle
```

App dan webhook dibuat **satu domain**, supaya tidak perlu pengaturan CORS dan semuanya lewat satu sertifikat HTTPS.

## Langkah

### 0. Cek kondisi server dulu (5 menit)

Login SSH ke VPS, lalu catat hasil perintah ini:

```sh
lsb_release -a                       # versi Ubuntu/Debian
psql --version                       # Postgres 13 ke atas (disarankan 16)
sudo systemctl status postgresql     # harus active (running)
sudo -u postgres psql -c "\l"        # daftar database — PASTIKAN nama pbc_staging belum dipakai
n8n --version || npx n8n --version   # N8N 1.x
sudo systemctl status n8n || pm2 list    # cara N8N dijalankan (systemd atau pm2)
nginx -v                             # sudah ada nginx?
```

Hal yang perlu disiapkan:

- **DNS:** subdomain, misalnya `ta-staging.<domain>`, dengan record A ke IP publik VPS.
- **Security group Alibaba Cloud:** port 80 dan 443 terbuka.
- **Port 5678 (N8N) dan 5432 (Postgres) TIDAK perlu dibuka ke internet.**

### 1. Database (sekali)

Unggah paket dari laptop, misalnya dengan `scp ta-app-v0.2.zip user@IP-VPS:/tmp/`, lalu di VPS:

```sh
sudo mkdir -p /opt/ta-app && sudo unzip /tmp/ta-app-v0.2.zip -d /opt/ta-app
sudo chmod -R a+rX /opt/ta-app
cd /opt/ta-app/ta-app-v0.2/backend
sudo -u postgres ./tools/reset_db.sh pbc_staging                  # schema + data referensi + akun uji
sudo -u postgres psql -d pbc_staging -f tests/c1_tests.sql | tail -3   # harus: lulus 100, gagal 0
sudo -u postgres ./tools/reset_db.sh pbc_staging                  # mulai bersih lagi
sudo -u postgres psql -d pbc_staging -c "CREATE ROLE n8n_ta LOGIN PASSWORD '<acak-panjang>' IN ROLE ta_api;"
```

Catatan untuk Ubuntu:

- Perintah memakai `sudo -u postgres` karena Postgres di Ubuntu memakai login *peer* untuk user `postgres`.
- N8N terhubung lewat `127.0.0.1` dengan password. Pengaturan bawaan `pg_hba.conf` di Ubuntu sudah mengizinkan ini.

Untuk **produksi** nanti:

- Pakai nama DB lain (mis. `pbc`).
- **`05_staging_seed.sql` TIDAK PERNAH dijalankan di produksi** (akun uji staging). Di staging juga **jangan** pakai mode uji `--test`: mode itu memberi PIN uji tetap. Akun Owner/Eksekutor/Reviewer dibuat via SQL (README → Aturan akun); akun TA dari konsol → **Kelola akun** (tambah / impor CSV).

### 2. N8N

1. Workflows → Import from file → `n8n/ta_app_webhook.json`.
2. Node **Webhook TA App**: buat credential *Header Auth* dengan nama `X-TA-App-Key` dan nilai kunci acak panjang.
   Kunci ini nanti dimasukkan di tablet.
3. Node **Postgres api.handle**: buat credential Postgres dengan user `n8n_ta` dan DB `pbc_staging`.
4. Aktifkan workflow. URL produksinya: `http://127.0.0.1:5678/webhook/ta-app`.
5. Cek dari VPS. Hasil yang diharapkan: `{"ok":false,"code":401,...}` dengan HTTP 401.

   ```sh
   curl -s -X POST http://127.0.0.1:5678/webhook/ta-app \
     -H 'Content-Type: application/json' -H 'X-TA-App-Key: <kunci>' \
     -d '{"action":"ping","token":"x"}' -w ' [%{http_code}]\n'
   ```

**Yang perlu diperhatikan di N8N:**

- Workflow ini **belum diuji di N8N sungguhan**. Yang sudah diuji adalah perilaku yang sama lewat `tools/dev_gateway.mjs`.
- Bila ekspresi `responseCode` di node *Balas ke tablet* tidak diterima versi N8N Anda, isi status code secara manual.
  Minimal pastikan balasan sukses = 200, dan error DB = 500.
- **Jangan aktifkan "Continue on fail"** di node Postgres. Error DB harus menjadi HTTP 500 supaya tablet melakukan retry.

### 3. File app

```sh
sudo mkdir -p /var/www/ta-app
cd /opt/ta-app/ta-app-v0.2/app/dist
sudo cp -r ta-app.html sw.js manifest.webmanifest icons /var/www/ta-app/   # build produksi + file PWA
```

**Jangan** salin `index.html`, karena itu versi simulasi untuk demo.

File PWA (`sw.js`, `manifest.webmanifest`, `icons/`) membuat app bisa **dipasang di tablet** seperti aplikasi.
Pemasangan hanya muncul bila app dibuka lewat **HTTPS**.

**Bisa dibuka tanpa internet?** Bawaannya **tidak**, sesuai A2 §2.2. Bila Owner memutuskan app harus tetap bisa dibuka saat WiFi mati:

```sh
python3 build.py --offline-shell
```

Lalu salin ulang file-file di atas. Draft tetap tersimpan di tablet dan tersinkron otomatis saat online.
Keputusan ini perlu dicatat di A3.

`ta-app.html` sudah diset memakai endpoint relatif `/webhook/ta-app`. Bila endpoint berbeda, ubah `build.py` lalu build ulang.

### 4. nginx + HTTPS (TC-X2)

```nginx
server {
  listen 80;
  server_name ta-staging.<domain>;
  return 301 https://$host$request_uri;
}
server {
  listen 443 ssl http2;
  server_name ta-staging.<domain>;
  ssl_certificate     /etc/letsencrypt/live/ta-staging.<domain>/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/ta-staging.<domain>/privkey.pem;
  add_header Strict-Transport-Security "max-age=31536000" always;

  root /var/www/ta-app;
  location = / { try_files /ta-app.html =404; add_header Cache-Control "no-cache"; }
  location = /sw.js { add_header Cache-Control "no-cache"; add_header Service-Worker-Allowed "/"; }
  location = /manifest.webmanifest { default_type application/manifest+json; }
  location /icons/ { expires 7d; }

  location = /webhook/ta-app {
    proxy_pass http://127.0.0.1:5678/webhook/ta-app;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
    client_max_body_size 2m;        # cukup untuk satu sesi discovery
    proxy_read_timeout 30s;
  }
  location / { return 404; }        # editor N8N TIDAK dibuka ke internet lewat domain ini
}
```

Sertifikat: `certbot --nginx -d ta-staging.<domain>`.

### 5. Backup harian (A4 §7, TC-A8)

```sh
sudo mkdir -p /var/backups/ta-app && sudo chown postgres /var/backups/ta-app
sudo touch /var/log/ta-app-backup.log && sudo chown postgres /var/log/ta-app-backup.log
sudo -u postgres env DB=pbc_staging /opt/ta-app/ta-app-v0.2/backend/tools/backup.sh   # coba sekali, harus "backup OK"
sudo crontab -u postgres -e
# tambahkan baris ini:
# 15 2 * * *  DB=pbc_staging /opt/ta-app/ta-app-v0.2/backend/tools/backup.sh >> /var/log/ta-app-backup.log 2>&1
```

### 6. Menyiapkan tablet

1. Buka `https://ta-staging.<domain>/` di Chrome (Android) atau Safari (iPad).
2. **Pasang app** di layar utama:
   - **Android (Chrome):** tekan tombol **⬇ Pasang TA App di tablet ini** di layar login, atau menu **⋮** → **Install app**.
   - **iPad (Safari):** tombol **Bagikan** → **Add to Home Screen**.

   Ikon **TA App** muncul di layar utama dan app terbuka layar penuh.
   Pembaruan app otomatis diterima tanpa pasang ulang.
3. Dialog *Atur koneksi server* muncul. Isi API key → **Uji koneksi** → **Simpan**.
4. Login dengan ID + PIN TA. Di staging: PIN dari Eksekutor (PIN awal acak yang tampil sekali saat `reset_db.sh` dijalankan). Saat login pertama, buat PIN pribadi.

Setiap tablet otomatis mendapat ID perangkat unik (`TAB-xxxxxxxx`), terlihat di pojok atas dan di audit log.

## Checklist uji di tablet sungguhan (bagian C1 yang tidak bisa diuji di browser desktop)

| TC | Yang dicek |
|---|---|
| TC-G1 | Persetujuan client: centang ketiga pernyataan dengan **jari**, OK aktif hanya setelah semua dicentang; tampil benar di Cetak/Kirim dan di konsol |
| TC-F8 | Tap target nyaman, tiap field terisi < 10 detik oleh orang yang belum pernah memakai app |
| TC-S2 | Matikan WiFi tablet saat mengisi → status "Mencoba sync lagi"; nyalakan → "Tersinkron"; cek DB |
| TC-X2 | Akses `http://` dialihkan ke `https://`; tidak ada request tanpa TLS |
| TC-X3 | Login akun yang sama di tablet kedua → tablet pertama terkunci dalam ±4 detik |
| TC-X4 | Hapus data browser di tablet (simulasi tablet hilang) → login lagi → sesi yang sudah sync muncul |
| TC-G6 | Cetak / simpan PDF dari tablet; teks Email/WA terkirim |
| TC-A8 | `crontab -l`, isi `/var/backups/ta-app`, dan log backup |

TC-G5a/b/c (kegagalan N8N) paling mudah diuji lokal dengan `tools/dev_gateway.mjs` + `tests/e2e_api.mjs`,
karena gateway itu bisa mensimulasikan timeout, partial failure, dan request ganda.

## Batasan yang perlu diketahui

- **Bukan offline-first** (sesuai A2 §2.2). Draft tetap aman di tablet saat WiFi putus.
  Tapi dengan build bawaan, app **tidak bisa dibuka** kalau ditutup lalu dibuka lagi saat tidak ada internet.
  Bila Owner memutuskan sebaliknya, gunakan `python3 build.py --offline-shell`. Varian ini sudah diuji: app terbuka offline,
  isian tersimpan lokal, lalu tersinkron saat online (lihat langkah 3).
- **API key bukan kata sandi pribadi.** Ia hanya pagar supaya webhook tidak diakses sembarang orang.
  Keamanan utama tetap login per TA + HTTPS. Ganti key di N8N bila ada tablet hilang.
- **Superuser Postgres** masih bisa mematikan trigger audit log. Pakai role non-superuser untuk kerja harian;
  rantai hash (`SELECT ta.verify_audit_chain()`) akan mendeteksi perubahan.
