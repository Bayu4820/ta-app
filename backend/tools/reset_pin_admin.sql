-- Reset PIN akun Owner / Eksekutor / Reviewer yang lupa PIN (akun TA cukup lewat konsol → Kelola akun → Reset PIN).
-- Hanya dijalankan oleh Eksekutor di server database. PIN baru tampil SEKALI; simpan di password manager.
-- Pemakaian (PowerShell, dari folder backend, variabel PG* sudah diisi):
--   psql -d pbc_staging -X -q -v id=owner -f tools\reset_pin_admin.sql
-- Akibat: PIN lama tidak berlaku, kunci dibuka, sesi login aktif diakhiri, wajib membuat PIN pribadi saat login.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ta.reset_id', lower(:'id'), true) \gset
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM ta.users WHERE id = current_setting('ta.reset_id') AND role <> 'TA') THEN
    RAISE EXCEPTION 'Akun "%" tidak ada atau akun TA (akun TA direset dari konsol → Kelola akun).', current_setting('ta.reset_id');
  END IF;
END $$;
CREATE TEMP TABLE _pin ON COMMIT DROP AS SELECT ta.gen_pin() AS pin;
UPDATE ta.users SET pin_hash = crypt((SELECT pin FROM _pin), gen_salt('bf')), must_change_pin = true,
       failed_pins = 0, locked_until = NULL WHERE id = lower(:'id');
UPDATE ta.auth_tokens SET active = false, end_reason = 'PIN direset oleh Eksekutor. Login dengan PIN baru.'
 WHERE user_id = lower(:'id') AND active;
SELECT ta.audit('eksekutor-sql', 'EKSEKUTOR', 'PIN_DIRESET', lower(:'id'), NULL, NULL, NULL,
                'reset lewat SQL (PIN lupa) · kunci dibuka · sesi diakhiri · wajib ganti PIN') AS "audit";
\echo '=== PIN BARU - tampil SEKALI. Simpan di password manager, jangan ditulis di chat/dokumen. ==='
SELECT lower(:'id') AS "ID", pin AS "PIN baru" FROM _pin;
COMMIT;
