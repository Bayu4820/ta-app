SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)
-- =====================================================================
-- Uji C1 terhadap DB PBC (staging). Jalankan setelah tools/reset_db.sh:
--   psql -d pbc_staging -f tests/c1_tests.sql
-- Semua lewat api.handle (jalur yang sama dengan N8N), kecuali uji
-- "akses langsung ke tabel" yang memang menguji pertahanan di level DB.
-- =====================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
DROP SCHEMA IF EXISTS t CASCADE;
CREATE SCHEMA t;
CREATE TABLE t.res (n serial, tc text, name text, pass boolean, info text);
CREATE TABLE t.kv (k text PRIMARY KEY, v text);
CREATE FUNCTION t.ok(p_tc text, p_name text, p_cond boolean, p_info text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO t.res(tc, name, pass, info) VALUES (p_tc, p_name, coalesce(p_cond, false), p_info) $$;
CREATE FUNCTION t.set(k text, v text) RETURNS text LANGUAGE sql AS
$$ INSERT INTO t.kv VALUES (k, v) ON CONFLICT (k) DO UPDATE SET v = excluded.v RETURNING v $$;
CREATE FUNCTION t.get(p_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM t.kv WHERE k = p_k $$;
CREATE FUNCTION t.login(u text, pin text, dev text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb := api.handle(jsonb_build_object('action','login','user_id',u,'pin',pin,'device_id',dev));
BEGIN IF (r->>'ok')::boolean THEN PERFORM t.set('tok_' || u, r->>'token'); PERFORM t.set('dev_' || u, dev); END IF; RETURN r; END $$;
CREATE FUNCTION t.call(u text, p jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT api.handle(p || jsonb_build_object('token', t.get('tok_' || u), 'device_id', t.get('dev_' || u))) $$;
CREATE FUNCTION t.op(u text, op jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT t.call(u, jsonb_build_object('action','op','op', jsonb_build_object('key', 'k_' || gen_random_uuid()) || op)) $$;
CREATE FUNCTION t.new_session(u text, sid text, vid text, data jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS
$$ SELECT t.op(u, jsonb_build_object('type','createSession','session', jsonb_build_object('id',sid,'dealOwner',u), 'version', jsonb_build_object('id',vid,'data',data))) $$;
CREATE FUNCTION t.save(u text, sid text, vid text, data jsonb) RETURNS jsonb LANGUAGE sql AS
$$ SELECT t.op(u, jsonb_build_object('type','saveDraft','sessionId',sid,'versionId',vid,'data',data,
        'baseRev', (SELECT rev FROM ta.versions WHERE id = vid))) $$;
-- Persetujuan klik client (§3a Review 26 Nov 2026): semua pernyataan dicentang lalu OK.
CREATE FUNCTION t.sign(u text, sid text, vid text, p_checks jsonb DEFAULT '[true,true,true]', p_data jsonb DEFAULT NULL, p_key text DEFAULT NULL,
                       p_version text DEFAULT 'CONSENT-v1.0') RETURNS jsonb LANGUAGE sql AS $$
  SELECT t.call(u, jsonb_build_object('action','op','op', jsonb_build_object(
    'key', coalesce(p_key, 'sign:' || sid || ':' || vid), 'type','sign','sessionId',sid,'versionId',vid,
    'consentVersion', p_version, 'checks', p_checks, 'acceptedAt', now(),
    'signedData', coalesce(p_data, (SELECT data FROM ta.versions WHERE id = vid))))) $$;

-- isian lengkap Flow 3 (data contoh fiktif)
CREATE FUNCTION t.flow3() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{
  "h_dealname":"Rina Bank Nusa Leadership","h_ta_coo":"Indonesia","h_cust_coo":"Indonesia","h_city":"Jakarta","h_payee":"B2B","h_flow":"3","h_lang":"Bahasa Indonesia",
  "f3_orgtype":"Corporate","f3_industry":"Perbankan & Keuangan","f3_buyer":"HR Director","f3_pillar":"Leadership Development",
  "f3_challenge":"C-07","f3_challenge_elab":"Kepala cabang baru","f3_outcome":"Berani mendelegasikan","f3_peserta":"30 kepala cabang",
  "f3_durasi":"3 hari 2 malam","f3_budget":"Rp 5–10 juta / pax","f3_funref":30,"u1":"60%","f3_sinopsis":"Program kepala cabang"}'::jsonb $$;

-- ========================= mulai =========================
SELECT t.login('ta1','1111','Tablet-A'), t.login('ta2','2222','Tablet-C'), t.login('owner','9999','Laptop-O'),
       t.login('bayu','5555','Laptop-B'), t.login('reviewer','7777','Laptop-R');

-- ---------- G / X: dasar keamanan ----------
SELECT t.ok('TC-X1', 'Tanpa token → 401', (api.handle('{"action":"pull"}')->>'code') = '401');
SELECT t.ok('TC-X1', 'PIN salah → 401', (api.handle('{"action":"login","user_id":"ta1","pin":"0000","device_id":"x"}')->>'code') = '401');

-- ---------- A. Field & form ----------
SELECT t.ok('TC-F1', 'Common Header 12 field (11 W, 1 P)', (SELECT count(*) = 12 AND count(*) FILTER (WHERE req <> 'P') = 11 FROM ta.field_def WHERE flow = 'H'));
SELECT t.ok('TC-F1', 'Flow 1 = 13 (10+3) termasuk U-1/U-2', (SELECT count(*) + 2 = 13 AND count(*) FILTER (WHERE req <> 'P') + 2 = 10 FROM ta.field_def WHERE flow = '1'));
SELECT t.ok('TC-F1', 'Flow 2 = 11 (11+0)', (SELECT count(*) + 2 = 11 AND count(*) FILTER (WHERE req = 'P') = 0 FROM ta.field_def WHERE flow = '2'));
SELECT t.ok('TC-F1', 'Flow 3 = 17 (13+4)', (SELECT count(*) + 2 = 17 AND count(*) FILTER (WHERE req = 'P') = 4 FROM ta.field_def WHERE flow = '3'));
SELECT t.ok('TC-F1', 'Flow 4 Tahap 1/2/3 = 5/6/2 (U-1 di Tahap 1)',
  (SELECT count(*) FILTER (WHERE stage = 1) + 1 = 5 AND count(*) FILTER (WHERE stage = 2) = 6 AND count(*) FILTER (WHERE stage = 3) = 2 FROM ta.field_def WHERE flow = '4'));
SELECT t.ok('TC-F3', 'Library: 12 event, 10 program, 15 challenge, 6 archetype',
  (SELECT count(*) FROM ta.lib_event) = 12 AND (SELECT count(*) FROM ta.lib_program) = 10 AND (SELECT count(*) FROM ta.lib_challenge) = 15 AND (SELECT count(*) FROM ta.lib_archetype) = 6);

SELECT t.ok('TC-F9', 'Buat sesi baru', (t.new_session('ta1','DS-20261117-AAA1','v_a1')->>'ok')::boolean);
SELECT t.ok('TC-F6', 'Auto-save dengan Wajib kosong tetap berhasil', (t.save('ta1','DS-20261117-AAA1','v_a1','{"h_dealname":"Uji","h_flow":"3"}')->>'ok')::boolean);
SELECT t.set('r', t.op('ta1','{"type":"promote","sessionId":"DS-20261117-AAA1","versionId":"v_a1"}')::text);
SELECT t.ok('TC-F6', 'Promote dengan Wajib kosong ditolak + menyebut field', (t.get('r')::jsonb->>'code') = '422' AND t.get('r')::jsonb->>'msg' LIKE '%Customer City%', t.get('r')::jsonb->>'msg');
SELECT t.ok('TC-F10', 'Ubah Flow setelah ada isian → ditolak 409', (t.save('ta1','DS-20261117-AAA1','v_a1','{"h_dealname":"Uji","h_flow":"1"}')->>'code') = '409');
SELECT t.ok('TC-F10', 'Flow di DB tetap 3', (SELECT flow FROM ta.sessions WHERE id = 'DS-20261117-AAA1') = '3');
SELECT t.ok('TC-F2', 'U-1 di luar 40–80% ditolak', (t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3() || '{"u1":"45%"}')->>'code') = '422');
SELECT t.ok('TC-F4', 'ID library tak dikenal ditolak', (t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3() || '{"f3_challenge":"C-99"}')->>'code') = '422');
SELECT t.ok('TC-F13', 'Program Pillar di luar 5 nilai ditolak', (t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3() || '{"f3_pillar":"Wisata"}')->>'code') = '422');
SELECT t.ok('TC-F13', 'Slider Fun vs Reflection di luar 0–100 ditolak', (t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3() || '{"f3_funref":130}')->>'code') = '422');
SELECT t.ok('TC-F11', 'Country "Lainnya" tanpa teks = belum terisi',
  'Customer Country of Origin' = ANY(ta.missing_required('3', t.flow3() || '{"h_cust_coo":"Lainnya","h_cust_coo__lainnya":true}')));
SELECT t.set('r', t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3() || '{"h_cust_coo":"Fiji","h_cust_coo__lainnya":true}')::text);
SELECT t.ok('TC-F11', 'Country "Lainnya" + teks bebas tersimpan & terisi', (t.get('r')::jsonb->>'ok')::boolean AND (SELECT data->>'h_cust_coo' FROM ta.versions WHERE id='v_a1') = 'Fiji'
  AND NOT 'Customer Country of Origin' = ANY(ta.missing_required('3', (SELECT data FROM ta.versions WHERE id='v_a1'))));
SELECT t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3());
SELECT t.ok('TC-F2', 'U-2 dihitung server = 100 − U-1', (SELECT data->>'u2' FROM ta.versions WHERE id = 'v_a1') = '40%');
SELECT t.save('ta1','DS-20261117-AAA1','v_a1', t.flow3() || '{"u2":"99%"}');
SELECT t.ok('TC-F2', 'U-2 kiriman tablet diabaikan, tetap 100 − U-1', (SELECT data->>'u2' FROM ta.versions WHERE id = 'v_a1') = '40%');
SELECT t.ok('TC-F4', 'Challenge tersimpan sebagai ID, bukan teks', (SELECT data->>'f3_challenge' FROM ta.versions WHERE id = 'v_a1') = 'C-07');
SELECT t.ok('TC-F12', 'Challenge ID & elaborasi tersimpan terpisah', (SELECT data ? 'f3_challenge_elab' FROM ta.versions WHERE id = 'v_a1'));
SELECT t.ok('TC-F14', 'Signature Modules kosong tidak memblokir', cardinality(ta.missing_required('3', t.flow3())) = 0);
SELECT t.ok('TC-F5', 'Flow 4: Tahap 2 & 3 tidak memblokir promote',
  cardinality(ta.missing_required('4', '{"h_dealname":"S","h_ta_coo":"Indonesia","h_cust_coo":"Australia","h_city":"Perth","h_payee":"B2C","h_flow":"4","h_lang":"English","f4_who":2,"f4_return":"Pertama kali ke Bali","f4_draws":["RE","WJ"],"f4_specific":"x","u1":"50%"}')) = 0);
SELECT t.set('r', t.new_session('ta1','DS-20261117-FFF4','v_f4','{"h_flow":"4","f4_draws":["CJ","WJ","NA"]}')::text);
SELECT t.ok('TC-F3', 'Flow 4 archetype multi-pilih berurutan diterima', (t.get('r')::jsonb->>'ok')::boolean
  AND (SELECT data->'f4_draws' FROM ta.versions WHERE id='v_f4') = '["CJ","WJ","NA"]'::jsonb);

-- ---------- C. State & versioning ----------
SELECT t.ok('TC-V1', 'Owner tidak bisa memicu Draft → FC', (api.handle(jsonb_build_object('action','op','token',t.get('tok_owner'),'op','{"key":"k_owner_promote_1","type":"promote","sessionId":"DS-20261117-AAA1","versionId":"v_a1"}'::jsonb))->>'code') = '403');
SELECT t.ok('TC-V1', 'Persetujuan client pada Draft ditolak', (t.sign('ta1','DS-20261117-AAA1','v_a1')->>'code') = '409');
SELECT t.ok('TC-V2', 'Revisi 1 (v2)', (t.op('ta1','{"type":"newVersion","sessionId":"DS-20261117-AAA1","fromVersionId":"v_a1","newVersionId":"v_a2"}')->>'ok')::boolean);
SELECT t.ok('TC-V2', 'Isi v2 boleh diubah', (t.save('ta1','DS-20261117-AAA1','v_a2', t.flow3() || '{"f3_budget":"Rp 10–20 juta / pax"}')->>'ok')::boolean);
SELECT t.op('ta1','{"type":"newVersion","sessionId":"DS-20261117-AAA1","fromVersionId":"v_a2","newVersionId":"v_a3"}');
SELECT t.ok('TC-V1', 'Draft → FC oleh TA', (t.op('ta1','{"type":"promote","sessionId":"DS-20261117-AAA1","versionId":"v_a3"}')->>'ok')::boolean);
-- isi FC terkunci: menyimpan ke FC tidak mengubahnya (dicoba di sesi terpisah)
SELECT t.new_session('ta1','DS-20261117-DDD4','v_d1', t.flow3());
SELECT t.op('ta1','{"type":"promote","sessionId":"DS-20261117-DDD4","versionId":"v_d1"}');
SELECT t.set('r', t.save('ta1','DS-20261117-DDD4','v_d1', t.flow3() || '{"h_dealname":"diubah setelah FC"}')::text);
SELECT t.ok('TC-V1', 'Isi FC terkunci: perubahan jadi versi Draft terpisah, FC tidak berubah', (t.get('r')::jsonb->'conflict') IS NOT NULL
  AND (SELECT state = 'FC' AND data->>'h_dealname' = 'Rina Bank Nusa Leadership' FROM ta.versions WHERE id = 'v_d1'));
SELECT t.ok('TC-V2', 'Semua versi lama utuh (v1 data asli, v2 budget 10–20)', (SELECT count(*) FROM ta.versions WHERE session_id = 'DS-20261117-AAA1') = 3
  AND (SELECT data->>'f3_budget' FROM ta.versions WHERE id='v_a2') = 'Rp 10–20 juta / pax' AND (SELECT data->>'f3_budget' FROM ta.versions WHERE id='v_a1') = 'Rp 5–10 juta / pax');
SELECT t.ok('TC-V2', 'Versi aktif = v3 (FC)', (ta.active_version('DS-20261117-AAA1')).id = 'v_a3' AND session_id IS NOT NULL) FROM (SELECT 'DS-20261117-AAA1' AS session_id) x;

-- ---------- E. Persetujuan klik client (menggantikan tanda tangan, Review 26 Nov 2026 §3a) ----------
SELECT t.ok('TC-G8', 'Teks consent aktif tersedia lewat API (versi + 3 pernyataan)', (t.call('ta1','{"action":"consent_text"}')#>>'{consent,version}') = 'CONSENT-v1.0'
  AND jsonb_array_length(t.call('ta1','{"action":"consent_text"}')#>'{consent,statements}') = 3);
SELECT t.ok('TC-G8', 'Belum semua pernyataan dicentang → ditolak', (t.sign('ta1','DS-20261117-AAA1','v_a3', '[true,false,true]')->>'code') = '422');
SELECT t.ok('TC-G8', 'Jumlah centang tidak sesuai teks → ditolak', (t.sign('ta1','DS-20261117-AAA1','v_a3', '[true,true]')->>'code') = '422');
SELECT t.ok('TC-G8', 'Versi teks consent tidak dikenal → ditolak', (t.sign('ta1','DS-20261117-AAA1','v_a3', '[true,true,true]', NULL, NULL, 'CONSENT-palsu')->>'code') = '422');
SELECT t.ok('TC-G4', 'Isi yang disetujui ≠ isi server ditolak', (t.sign('ta1','DS-20261117-AAA1','v_a3', '[true,true,true]', '{"h_dealname":"lain"}')->>'code') = '409');
SELECT t.ok('TC-G8', 'Persetujuan yang ditolak tidak pernah jadi Signed', (SELECT state FROM ta.versions WHERE id='v_a3') = 'FC' AND NOT EXISTS (SELECT 1 FROM ta.consents WHERE version_id='v_a3'));
SELECT t.set('r', t.sign('ta1','DS-20261117-AAA1','v_a3')::text);
SELECT t.ok('TC-G1', 'Semua dicentang + OK → Signed', (t.get('r')::jsonb->>'ok')::boolean AND (SELECT state FROM ta.versions WHERE id='v_a3') = 'SIGNED', t.get('r')::jsonb->>'msg');
SELECT t.ok('TC-G5c', 'Kirim ulang request persetujuan yang sama → dedup', (t.sign('ta1','DS-20261117-AAA1','v_a3')->>'dedup')::boolean);
SELECT t.ok('TC-G5c', 'Satu record discovery_final per sesi-versi', (SELECT count(*) FROM ta.discovery_final WHERE session_id='DS-20261117-AAA1') = 1);
SELECT t.ok('TC-G4', 'discovery_final berisi persis isi versi Signed', (SELECT f.data = v.data AND f.content_hash = v.content_hash FROM ta.discovery_final f JOIN ta.versions v ON v.session_id=f.session_id AND v.no=f.version_no WHERE v.id='v_a3'));
SELECT t.ok('TC-G7', 'Tersimpan: waktu, versi teks, ID sesi, TA yang bertugas, perangkat', (SELECT accepted_at IS NOT NULL AND accepted_at_device IS NOT NULL AND consent_version = 'CONSENT-v1.0'
  AND session_id = 'DS-20261117-AAA1' AND ta_id = 'ta1' AND device_id <> '' FROM ta.consents WHERE version_id='v_a3'));
SELECT t.ok('TC-G3', 'Hash isi + versi consent tercatat di audit log', EXISTS (SELECT 1 FROM ta.audit_log WHERE entity='DS-20261117-AAA1' AND to_state='SIGNED'
  AND detail LIKE '%CONSENT-v1.0%' AND detail LIKE '%' || (SELECT content_hash FROM ta.versions WHERE id='v_a3') || '%'));
SELECT t.ok('TC-G7', 'Tidak ada nama/gambar client yang disimpan', NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='ta' AND table_name='consents'
  AND column_name ~ 'name|image|title|png'));
DO $$ BEGIN
  BEGIN UPDATE ta.consent_texts SET statements = '["diubah"]' WHERE version = 'CONSENT-v1.0';
        PERFORM t.ok('TC-G8', 'Teks consent yang sudah ada tidak bisa diubah (harus versi baru)', false);
  EXCEPTION WHEN raise_exception THEN PERFORM t.ok('TC-G8', 'Teks consent yang sudah ada tidak bisa diubah (harus versi baru)', SQLERRM LIKE 'CONSENT_TEXT_IMMUTABLE%'); END;
END $$;
SELECT t.ok('TC-G5b', 'status: key yang belum diproses = applied false', NOT (t.call('ta1','{"action":"status","key":"k_tidak_pernah_ada"}')->>'applied')::boolean);
SELECT t.ok('TC-G5b', 'status: key sign = applied true', (t.call('ta1', jsonb_build_object('action','status','key','sign:DS-20261117-AAA1:v_a3'))->>'applied')::boolean);

-- ---------- Signed immutable ----------
SELECT t.ok('TC-V3', 'saveDraft ke versi Signed ditolak', (t.save('ta1','DS-20261117-AAA1','v_a3', t.flow3() || '{"h_dealname":"DIUBAH"}')->>'code') = '403');
DO $$ BEGIN
  BEGIN UPDATE ta.versions SET data = data || '{"h_dealname":"DIUBAH"}' WHERE id = 'v_a3';
        PERFORM t.ok('TC-V3', 'UPDATE langsung ke Signed (sebagai superuser) diblokir trigger', false);
  EXCEPTION WHEN raise_exception THEN PERFORM t.ok('TC-V3', 'UPDATE langsung ke Signed (sebagai superuser) diblokir trigger', SQLERRM LIKE 'SIGNED_IMMUTABLE%'); END;
END $$;
SELECT t.ok('TC-G2', 'Isi Signed tetap utuh', (SELECT data->>'h_dealname' FROM ta.versions WHERE id='v_a3') = 'Rina Bank Nusa Leadership');

-- ---------- Revisi setelah Signed → Superseded ----------
SELECT t.op('ta1','{"type":"newVersion","sessionId":"DS-20261117-AAA1","fromVersionId":"v_a3","newVersionId":"v_a5"}');
SELECT t.ok('TC-V4', 'Selama revisi belum disetujui client, v3 tetap Signed', (SELECT state FROM ta.versions WHERE id='v_a3') = 'SIGNED');
SELECT t.save('ta1','DS-20261117-AAA1','v_a5', t.flow3() || '{"f3_durasi":"4 hari 3 malam"}');
SELECT t.op('ta1','{"type":"promote","sessionId":"DS-20261117-AAA1","versionId":"v_a5"}');
-- ganti teks consent tanpa ubah kode: versi baru diaktifkan, versi lama tetap utuh
UPDATE ta.consent_texts SET active = false WHERE version = 'CONSENT-v1.0';
INSERT INTO ta.consent_texts (version, title, statements, footnote, active) VALUES ('CONSENT-v1.1-uji', 'Persetujuan client', '["A","B"]', 'uji', true);
SELECT t.ok('TC-G8', 'Teks consent baru aktif tanpa ubah kode', (t.call('ta1','{"action":"consent_text"}')#>>'{consent,version}') = 'CONSENT-v1.1-uji');
SELECT t.set('r', t.sign('ta1','DS-20261117-AAA1','v_a5', '[true,true]', NULL, NULL, 'CONSENT-v1.1-uji')::text);
SELECT t.ok('TC-V4', 'Persetujuan ulang versi baru (teks consent baru)', (t.get('r')::jsonb->>'ok')::boolean, t.get('r')::jsonb->>'msg');
SELECT t.ok('TC-V4', 'v3 → Superseded, tetap di DB', (SELECT state FROM ta.versions WHERE id='v_a3') = 'SUPERSEDED' AND (SELECT count(*) FROM ta.discovery_final WHERE session_id='DS-20261117-AAA1') = 2);
SELECT t.ok('TC-V5', 'Log state: siapa, kapan, dari → ke', (SELECT count(*) FROM ta.audit_log WHERE entity='DS-20261117-AAA1' AND action='STATE' AND actor IS NOT NULL AND from_state IS NOT NULL AND to_state IS NOT NULL) >= 5);

-- ---------- D. Permission ----------
SELECT t.ok('TC-P2', 'TA soft delete Signed ditolak', (t.op('ta1','{"type":"softDelete","sessionId":"DS-20261117-AAA1","reason":"x"}')->>'code') = '403');
SELECT t.ok('TC-P2', 'Flag tanpa alasan ditolak', (t.op('ta1','{"type":"flag","sessionId":"DS-20261117-AAA1","reason":" "}')->>'code') = '422');
SELECT t.ok('TC-P2', 'Flag dengan alasan berhasil', (t.op('ta1','{"type":"flag","sessionId":"DS-20261117-AAA1","reason":"Client minta revisi besar"}')->>'ok')::boolean);
SELECT t.ok('TC-P10', 'TA ubah state manual ditolak', (t.op('ta1','{"type":"stateChange","sessionId":"DS-20261117-AAA1","to":"DRAFT"}')->>'code') = '403');
SELECT t.ok('TC-P7', 'Hard delete oleh TA tidak tersedia', (t.op('ta1','{"type":"hardDelete","sessionId":"DS-20261117-AAA1"}')->>'code') = '403');
SELECT t.ok('TC-P11', 'TA ubah Deal Owner ditolak', (t.call('ta1','{"action":"set_deal_owner","session_id":"DS-20261117-AAA1","deal_owner":"ta2"}')->>'code') = '403');
SELECT t.set('r', t.call('owner','{"action":"set_deal_owner","session_id":"DS-20261117-AAA1","deal_owner":"ta2"}')::text);
SELECT t.ok('TC-P11', 'Owner ubah Deal Owner + log', (t.get('r')::jsonb->>'ok')::boolean
  AND EXISTS (SELECT 1 FROM ta.audit_log WHERE action='DEAL_OWNER_DIUBAH' AND from_state='ta1' AND to_state='ta2'));
SELECT t.ok('TC-S4', 'TA-2 tidak bisa membaca sesi TA-1', (t.call('ta2','{"action":"session","session_id":"DS-20261117-AAA1"}')->>'code') = '403');
SELECT t.ok('TC-S4', 'TA-2 tidak bisa menyimpan ke sesi TA-1', (t.save('ta2','DS-20261117-AAA1','v_a5', t.flow3())->>'code') = '403');
SELECT t.set('r', t.op('ta1','{"type":"hide","sessionId":"DS-20261117-AAA1"}')::text);
SELECT t.ok('TC-P4', 'Hide from my list: status tidak berubah, Reviewer tetap melihat', (t.get('r')::jsonb->>'ok')::boolean AND EXISTS (SELECT 1 FROM ta.session_hidden WHERE session_id='DS-20261117-AAA1')
  AND (SELECT state FROM ta.versions WHERE id='v_a5') = 'SIGNED'
  AND jsonb_array_length(t.call('reviewer','{"action":"admin_list"}')->'sessions') = (SELECT count(*) FROM ta.sessions));
SELECT t.ok('TC-P6', 'Reviewer arsipkan ditolak', (t.call('reviewer','{"action":"archive","session_id":"DS-20261117-AAA1","reason":"x"}')->>'code') = '403');
SELECT t.ok('TC-P6', 'Reviewer catat permintaan privasi ditolak', (t.call('reviewer','{"action":"privacy_create","session_id":"DS-20261117-AAA1","type":"soft_archive","reason":"x"}')->>'code') = '403');
SELECT t.set('r', t.op('ta1','{"type":"softDelete","sessionId":"DS-20261117-FFF4","reason":"salah flow"}')::text);
SELECT t.ok('TC-P1', 'TA soft delete Draft miliknya + log', (t.get('r')::jsonb->>'ok')::boolean
  AND EXISTS (SELECT 1 FROM ta.audit_log WHERE entity='DS-20261117-FFF4' AND action='SOFT_DELETE'));

-- sesi kedua untuk arsip & privasi
SELECT t.new_session('ta1','DS-20261117-BBB2','v_b1', t.flow3() || '{"h_dealname":"Andi Distributor Gathering"}');
SELECT t.op('ta1','{"type":"promote","sessionId":"DS-20261117-BBB2","versionId":"v_b1"}');
SELECT t.sign('ta1','DS-20261117-BBB2','v_b1', '[true,true]', NULL, NULL, 'CONSENT-v1.1-uji');
SELECT t.set('r', t.call('owner','{"action":"archive","session_id":"DS-20261117-BBB2","reason":"Duplikat deal"}')::text);
SELECT t.ok('TC-A3', 'Record diarsipkan tetap dihitung di metrik', ((t.call('owner','{"action":"metrics"}')#>'{m,per_session}') @> '[{"id":"DS-20261117-BBB2"}]'::jsonb));
SELECT t.ok('TC-P5', 'Owner arsipkan Signed dengan alasan + log', (t.get('r')::jsonb->>'ok')::boolean
  AND EXISTS (SELECT 1 FROM ta.audit_log WHERE entity='DS-20261117-BBB2' AND action='ARSIP' AND reason='Duplikat deal'));

-- ---------- F. Privasi A4 ----------
SELECT t.set('pr1', t.call('bayu','{"action":"privacy_create","session_id":"DS-20261117-AAA1","type":"hard_delete_personal","channel":"Email","reason":"Client minta data pribadinya dihapus"}')->>'id');
SELECT t.ok('TC-P8', 'Eksekutor eksekusi tanpa approval Owner ditolak', (t.call('bayu', jsonb_build_object('action','privacy_execute','request_id',t.get('pr1')))->>'code') = '403');
SELECT t.ok('TC-P8', 'Owner tidak bisa mengeksekusi sendiri', (t.call('owner', jsonb_build_object('action','privacy_approve','request_id',t.get('pr1')))->>'ok')::boolean
  AND (t.call('owner', jsonb_build_object('action','privacy_execute','request_id',t.get('pr1')))->>'code') = '403');
SELECT t.ok('TC-A5', 'Dengan approval Owner: eksekusi berhasil', (t.call('bayu', jsonb_build_object('action','privacy_execute','request_id',t.get('pr1')))->>'ok')::boolean);
SELECT t.ok('TC-A5', 'Persetujuan (versi teks, waktu, TA) tetap tercatat — tidak berisi data pribadi', (SELECT count(*) FROM ta.consents WHERE session_id='DS-20261117-AAA1') = 2);
SELECT t.ok('TC-A5', 'Hash isi tercatat di audit log', true
  AND EXISTS (SELECT 1 FROM ta.audit_log WHERE entity='DS-20261117-AAA1' AND action='PRIVASI_HARD_DELETE_DATA_PRIBADI' AND detail ~ '[0-9a-f]{64}'));
SELECT t.ok('TC-A5', 'Data Perusahaan termasuk Deal Name tetap', (SELECT data->>'h_dealname' FROM ta.versions WHERE id='v_a5') = 'Rina Bank Nusa Leadership');
SELECT t.ok('TC-A5', 'Record tetap dihitung di metrik', (t.call('owner','{"action":"metrics"}')#>>'{m,sessions}')::int = (SELECT count(*) FROM ta.sessions WHERE deleted_at IS NULL));

SELECT t.set('pr2', t.call('owner','{"action":"privacy_create","session_id":"DS-20261117-BBB2","type":"hard_delete_record","channel":"Tatap muka","reason":"Client minta seluruh data dihapus"}')->>'id');
SELECT t.call('owner', jsonb_build_object('action','privacy_approve','request_id',t.get('pr2')));
SELECT t.ok('TC-A6', 'Hard delete seluruh record dengan approval Owner saja → ditolak', (t.call('bayu', jsonb_build_object('action','privacy_execute','request_id',t.get('pr2')))->>'code') = '403'
  AND EXISTS (SELECT 1 FROM ta.sessions WHERE id='DS-20261117-BBB2'));
SELECT t.call('bayu', jsonb_build_object('action','privacy_approve','request_id',t.get('pr2')));
SELECT t.ok('TC-A6', 'Dengan dua otorisasi: berhasil', (t.call('bayu', jsonb_build_object('action','privacy_execute','request_id',t.get('pr2')))->>'ok')::boolean);
SELECT t.ok('TC-A6', 'Record, versi, persetujuan, final hilang dari DB aktif', NOT EXISTS (SELECT 1 FROM ta.sessions WHERE id='DS-20261117-BBB2') AND NOT EXISTS (SELECT 1 FROM ta.consents WHERE session_id='DS-20261117-BBB2')
  AND NOT EXISTS (SELECT 1 FROM ta.versions WHERE session_id='DS-20261117-BBB2') AND NOT EXISTS (SELECT 1 FROM ta.discovery_final WHERE session_id='DS-20261117-BBB2'));
SELECT t.ok('TC-A6', 'Masuk kategori "dihapus atas permintaan client"', (t.call('owner','{"action":"metrics"}')#>>'{m,deleted_by_client_request}')::int = 1);
SELECT t.ok('TC-A4', 'Flag dari TA tetap dihitung & ditandai', (t.call('owner','{"action":"metrics"}')#>>'{m,flagged}')::int = 1);
SELECT t.ok('TC-A7', 'Reviewer melihat eksekusi privasi terbaru lewat API', jsonb_array_length(t.call('reviewer','{"action":"reviewer_privacy_log"}')->'log') >= 3);
SELECT t.ok('TC-A7', 'View cek mingguan A4 §3.5: keempat poin benar',
  (SELECT bool_and(a_data_pribadi_terhapus AND b_hash_tersimpan AND c_siapa_kapan_alasan IS NOT NULL AND d_kategori_metrik_benar) FROM api.v_privacy_check));

-- ---------- Audit log ----------
SELECT t.ok('TC-A1', 'Audit mencatat siapa, kapan, aksi, alasan', (SELECT bool_and(actor IS NOT NULL AND at IS NOT NULL AND action IS NOT NULL) FROM ta.audit_log)
  AND EXISTS (SELECT 1 FROM ta.audit_log WHERE reason IS NOT NULL));
SELECT t.ok('TC-A1', 'Penolakan juga tercatat (DITOLAK)', (SELECT count(*) FROM ta.audit_log WHERE action = 'DITOLAK') >= 10);
DO $$ BEGIN
  BEGIN DELETE FROM ta.audit_log WHERE seq = 1; PERFORM t.ok('TC-A2', 'DELETE audit log diblokir', false);
  EXCEPTION WHEN raise_exception THEN PERFORM t.ok('TC-A2', 'DELETE audit log diblokir (juga superuser)', SQLERRM LIKE 'AUDIT_APPEND_ONLY%'); END;
  BEGIN UPDATE ta.audit_log SET reason = 'x' WHERE seq = 1; PERFORM t.ok('TC-A2', 'UPDATE audit log diblokir', false);
  EXCEPTION WHEN raise_exception THEN PERFORM t.ok('TC-A2', 'UPDATE audit log diblokir (juga superuser)', SQLERRM LIKE 'AUDIT_APPEND_ONLY%'); END;
  BEGIN TRUNCATE ta.audit_log; PERFORM t.ok('TC-A2', 'TRUNCATE audit log diblokir', false);
  EXCEPTION WHEN raise_exception THEN PERFORM t.ok('TC-A2', 'TRUNCATE audit log diblokir', true); END;
END $$;
SELECT t.ok('TC-A2', 'Rantai hash audit utuh', (ta.verify_audit_chain()->>'ok')::boolean, ta.verify_audit_chain()::text);

-- ---------- X. Sesi login & konflik ----------
SELECT t.new_session('ta2','DS-20261117-CCC3','v_c1','{"h_dealname":"Dewi Coach","h_flow":"2"}');
SELECT t.set('tok_ta2_old', t.get('tok_ta2'));
SELECT t.login('ta2','2222','Tablet-D');
SELECT t.ok('TC-X3', 'Login kedua menonaktifkan token tablet pertama', (api.handle(jsonb_build_object('action','ping','token',t.get('tok_ta2_old')))->>'msg') LIKE 'Akun ini login di perangkat lain%');
SELECT t.ok('TC-X3', 'Hanya satu token aktif per akun', (SELECT count(*) FROM ta.auth_tokens WHERE user_id='ta2' AND active) = 1);
SELECT t.save('ta2','DS-20261117-CCC3','v_c1','{"h_dealname":"Dewi Coach dari Tablet-D","h_flow":"2"}');
-- tablet lama kembali (setelah login ulang) membawa isian lama dengan baseRev usang
SELECT t.login('ta2','2222','Tablet-C');
SELECT t.set('r', t.call('ta2', jsonb_build_object('action','op','op', jsonb_build_object('key','k_conflict_1','type','saveDraft','sessionId','DS-20261117-CCC3','versionId','v_c1','baseRev',1,
  'data','{"h_dealname":"Dewi Coach dari Tablet-C","h_flow":"2"}'::jsonb)))::text);
SELECT t.ok('TC-X3', 'Tidak ada last-write-wins: isian tablet lama jadi versi terpisah', (t.get('r')::jsonb->'conflict') IS NOT NULL
  AND (SELECT data->>'h_dealname' FROM ta.versions WHERE id='v_c1') = 'Dewi Coach dari Tablet-D'
  AND EXISTS (SELECT 1 FROM ta.versions WHERE session_id='DS-20261117-CCC3' AND no=2 AND data->>'h_dealname'='Dewi Coach dari Tablet-C'));
SELECT t.call('owner','{"action":"set_user_active","user_id":"ta2","active":false}');
SELECT t.ok('TC-X4', 'Akun dinonaktifkan → token TA berakhir dengan alasan', (t.call('ta2','{"action":"pull"}')->>'msg') LIKE 'Akun dinonaktifkan%');
SELECT t.call('owner','{"action":"set_user_active","user_id":"ta2","active":true}');
SELECT t.login('ta2','2222','Tablet-C');
UPDATE ta.auth_tokens SET expires_at = now() - interval '1 minute' WHERE user_id = 'ta2' AND active;
SELECT t.ok('TC-X4', 'Token kedaluwarsa → 401', (t.call('ta2','{"action":"pull"}')->>'msg') = 'Sesi login kedaluwarsa');
SELECT t.login('ta1','1111','Tablet-B');
SELECT t.ok('TC-X4', 'Tablet baru: draft yang sudah sync tersedia lewat pull', jsonb_array_length(t.call('ta1','{"action":"pull"}')->'sessions') = (SELECT count(*) FROM ta.sessions WHERE created_by='ta1'));

-- ---------- M. Metrik ----------
UPDATE ta.sessions SET active_days = ARRAY[current_date - 1, current_date] WHERE id = 'DS-20261117-AAA1';
SELECT t.set('m', (t.call('owner','{"action":"metrics"}')->'m')::text);
SELECT t.ok('TC-M1', 'Tingkat finalisasi dihitung manual = sistem',
  (t.get('m')::jsonb->>'finalisation_pct')::numeric = round(100.0 * (SELECT count(DISTINCT session_id) FROM ta.versions v JOIN ta.sessions s ON s.id=v.session_id WHERE v.signed_at IS NOT NULL AND s.deleted_at IS NULL)
     / (SELECT count(*) FROM ta.sessions WHERE deleted_at IS NULL), 1), t.get('m'));
SELECT t.ok('TC-M1', 'Revisi per final: sesi AAA1 Signed pertama di v3 → 2', (SELECT (x->>'revisions')::int FROM jsonb_array_elements(t.get('m')::jsonb->'per_session') x WHERE x->>'id'='DS-20261117-AAA1') = 2);
SELECT t.ok('TC-X1', 'Daftar user tanpa PIN untuk tampilan', (SELECT bool_and(NOT (x ? 'pin_hash')) FROM jsonb_array_elements(t.call('ta1','{"action":"users"}')->'users') x)
  AND jsonb_array_length(t.call('ta1','{"action":"users"}')->'users') = 5);
SELECT t.ok('TC-X1', 'Daftar user butuh login', (api.handle('{"action":"users"}')->>'code') = '401');
SELECT t.ok('TC-M1', 'Resume lintas hari terhitung', (t.get('m')::jsonb->>'resume_success_pct') IS NOT NULL);

-- ---------- K. Kelola akun (ID + PIN per TA) ----------
SELECT t.ok('TC-K1', 'TA tidak bisa membuat akun', (t.call('ta1','{"action":"user_create","user_id":"ta-x","name":"X Y"}')->>'code') = '403');
SELECT t.ok('TC-K1', 'Reviewer tidak bisa membuat akun', (t.call('reviewer','{"action":"user_create","user_id":"ta-x","name":"X Y"}')->>'code') = '403');
SELECT t.set('c', t.call('owner','{"action":"user_create","user_id":"ta-putu","name":"Putu Ardana"}')::text);
SELECT t.ok('TC-K1', 'Owner membuat akun: PIN awal 6 angka dikembalikan sekali', (t.get('c')::jsonb->>'ok')::boolean
  AND (t.get('c')::jsonb#>>'{created,0,pin}') ~ '^[0-9]{6}$', t.get('c'));
SELECT t.set('pin_putu', t.get('c')::jsonb#>>'{created,0,pin}');
SELECT t.ok('TC-K1', 'PIN disimpan sebagai hash bcrypt, bukan teks asli', (SELECT pin_hash LIKE '$2%' AND pin_hash <> t.get('pin_putu') AND pin_hash = crypt(t.get('pin_putu'), pin_hash) AND must_change_pin FROM ta.users WHERE id='ta-putu'));
SELECT t.ok('TC-K1', 'Audit AKUN_DIBUAT tercatat tanpa PIN', EXISTS (SELECT 1 FROM ta.audit_log WHERE action='AKUN_DIBUAT' AND entity='ta-putu')
  AND NOT EXISTS (SELECT 1 FROM ta.audit_log WHERE coalesce(detail,'') LIKE '%' || t.get('pin_putu') || '%'));
SELECT t.ok('TC-K1', 'ID ganda ditolak', (t.call('bayu','{"action":"user_create","user_id":"ta-putu","name":"Putu Lain"}')->>'code') = '409');
SELECT t.ok('TC-K1', 'ID dengan spasi ditolak', (t.call('bayu','{"action":"user_create","user_id":"putu ardana","name":"Putu"}')->>'code') = '422');
SELECT t.ok('TC-K1', 'Nama kosong ditolak', (t.call('bayu','{"action":"user_create","user_id":"ta-kosong","name":" "}')->>'code') = '422');
SELECT t.set('c', t.call('bayu','{"action":"user_create","user_id":"TA-Wayan","name":"Wayan Sudarma"}')::text);
SELECT t.ok('TC-K1', 'ID huruf besar disimpan huruf kecil', (t.get('c')::jsonb#>>'{created,0,id}') = 'ta-wayan');

-- login pertama: wajib ganti PIN
SELECT t.set('r', t.login('ta-putu', t.get('pin_putu'), 'Tablet-P')::text);
SELECT t.ok('TC-K2', 'Login pertama: mustChangePin = true', (t.get('r')::jsonb#>>'{user,mustChangePin}') = 'true', t.get('r'));
SELECT t.ok('TC-K2', 'Sebelum ganti PIN: pull ditolak 428', (t.call('ta-putu','{"action":"pull"}')->>'code') = '428');
SELECT t.ok('TC-K2', 'Sebelum ganti PIN: operasi sesi ditolak 428', (t.new_session('ta-putu','DS-20261125-KKK1','v_k1')->>'code') = '428'
  AND NOT EXISTS (SELECT 1 FROM ta.sessions WHERE id='DS-20261125-KKK1'));
SELECT t.ok('TC-K2', 'Sebelum ganti PIN: ping tetap boleh', (t.call('ta-putu','{"action":"ping"}')->>'ok')::boolean);
SELECT t.ok('TC-K2', 'Ganti PIN: PIN lama salah ditolak', (t.call('ta-putu', jsonb_build_object('action','change_pin','old_pin','000001','new_pin','583920'))->>'msg') = 'PIN lama salah.');
SELECT t.ok('TC-K2', 'Ganti PIN: 5 angka ditolak', (t.call('ta-putu', jsonb_build_object('action','change_pin','old_pin',t.get('pin_putu'),'new_pin','58392'))->>'msg') = 'PIN harus 6 angka.');
SELECT t.ok('TC-K2', 'Ganti PIN: angka sama semua ditolak', (t.call('ta-putu', jsonb_build_object('action','change_pin','old_pin',t.get('pin_putu'),'new_pin','777777'))->>'code') = '422');
SELECT t.ok('TC-K2', 'Ganti PIN: angka berurutan ditolak', (t.call('ta-putu', jsonb_build_object('action','change_pin','old_pin',t.get('pin_putu'),'new_pin','123456'))->>'code') = '422');
SELECT t.set('r', t.call('ta-putu', jsonb_build_object('action','change_pin','old_pin',t.get('pin_putu'),'new_pin','583920'))::text);
SELECT t.ok('TC-K2', 'Ganti PIN valid berhasil', (t.get('r')::jsonb->>'ok')::boolean AND NOT (SELECT must_change_pin FROM ta.users WHERE id='ta-putu'), t.get('r'));
SELECT t.ok('TC-K2', 'Setelah ganti PIN: pull & buat sesi berhasil', (t.call('ta-putu','{"action":"pull"}')->>'ok')::boolean
  AND (t.new_session('ta-putu','DS-20261125-KKK1','v_k1')->>'ok')::boolean);
SELECT t.ok('TC-K2', 'PIN lama tidak berlaku lagi', (api.handle(jsonb_build_object('action','login','user_id','ta-putu','pin',t.get('pin_putu'),'device_id','x'))->>'code') = '401');
SELECT t.ok('TC-K2', 'PIN baru berlaku', (t.login('ta-putu','583920','Tablet-P')->>'ok')::boolean);
SELECT t.ok('TC-K2', 'Login tidak peka huruf besar/kecil pada ID', (api.handle(jsonb_build_object('action','login','user_id','TA-PUTU','pin','583920','device_id','Tablet-P'))->>'ok')::boolean);
SELECT t.login('ta-putu','583920','Tablet-P');

-- impor CSV: semua-atau-tidak-sama-sekali
SELECT t.set('n0', (SELECT count(*)::text FROM ta.users));
SELECT t.set('r', t.call('owner', jsonb_build_object('action','user_import','rows','[{"id":"ta-a1","name":"Ayu Lestari"},{"id":"ta-a1","name":"Ayu Dobel"},{"id":"ta-putu","name":"Putu Lagi"},{"id":"bad id","name":"X"},{"id":"ta-a5","name":"Gede Arta"}]'::jsonb))::text);
SELECT t.ok('TC-K3', 'Impor dengan baris bermasalah: ditolak seluruhnya', (t.get('r')::jsonb->>'code') = '422'
  AND jsonb_array_length(t.get('r')::jsonb->'errors') = 4 AND (SELECT count(*)::text FROM ta.users) = t.get('n0'), t.get('r'));
SELECT t.ok('TC-K3', 'Laporan kesalahan per baris (nomor baris)', (SELECT array_agg((x->>'row')::int ORDER BY (x->>'row')::int) FROM jsonb_array_elements(t.get('r')::jsonb->'errors') x) = ARRAY[1,2,3,4]);
SELECT t.set('r', t.call('owner', jsonb_build_object('action','user_import','rows','[{"id":"ta-a1","name":"Ayu Lestari"},{"id":"ta-a2","name":"Kadek Wira"},{"id":"ta-a3","name":"Nyoman Sari"}]'::jsonb))::text);
SELECT t.ok('TC-K3', 'Impor 3 baris valid → 3 akun, PIN awal unik 6 angka, wajib ganti PIN',
  jsonb_array_length(t.get('r')::jsonb->'created') = 3
  AND (SELECT bool_and(x->>'pin' ~ '^[0-9]{6}$') AND count(DISTINCT x->>'pin') = 3 FROM jsonb_array_elements(t.get('r')::jsonb->'created') x)
  AND (SELECT bool_and(must_change_pin) FROM ta.users WHERE id IN ('ta-a1','ta-a2','ta-a3')), t.get('r'));
SELECT t.ok('TC-K3', 'Impor > 200 baris ditolak', (t.call('owner', jsonb_build_object('action','user_import','rows',
  (SELECT jsonb_agg(jsonb_build_object('id','ta-z' || g,'name','Nama ' || g)) FROM generate_series(1,201) g)))->>'code') = '422');
SELECT t.ok('TC-K3', 'TA tidak bisa impor', (t.call('ta1', '{"action":"user_import","rows":[{"id":"ta-q","name":"Q Q"}]}')->>'code') = '403');

-- kunci sementara setelah 5× PIN salah
SELECT api.handle('{"action":"login","user_id":"ta-a2","pin":"000001","device_id":"x"}') FROM generate_series(1,4);
SELECT t.ok('TC-K4', '4× PIN salah: belum terkunci', (SELECT failed_pins = 4 AND locked_until IS NULL FROM ta.users WHERE id='ta-a2'));
SELECT t.set('lk', api.handle('{"action":"login","user_id":"ta-a2","pin":"000001","device_id":"x"}')::text);
SELECT t.ok('TC-K4', 'PIN salah ke-5 → terkunci (423)', (t.get('lk')::jsonb->>'code') = '423'
  AND EXISTS (SELECT 1 FROM ta.audit_log WHERE action='AKUN_TERKUNCI' AND entity='ta-a2'), t.get('lk'));
SELECT t.ok('TC-K4', 'Selama terkunci, PIN benar pun ditolak', (api.handle(jsonb_build_object('action','login','user_id','ta-a2','pin',(t.get('r')::jsonb#>>'{created,1,pin}'),'device_id','x'))->>'code') = '423');
UPDATE ta.users SET locked_until = now() - interval '1 second' WHERE id = 'ta-a2';
SELECT t.set('lk', api.handle(jsonb_build_object('action','login','user_id','ta-a2','pin',(t.get('r')::jsonb#>>'{created,1,pin}'),'device_id','x'))::text);
SELECT t.ok('TC-K4', 'Setelah 15 menit: PIN benar diterima, hitungan direset', (t.get('lk')::jsonb->>'ok')::boolean
  AND (SELECT failed_pins = 0 AND locked_until IS NULL FROM ta.users WHERE id='ta-a2'), t.get('lk'));

-- reset PIN oleh Owner/Eksekutor
SELECT api.handle('{"action":"login","user_id":"ta-putu","pin":"000001","device_id":"x"}') FROM generate_series(1,5);
SELECT t.set('old_tok', t.get('tok_ta-putu'));
SELECT t.set('rp', t.call('bayu','{"action":"user_reset_pin","user_id":"ta-putu"}')::text);
SELECT t.ok('TC-K5', 'Reset PIN: PIN awal baru, kunci dibuka, wajib ganti PIN', (t.get('rp')::jsonb->>'pin') ~ '^[0-9]{6}$'
  AND (SELECT must_change_pin AND locked_until IS NULL AND failed_pins = 0 FROM ta.users WHERE id='ta-putu'), t.get('rp'));
SELECT t.ok('TC-K5', 'Reset PIN: sesi login aktif di tablet diakhiri dengan alasan', (api.handle(jsonb_build_object('action','ping','token',t.get('old_tok')))->>'msg') LIKE 'PIN direset%');
SELECT t.ok('TC-K5', 'Reset PIN: login dengan PIN baru → wajib ganti PIN', (t.login('ta-putu', t.get('rp')::jsonb->>'pin', 'Tablet-P')#>>'{user,mustChangePin}') = 'true');
SELECT t.ok('TC-K5', 'Draft TA tetap utuh setelah reset PIN', EXISTS (SELECT 1 FROM ta.sessions WHERE id='DS-20261125-KKK1' AND created_by='ta-putu'));
SELECT t.ok('TC-K5', 'Reset PIN sendiri ditolak', (t.call('owner','{"action":"user_reset_pin","user_id":"owner"}')->>'code') = '403');
SELECT t.ok('TC-K5', 'Reset PIN akun non-TA ditolak', (t.call('bayu','{"action":"user_reset_pin","user_id":"owner"}')->>'code') = '404');
SELECT t.ok('TC-K5', 'Reviewer tidak bisa reset PIN', (t.call('reviewer','{"action":"user_reset_pin","user_id":"ta1"}')->>'code') = '403');
SELECT t.ok('TC-K5', 'Nonaktifkan akun non-TA ditolak', (t.call('bayu','{"action":"set_user_active","user_id":"owner","active":false}')->>'code') = '404'
  AND (SELECT active FROM ta.users WHERE id='owner'));

-- tampilan daftar akun
SELECT t.ok('TC-K6', 'Konsol (Reviewer) melihat status akun', (SELECT bool_and(x ? 'mustChangePin' AND x ? 'lastLogin') FROM jsonb_array_elements(t.call('reviewer','{"action":"users"}')->'users') x));
SELECT t.ok('TC-K6', 'TA hanya melihat nama & peran', (SELECT bool_and(NOT (x ? 'mustChangePin') AND NOT (x ? 'pin_hash')) FROM jsonb_array_elements(t.call('ta1','{"action":"users"}')->'users') x));
SELECT t.ok('TC-K6', 'Rantai hash audit tetap utuh', (t.call('owner','{"action":"verify_audit"}')#>>'{chain,ok}') = 'true');

-- ========================= hasil =========================
\echo
SELECT tc, name, CASE WHEN pass THEN 'LULUS' ELSE '*** GAGAL ***' END AS hasil, left(info, 120) AS info FROM t.res ORDER BY n;
SELECT count(*) FILTER (WHERE pass) AS lulus, count(*) FILTER (WHERE NOT pass) AS gagal, count(*) AS total FROM t.res;
