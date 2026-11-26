SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)
-- Akun uji STAGING (C1 §3): data fiktif. JANGAN dijalankan di produksi.
BEGIN;
INSERT INTO ta.users(id, name, role, pin_hash) VALUES
  ('ta1',    'Made Wirawan (TA-1)', 'TA',        crypt('1111', gen_salt('bf'))),
  ('ta2',    'Komang Sari (TA-2)',  'TA',        crypt('2222', gen_salt('bf'))),
  ('owner',  'Owner',               'OWNER',     crypt('9999', gen_salt('bf'))),
  ('bayu',   'Bayu (Eksekutor)',    'EKSEKUTOR', crypt('5555', gen_salt('bf'))),
  ('reviewer', 'Owner (Reviewer)',  'REVIEWER',  crypt('7777', gen_salt('bf')));
COMMIT;
