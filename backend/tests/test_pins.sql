SET client_encoding = 'UTF8';
-- HANYA UNTUK UJI OTOMATIS DI LAPTOP (reset_db mode uji: -Test / --test).
-- Memberi akun uji PIN tetap supaya uji C1, E2E, dan browser bisa login.
-- JANGAN dijalankan di staging yang dibuka lewat HTTPS, dan TIDAK PERNAH di produksi.
UPDATE ta.users u SET pin_hash = crypt(p.pin, gen_salt('bf')), must_change_pin = false
FROM (VALUES ('ta1','1111'), ('ta2','2222'), ('owner','9999'), ('bayu','5555'), ('reviewer','7777')) AS p(id, pin)
WHERE u.id = p.id;
