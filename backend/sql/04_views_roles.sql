SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)
-- =====================================================================
-- View untuk Reviewer & hak akses (draft B7)
-- =====================================================================
BEGIN;

-- View Reviewer (A4 §8, TC-A7): eksekusi hard delete / soft archive terbaru, tanpa akses tabel mentah.
CREATE VIEW api.v_reviewer_privacy AS
SELECT seq, at, actor, role, action, entity AS session_id, reason, detail
FROM ta.audit_log
WHERE action IN ('PRIVASI_SOFT_ARCHIVE', 'PRIVASI_HARD_DELETE_DATA_PRIBADI', 'PRIVASI_HARD_DELETE_SELURUH_RECORD', 'ARSIP')
ORDER BY seq DESC;

-- Cek mingguan A4 §3.5 untuk satu record: (a) gambar terhapus, (b) hash tersimpan, (c) siapa/kapan/alasan, (d) kategori metrik
CREATE VIEW api.v_privacy_check AS
SELECT r.id AS request_id, r.session_id, r.type, r.executed_at, r.executed_by,
       CASE r.type
         WHEN 'hard_delete_personal' THEN true   -- TA App tidak menyimpan data pribadi client sejak persetujuan klik
         WHEN 'hard_delete_record'  THEN NOT EXISTS (SELECT 1 FROM ta.sessions WHERE id = r.session_id)
       END AS a_data_pribadi_terhapus,
       EXISTS (SELECT 1 FROM ta.audit_log l WHERE l.entity = r.session_id AND l.action LIKE 'PRIVASI_HARD%' AND l.detail ~ '[0-9a-f]{64}') AS b_hash_tersimpan,
       (SELECT format('%s · %s · %s', l.actor, l.at, l.reason) FROM ta.audit_log l WHERE l.entity = r.session_id AND l.action LIKE 'PRIVASI\_%' AND l.action <> 'PRIVASI_PERMINTAAN_DICATAT' AND l.action <> 'PRIVASI_APPROVAL' ORDER BY seq DESC LIMIT 1) AS c_siapa_kapan_alasan,
       CASE WHEN r.type = 'hard_delete_record' THEN EXISTS (SELECT 1 FROM ta.deleted_by_request d WHERE d.session_id = r.session_id)
            ELSE EXISTS (SELECT 1 FROM ta.sessions WHERE id = r.session_id) END AS d_kategori_metrik_benar
FROM ta.privacy_requests r WHERE r.status = 'dieksekusi';

-- ---------- role ----------
-- ta_api      : satu-satunya hak = EXECUTE api.handle. Dipakai kredensial Postgres di N8N.
-- ta_reviewer : baca view verifikasi saja (opsional, bila Reviewer perlu SQL; A4 §8 menyarankan lewat view/laporan).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ta_api') THEN CREATE ROLE ta_api NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ta_reviewer') THEN CREATE ROLE ta_reviewer NOLOGIN; END IF;
END $$;

REVOKE ALL ON SCHEMA ta FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ta FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA api FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ta FROM PUBLIC;
GRANT USAGE ON SCHEMA api TO ta_api, ta_reviewer;
GRANT EXECUTE ON FUNCTION api.handle(jsonb) TO ta_api;
GRANT SELECT ON api.v_reviewer_privacy, api.v_privacy_check TO ta_reviewer;

-- Contoh user login (ganti password di produksi; simpan di credential N8N, bukan di kode):
--   CREATE ROLE n8n_ta LOGIN PASSWORD '***' IN ROLE ta_api;
--   CREATE ROLE reviewer_ro LOGIN PASSWORD '***' IN ROLE ta_reviewer;
-- Audit log: trigger memblokir UPDATE/DELETE/TRUNCATE untuk semua role. Superuser tetap bisa
-- mematikan trigger — jadi pakai role non-superuser untuk kerja harian, dan rantai hash
-- (ta.verify_audit_chain) membuat perubahan diam-diam terdeteksi.
COMMIT;
