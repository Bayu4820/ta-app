SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)
-- =====================================================================================
-- Akun uji STAGING (C1 §3): data fiktif.
-- PERINGATAN: file ini TIDAK PERNAH dijalankan di database produksi.
--
-- PIN awal dibuat ACAK oleh ta.gen_pin() setiap kali file ini dijalankan, dan ditampilkan
-- SEKALI di layar (tabel di bawah). Simpan di password manager Owner/Eksekutor. Jangan tulis
-- PIN di chat, dokumen, atau repo (Dokumen 1, perbaikan 1). Saat login pertama, setiap akun
-- wajib membuat PIN pribadi.
--
-- Uji otomatis (C1, E2E, browser) memakai PIN uji tetap lewat tests/test_pins.sql, yang hanya
-- dijalankan oleh reset_db dengan mode uji (-Test / --test) di laptop, tidak pernah di staging.
-- =====================================================================================
BEGIN;
CREATE TEMP TABLE _pin_awal ON COMMIT DROP AS
SELECT id, name, role::ta.user_role AS role, ta.gen_pin() AS pin FROM (VALUES
  ('ta1',      'Made Wirawan (TA-1)', 'TA'),
  ('ta2',      'Komang Sari (TA-2)',  'TA'),
  ('owner',    'Owner',               'OWNER'),
  ('bayu',     'Bayu (Eksekutor)',    'EKSEKUTOR'),
  ('reviewer', 'Owner (Reviewer)',    'REVIEWER')) AS a(id, name, role);
INSERT INTO ta.users (id, name, role, pin_hash, must_change_pin, created_by)
SELECT id, name, role, crypt(pin, gen_salt('bf')), true, 'staging_seed' FROM _pin_awal;
\echo
\echo '=== PIN AWAL AKUN STAGING - tampil SEKALI. Simpan di password manager, jangan di chat/dokumen/repo. ==='
SELECT id AS "ID", name AS "Nama", pin AS "PIN awal" FROM _pin_awal ORDER BY role, id;
COMMIT;
