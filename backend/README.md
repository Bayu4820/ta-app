# TA App — Backend DB PBC (draft B2 + B5)

Draft kerja untuk **B2 Data Model & DB Schema** dan **B5 API / Integration Contract**.
Sesuai A0 §4, B2–B7 boleh longgar selama build dan ditulis ulang sebagai arsip setelah app OK.
Isinya diturunkan dari B1 v0.8 + library, A1 §3/§6, A4, dan keputusan C1 §5.

**Status:** schema dan API sudah diuji di Postgres 16 (146/146 uji C1 lulus termasuk kelola akun dan persetujuan klik, lihat `tests/c1_tests.sql`).
App tablet (build produksi) sudah diuji ujung ke ujung terhadap Postgres sungguhan lewat `tools/dev_gateway.mjs`,
yang meniru workflow N8N: 29/29 lulus (`tests/e2e_api.mjs`). Workflow N8N sendiri **belum** diuji di N8N sungguhan.
Langkah deploy ada di **DEPLOY.md**.

## Arsitektur (A1 §7)

```
Tablet ──HTTPS POST /webhook/ta-app──► N8N (Webhook → Postgres → Respond) ──► Postgres DB PBC
                                                               SELECT api.handle($1::jsonb)
```

N8N sengaja dibuat **tipis**: tiga node, tanpa logika. Semua aturan ada di fungsi Postgres `api.handle`.
Alasannya:

- **Satu transaksi per request.** Data dan catatan idempotency tertulis bersama, atau tidak sama sekali.
  Karena itu kasus "N8N bilang sukses tapi DB kosong" (TC-G5b) hanya mungkin bila N8N membalas sebelum
  DB commit, dan tablet mendeteksinya lewat aksi `status`.
- **Aturan bisa diuji dengan SQL biasa**, tanpa N8N.
- **Hak akses N8N ke DB hanya satu:** `EXECUTE api.handle` (role `ta_api`). Tidak ada akses tabel mentah.

**Konsekuensinya:** logika bisnis ditulis dalam plpgsql. Bila Bayu lebih nyaman memindahkannya ke node N8N,
uji `tests/c1_tests.sql` tetap bisa dipakai sebagai acuan perilaku.

## Isi paket

| File | Isi |
|---|---|
| `sql/01_schema.sql` | Tabel, enum, trigger Signed immutable, audit log append-only |
| `sql/02_reference_data.sql` | B1A/B1B/B1C + definisi field B1 (`ta.field_def`). **Dihasilkan otomatis**, jangan diedit |
| `sql/03_api.sql` | `api.handle` dan seluruh aturan state, permission, privasi, metrik |
| `sql/04_views_roles.sql` | View Reviewer (A4 §8) dan role `ta_api` / `ta_reviewer` |
| `sql/05_staging_seed.sql` | Akun uji fiktif. **Hanya untuk staging** |
| `n8n/ta_app_webhook.json` | Workflow N8N untuk diimpor |
| `tests/c1_tests.sql` | 100 uji yang dipetakan ke ID test case C1 |
| `tools/reset_db.sh` | Bangun ulang DB staging dari nol (Linux/Mac/VPS) |
| `tools/reset_db.ps1`, `tools/run_tests.ps1`, `tools/start_gateway.ps1` | Versi Windows PowerShell: reset DB, jalankan 100 uji, jalankan server uji |
| `tools/backup.sh` | `pg_dump` harian dengan retensi 30 hari (A4 §7, TC-A8) |
| `tools/dev_gateway.mjs` | Pengganti N8N untuk uji lokal: perilaku sama + menyajikan file app + simulasi kegagalan |
| `tests/e2e_api.mjs` | Uji ujung ke ujung (Playwright): app tablet → gateway → Postgres |
| `tests/pwa_check.mjs` | Cek PWA: installable, service worker, webhook tidak di-cache, perilaku offline |
| `DEPLOY.md` | Langkah deploy ke VPS staging + checklist uji di tablet sungguhan |
| `tools/gen_reference.mjs` | Membuat `02_reference_data.sql` dari `config.js` + `libs.json` prototipe |

## Menjalankan di staging

```sh
export PGHOST=... PGPORT=5432 PGUSER=postgres
./tools/reset_db.sh pbc_staging                 # skema + data referensi + akun uji
psql -d pbc_staging -f tests/c1_tests.sql       # harus: lulus 100, gagal 0
psql -d pbc_staging -c "CREATE ROLE n8n_ta LOGIN PASSWORD '***' IN ROLE ta_api;"
```

Lalu di N8N:

1. Impor `n8n/ta_app_webhook.json`.
2. Buat credential **Postgres** dengan user `n8n_ta`.
3. Buat credential **Header Auth** (`X-TA-App-Key`) berisi kunci acak panjang.
4. Aktifkan workflow, dan pastikan hanya bisa diakses lewat HTTPS (TC-X2).

Di produksi, jangan jalankan `05_staging_seed.sql`. Akun **TA** dibuat dari konsol (**Kelola akun**: tambah satu, atau impor CSV).
Akun Owner, Eksekutor, dan Reviewer dibuat sekali oleh Eksekutor langsung di database, dengan persetujuan Owner:

```sql
INSERT INTO ta.users (id, name, role, pin_hash, must_change_pin)
VALUES ('owner', 'Nama Owner', 'OWNER', crypt('PIN-AWAL-6-ANGKA', gen_salt('bf')), true);
```

### Aturan akun

- **ID:** 2–32 karakter, huruf kecil/angka/titik/minus/garis bawah. Login tidak peka huruf besar/kecil.
- **PIN awal** 6 angka, dibuat acak oleh server, dikembalikan **sekali** ke konsol. DB hanya menyimpan hash bcrypt.
- **Wajib ganti PIN** saat login pertama dan setelah reset. Sebelum itu semua aksi selain `change_pin`, `ping`, `users`, `logout` dijawab `428`.
  Tablet tidak membuang antrean sync karena 428; antrean terkirim setelah PIN diganti.
- **PIN baru:** 6 angka, bukan angka sama semua, bukan berurutan, berbeda dari PIN lama.
- **Kunci sementara:** 5× PIN salah berturut-turut → terkunci 15 menit (`423`). Reset PIN membuka kunci.
- **Reset PIN / nonaktifkan** hanya untuk akun TA, bukan akun sendiri. Akun tidak pernah dihapus (riwayat & audit tetap utuh).
- **Catatan N8N:** balasan `user_create`, `user_import`, `user_reset_pin` berisi PIN awal. Biarkan *Save successful production executions* **mati**.

## Teks consent (persetujuan klik client)

Sejak Review Owner 26 Nov 2026, tanda tangan diganti **persetujuan klik**. Di akhir sesi client membaca ringkasan,
mencentang semua pernyataan, lalu menekan **OK**. Yang disimpan di `ta.consents`: waktu (server dan tablet), versi teks,
ID sesi, TA yang bertugas, dan perangkat. Tidak ada nama, jabatan, atau gambar client.

Teks diambil tablet dari database (`ta.consent_texts`), jadi bisa diganti **tanpa mengubah kode**:

```sql
BEGIN;
UPDATE ta.consent_texts SET active = false WHERE active;
INSERT INTO ta.consent_texts (version, title, statements, footnote, active) VALUES (
  'CONSENT-v1.1', 'Persetujuan client',
  '["Pernyataan 1 …", "Pernyataan 2 …", "Pernyataan 3 …"]',
  'Catatan kecil di bawah pernyataan …', true);
COMMIT;
```

- Teks yang sudah ada **tidak bisa diubah**. Trigger menolaknya, jadi setiap perubahan selalu menjadi versi baru.
  Dengan begitu setiap persetujuan bisa dibuktikan dengan teks persis yang dibaca client.
- Tablet memuat teks aktif saat login dan setiap sinkron.
- Versi awal: `CONSENT-v1.0` (Consent v1.0 dari Owner, 26 Nov 2026).

## Kontrak API (B5)

Semua request berupa `POST` JSON ke satu endpoint dengan header `X-TA-App-Key`.
Bentuk balasan: `{ "ok": true, ... }` atau `{ "ok": false, "code": <int>, "msg": "<alasan>" }`.
HTTP status mengikuti `code`.

| `action` | Siapa | Payload utama | Balasan |
|---|---|---|---|
| `login` | semua | `user_id, pin, device_id` | `token, user{…, mustChangePin}` — login di perangkat lain **menonaktifkan** token lama (C1 §5 no. 6); `423` bila terkunci |
| `logout` / `ping` | semua | `token` | `ok` / `user` |
| `users` | semua (login) | `token` | daftar `id, name, role, active` (tanpa PIN); konsol juga `mustChangePin, lockedUntil, lastLogin` |
| `consent_text` | semua (login) | `token` | teks consent aktif `{version, title, statements[], footnote}` |
| `change_pin` | semua (akun sendiri) | `token, old_pin, new_pin` | `ok` |
| `user_create` | Owner/Eksekutor | `user_id, name` | `created: [{id, name, pin}]` — PIN awal, sekali |
| `user_import` | Owner/Eksekutor | `rows: [{id, name}]` (≤ 200) | `created` — atau `422` + `errors: [{row, id, msg}]`, tidak ada yang dibuat |
| `user_reset_pin` | Owner/Eksekutor | `user_id` (akun TA) | `pin` — token aktif TA diakhiri, kunci dibuka |
| `op` | TA | `token, device_id, op{key, type, ...}` | `ok, result` (snapshot sesi), opsional `conflict`, `dedup` |
| `status` | semua | `token, key` | `applied: true/false` — verifikasi setelah sukses (TC-G5b) |
| `pull` | TA | `token` | semua sesi milik TA (untuk tablet baru, TC-X4) |
| `session` | TA (miliknya), konsol | `token, session_id` | snapshot |
| `admin_list`, `audit_list`, `metrics`, `privacy_list`, `reviewer_privacy_log`, `verify_audit` | Owner/Eksekutor/Reviewer | `token` | data konsol |
| `archive`, `admin_soft_delete`, `set_deal_owner`, `set_user_active` | Owner/Eksekutor | `session_id`, `reason` / `deal_owner` / `user_id, active` | `ok` |
| `privacy_create` | Owner/Eksekutor | `session_id, type, channel, reason` | `id` (PR-001) |
| `privacy_approve` | Owner (approval) / Eksekutor (otorisasi kedua) | `request_id` | `ok` |
| `privacy_execute` | **Eksekutor saja** | `request_id` | `ok` — ditolak bila approval kurang (A4 §4.1) |

### Jenis `op` (outbox tablet)

| `type` | Field | Aturan utama |
|---|---|---|
| `createSession` | `session{id, dealOwner, createdAt}, version{id, data}` | Hanya TA. ID sesi `DS-YYYYMMDD-XXXX` |
| `saveDraft` | `sessionId, versionId, data, baseRev` | Validasi nilai dropdown dan ID library. Wajib **tidak** memblokir. Flow terkunci setelah ada isian. Bila diubah tablet lain atau versi sudah naik → **versi terpisah** (`conflict`), tidak menimpa |
| `newVersion` | `sessionId, fromVersionId, newVersionId` | Hanya dari versi aktif; versi lama utuh |
| `promote` | `sessionId, versionId` | Hanya TA pemilik; semua Wajib harus terisi (`422` + daftar field) |
| `sign` | `sessionId, versionId, consentVersion, checks[], acceptedAt, signedData` | Persetujuan klik client. Hanya FC aktif; versi teks harus ada; semua `checks` = true dan jumlahnya sama dengan pernyataan; `signedData` = isi di server. Signed lama → Superseded. Menulis `ta.consents` dan `discovery_final` sekali per sesi-versi |
| `softDelete` | `sessionId, reason` | Draft/FC saja. Revisi setelah Signed → hanya revisinya yang batal |
| `flag` | `sessionId, reason` | Hanya record Signed; alasan wajib |
| `hide` / `unhide` | `sessionId` | Status record tidak berubah |

### Retry & idempotency (TC-G5a/b/c)

- **Setiap `op` membawa `key` unik.** Kirim ulang dengan **key yang sama**. Key yang sudah diproses dibalas `dedup: true` tanpa menulis ulang.
  Untuk `sign` dipakai key deterministik `sign:<sessionId>:<versionId>`.
- **Timeout / 5xx / jaringan putus** → retry otomatis dengan backoff 1, 2, 4, 8 … maksimal 30 detik.
  Op tetap di outbox dan status sync terlihat di UI. Sesi tetap Signed lokal.
- **`200 ok`** → panggil `status` dengan key yang sama.
  Bila `applied: false`, tandai **"sync incomplete"** dan kirim ulang.
- **`401`** → kunci tablet (logout yang tidak dimulai TA). Outbox **tidak** dihapus.
- **`400/403/404/409/422`** → ditolak aturan. Buang op dari outbox, ambil ulang sesi dari server, tampilkan alasan.

## Jaminan di level database

- **Signed immutable:** trigger `versions_guard_signed` memblokir perubahan isi versi Signed/Superseded,
  **termasuk** `UPDATE` langsung oleh superuser (TC-V3).
- **Audit log append-only:** trigger memblokir `UPDATE`, `DELETE`, dan `TRUNCATE`, dan setiap entri terikat rantai hash
  (`SELECT ta.verify_audit_chain()`). Superuser masih bisa mematikan trigger. Karena itu:
  - Kerja harian pakai role non-superuser.
  - Rantai hash membuat perubahan diam-diam terdeteksi.
- **Penolakan juga dicatat:** setiap aksi yang ditolak masuk audit log sebagai `DITOLAK`, lengkap dengan alasannya.
- **Persetujuan klik client** (`ta.consents`): versi teks, waktu, ID sesi, TA, perangkat. Tanpa nama/gambar client (Review Owner 26 Nov 2026).
  Hard delete data pribadi menghapus gambar, nama, dan jabatan; hash tetap di metadata dan audit log.
- **Hard delete seluruh record:**
  - Butuh `owner_approved` **dan** `eksekutor_auth`.
  - Menyisakan metadata minimum di `ta.deleted_by_request`, kategori metrik terpisah (A4 §6).

## Query verifikasi untuk Bayu/Reviewer (PL-12)

```sql
-- TC-G4: final di DB PBC = versi yang ditandatangani
SELECT f.session_id, f.version_no, f.data = v.data AND f.content_hash = v.content_hash AS cocok
FROM ta.discovery_final f JOIN ta.versions v ON v.session_id = f.session_id AND v.no = f.version_no;
-- TC-G5c: tidak ada duplikat (harus 0 baris)
SELECT session_id, version_no, count(*) FROM ta.discovery_final GROUP BY 1, 2 HAVING count(*) > 1;
-- TC-G5b: op yang dikirim tablet benar tercatat
SELECT key, op_type, session_id, at FROM ta.processed_requests ORDER BY at DESC LIMIT 20;
-- TC-A7 / A4 §3.5: cek mingguan eksekusi privasi
SELECT * FROM api.v_privacy_check;
-- TC-A2: rantai audit utuh
SELECT ta.verify_audit_chain();
```

## Keputusan yang diambil di draft ini (perlu konfirmasi Owner/Bayu)

1. Draft juga disimpan di server, bukan hanya di tablet (Titik Tanya Owner #3).
2. Logika bisnis di Postgres; N8N hanya meneruskan (lihat Arsitektur).
3. Token login berlaku 12 jam, satu token aktif per akun.
4. U-2 dihitung ulang oleh server dari U-1. Nilai yang dikirim tablet diabaikan.
5. Nilai dropdown yang belum ditetapkan B1 (negara, bahasa, durasi, budget, industri, dll.) adalah nilai **sementara** dari prototipe.
   Mengubahnya cukup lewat `config.js`, lalu `gen_reference.mjs` (Titik Tanya Owner #4).

## Belum dikerjakan

- Hosting HTTPS dan uji di tablet sungguhan (TC-X2, TC-G1) — langkahnya di DEPLOY.md.
- Enkripsi data lokal di tablet (B7).
- PDF ringkasan yang dikirim otomatis via email/WA (TC-G6).
