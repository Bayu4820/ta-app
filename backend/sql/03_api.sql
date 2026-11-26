SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)
-- =====================================================================
-- TA App — API di Postgres. N8N hanya meneruskan request ke api.handle(jsonb).
-- Semua aturan (state, permission A1 §3, privasi A4, idempotency) ada di sini,
-- dalam satu transaksi per request: tertulis semua atau tidak sama sekali.
-- =====================================================================
BEGIN;
SET search_path = ta, public;

-- ---------------- helper umum ----------------
CREATE FUNCTION ta.err(p_code int, p_msg text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS
$$ SELECT jsonb_build_object('ok', false, 'code', p_code, 'msg', p_msg) $$;

-- Tolak aksi: dilempar sebagai exception (transaksi aksi dibatalkan), lalu dicatat di audit oleh api.handle.
CREATE FUNCTION ta.deny(p_code int, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING MESSAGE = p_msg, ERRCODE = 'P0001', HINT = 'DENY:' || p_code; END $$;

CREATE FUNCTION ta.sha256hex(t text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT encode(sha256(convert_to(t, 'UTF8')), 'hex') $$;

-- Audit append-only dengan rantai hash. Diserialkan dengan advisory lock agar rantai tidak bercabang.
CREATE FUNCTION ta.audit(p_actor text, p_role text, p_action text, p_entity text, p_from text DEFAULT NULL,
                         p_to text DEFAULT NULL, p_reason text DEFAULT NULL, p_detail text DEFAULT NULL, p_device text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_prev text; v_at timestamptz := clock_timestamp();
BEGIN
  PERFORM pg_advisory_xact_lock(7710001);
  SELECT hash INTO v_prev FROM ta.audit_log ORDER BY seq DESC LIMIT 1;
  v_prev := coalesce(v_prev, 'GENESIS');
  INSERT INTO ta.audit_log(at, actor, role, action, entity, from_state, to_state, reason, detail, device_id, prev_hash, hash)
  VALUES (v_at, p_actor, p_role, p_action, p_entity, p_from, p_to, p_reason, p_detail, p_device, v_prev,
          ta.sha256hex(v_prev || '|' || v_at::text || '|' || p_actor || '|' || p_action || '|' || p_entity || '|' ||
                       coalesce(p_from,'') || '|' || coalesce(p_to,'') || '|' || coalesce(p_reason,'') || '|' || coalesce(p_detail,'')));
END $$;

CREATE FUNCTION ta.verify_audit_chain() RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r record; v_prev text := 'GENESIS'; n int := 0;
BEGIN
  FOR r IN SELECT * FROM ta.audit_log ORDER BY seq LOOP
    IF r.prev_hash <> v_prev OR r.hash <> ta.sha256hex(v_prev || '|' || r.at::text || '|' || r.actor || '|' || r.action || '|' || r.entity || '|' ||
         coalesce(r.from_state,'') || '|' || coalesce(r.to_state,'') || '|' || coalesce(r.reason,'') || '|' || coalesce(r.detail,'')) THEN
      RETURN jsonb_build_object('ok', false, 'broken_at', r.seq);
    END IF;
    v_prev := r.hash; n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'entries', n);
END $$;

-- ---------------- aturan data ----------------
CREATE FUNCTION ta.active_version(p_sid text) RETURNS ta.versions LANGUAGE sql STABLE AS $$
  SELECT * FROM ta.versions WHERE session_id = p_sid AND deleted_at IS NULL AND state <> 'SUPERSEDED' ORDER BY no DESC LIMIT 1
$$;
CREATE FUNCTION ta.has_signed(p_sid text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM ta.versions WHERE session_id = p_sid AND state IN ('SIGNED','SUPERSEDED'))
$$;

CREATE FUNCTION ta.field_filled(p_type text, p_key text, p_data jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v jsonb := p_data -> p_key;
BEGIN
  IF p_key = 'u2' THEN v := p_data -> 'u1'; END IF;                  -- U-2 otomatis dari U-1
  IF v IS NULL OR v = 'null'::jsonb THEN RETURN false; END IF;
  IF p_type IN ('number', 'who') THEN RETURN (v #>> '{}') ~ '^[0-9]+(\.[0-9]+)?$' AND (v #>> '{}')::numeric > 0; END IF;
  IF p_type = 'slider' THEN RETURN jsonb_typeof(v) = 'number'; END IF;
  IF jsonb_typeof(v) = 'array' THEN RETURN jsonb_array_length(v) > 0; END IF;
  IF p_type = 'country' AND (v #>> '{}') = 'Lainnya' THEN RETURN false; END IF;   -- "Lainnya" wajib diikuti teks
  RETURN btrim(v #>> '{}') <> '';
END $$;

-- Field Wajib yang kosong (B1 §9, C1 §5 no. 2) — dibaca dari ta.field_def, bukan hardcode.
CREATE FUNCTION ta.missing_required(p_flow text, p_data jsonb) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(f.label ORDER BY f.flow, f.no), '{}') ||
         CASE WHEN p_flow IS NULL THEN ARRAY['Flow'] ELSE '{}'::text[] END
  FROM ta.field_def f
  WHERE f.flow IN ('H', 'U', coalesce(p_flow, 'x')) AND f.req IN ('W', 'A') AND NOT f.session_level
    AND f.key <> 'h_flow' AND NOT ta.field_filled(f.input_type, f.key, p_data)
$$;

-- Flow terkunci setelah ada isian lain tersimpan (C1 §5 no. 5)
CREATE FUNCTION ta.flow_locked(p_flow text, p_data jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT p_flow IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_each(p_data) e
    WHERE e.key NOT IN ('h_flow', 'h_payee') AND e.key NOT LIKE '%\_\_lainnya' AND e.key NOT LIKE '%\_manual'
      AND e.value <> 'null'::jsonb AND e.value <> '""'::jsonb AND e.value <> '[]'::jsonb)
$$;

-- Validasi nilai: pilihan dropdown dari daftar tetap, pilihan library harus ID yang ada (TC-F3/F4)
CREATE FUNCTION ta.validate_data(p_flow text, p_data jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE f record; v jsonb; x text; ok boolean;
BEGIN
  FOR f IN SELECT * FROM ta.field_def WHERE flow IN ('H', 'U', coalesce(p_flow, 'x')) LOOP
    v := p_data -> f.key;
    CONTINUE WHEN v IS NULL OR v = 'null'::jsonb;
    IF f.lib IS NOT NULL THEN
      FOR x IN SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(v) = 'array' THEN v ELSE jsonb_build_array(v) END) LOOP
        ok := CASE f.lib WHEN 'challenge' THEN EXISTS (SELECT 1 FROM ta.lib_challenge WHERE id = x)
                         WHEN 'archetype' THEN EXISTS (SELECT 1 FROM ta.lib_archetype WHERE id = x)
                         WHEN 'event'     THEN EXISTS (SELECT 1 FROM ta.lib_event WHERE id = x)
                         WHEN 'program'   THEN EXISTS (SELECT 1 FROM ta.lib_program WHERE id = x) END;
        IF NOT ok THEN RETURN format('%s: ID "%s" tidak ada di library', f.label, x); END IF;
      END LOOP;
    ELSIF f.options IS NOT NULL AND f.input_type <> 'country' THEN
      FOR x IN SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(v) = 'array' THEN v ELSE jsonb_build_array(v) END) LOOP
        IF NOT f.options ? x THEN RETURN format('%s: nilai "%s" bukan pilihan yang valid', f.label, x); END IF;
      END LOOP;
    END IF;
    IF f.input_type = 'slider' AND (jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric NOT BETWEEN 0 AND 100) THEN
      RETURN f.label || ': harus angka 0–100';
    END IF;
    IF f.input_type IN ('number','who') AND (v #>> '{}') !~ '^[0-9]+(\.[0-9]+)?$' THEN RETURN f.label || ': harus angka'; END IF;
  END LOOP;
  IF p_data ? 'h_flow' AND p_data->>'h_flow' NOT IN ('1','2','3','4') THEN RETURN 'Flow tidak valid'; END IF;
  RETURN NULL;
END $$;

-- ---------------- snapshot (bentuk JSON yang dipakai tablet) ----------------
CREATE FUNCTION ta.snapshot(p_sid text, p_images boolean DEFAULT true) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'session', jsonb_build_object('id', s.id, 'flow', s.flow, 'createdAt', s.created_at, 'createdBy', s.created_by, 'dealOwner', s.deal_owner,
      'activeDays', to_jsonb(s.active_days),
      'deleted',  CASE WHEN s.deleted_at  IS NULL THEN NULL ELSE jsonb_build_object('at', s.deleted_at, 'by', s.deleted_by, 'reason', s.deleted_reason) END,
      'archived', CASE WHEN s.archived_at IS NULL THEN NULL ELSE jsonb_build_object('at', s.archived_at, 'by', s.archived_by, 'reason', s.archived_reason) END,
      'flag',     CASE WHEN s.flag_at     IS NULL THEN NULL ELSE jsonb_build_object('at', s.flag_at, 'by', s.flag_by, 'reason', s.flag_reason) END,
      'personalDeleted', CASE WHEN s.personal_deleted_at IS NULL THEN NULL ELSE jsonb_build_object('at', s.personal_deleted_at, 'requestId', s.personal_deleted_request) END,
      'hiddenBy', coalesce((SELECT jsonb_agg(user_id) FROM ta.session_hidden h WHERE h.session_id = s.id), '[]')),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'sessionId', v.session_id, 'no', v.no, 'state', v.state, 'data', v.data,
         'rev', v.rev, 'basedOn', v.based_on, 'note', v.note, 'createdAt', v.created_at, 'updatedAt', v.updated_at, 'signedAt', v.signed_at,
         'contentHash', v.content_hash, 'supersededAt', v.superseded_at,
         'deleted', CASE WHEN v.deleted_at IS NULL THEN NULL ELSE jsonb_build_object('at', v.deleted_at, 'reason', v.deleted_reason) END,
         'consent', (SELECT jsonb_build_object('version', c.consent_version, 'acceptedAt', c.accepted_at, 'acceptedAtDevice', c.accepted_at_device,
                       'ta', c.ta_id, 'device', c.device_id) FROM ta.consents c WHERE c.version_id = v.id))
         ORDER BY v.no) FROM ta.versions v WHERE v.session_id = s.id), '[]'))
  FROM ta.sessions s WHERE s.id = p_sid
$$;

-- ---------------- login ----------------
CREATE FUNCTION ta.token_user(p_token text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t ta.auth_tokens; u ta.users;
BEGIN
  SELECT * INTO t FROM ta.auth_tokens WHERE token_hash = ta.sha256hex(coalesce(p_token, ''));
  IF NOT FOUND THEN RETURN ta.err(401, 'Token tidak dikenal'); END IF;
  IF NOT t.active THEN RETURN ta.err(401, coalesce(t.end_reason, 'Sesi login berakhir')); END IF;
  SELECT * INTO u FROM ta.users WHERE id = t.user_id;
  IF now() > t.expires_at THEN
    UPDATE ta.auth_tokens SET active = false, end_reason = 'Sesi login kedaluwarsa' WHERE token_hash = t.token_hash;
    RETURN ta.err(401, 'Sesi login kedaluwarsa');
  END IF;
  IF NOT u.active THEN
    UPDATE ta.auth_tokens SET active = false, end_reason = 'Akun dinonaktifkan oleh Owner/Eksekutor' WHERE token_hash = t.token_hash;
    RETURN ta.err(401, 'Akun dinonaktifkan oleh Owner/Eksekutor');
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', u.id, 'name', u.name, 'role', u.role, 'device', t.device_id, 'mustChangePin', u.must_change_pin);
END $$;

-- ---------------- kelola akun ----------------
-- Aturan PIN baru: 6 angka, bukan angka sama semua, bukan berurutan. NULL = sah.
CREATE FUNCTION ta.pin_problem(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN coalesce(p, '') !~ '^[0-9]{6}$' THEN 'PIN harus 6 angka.'
    WHEN p ~ '^(.)\1{5}$' THEN 'PIN tidak boleh angka yang sama semua.'
    WHEN p IN ('012345','123456','234567','345678','456789','987654','876543','765432','654321','543210') THEN 'PIN tidak boleh angka berurutan.'
  END $$;

-- PIN awal acak (dari gen_random_bytes, bukan random()).
CREATE FUNCTION ta.gen_pin() RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE v text;
BEGIN
  LOOP
    v := lpad(((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    EXIT WHEN ta.pin_problem(v) IS NULL;
  END LOOP;
  RETURN v;
END $$;

CREATE FUNCTION ta.user_id_problem(p_id text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(p_id, '') !~ '^[a-z0-9][a-z0-9._-]{1,31}$'
    THEN 'ID harus 2–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah, diawali huruf/angka.' END $$;

-- Buat satu akun TA. PIN awal dikembalikan SEKALI ke pemanggil; yang disimpan hanya hash-nya.
CREATE FUNCTION ta.create_user(a jsonb, p_id text, p_name text, p_via text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_id text := lower(btrim(coalesce(p_id, ''))); v_name text := btrim(coalesce(p_name, '')); v_pin text := ta.gen_pin(); v_err text;
BEGIN
  v_err := ta.user_id_problem(v_id);
  IF v_err IS NOT NULL THEN PERFORM ta.deny(422, v_err); END IF;
  IF length(v_name) < 2 OR length(v_name) > 60 THEN PERFORM ta.deny(422, 'Nama wajib, 2–60 karakter.'); END IF;
  IF EXISTS (SELECT 1 FROM ta.users WHERE id = v_id) THEN PERFORM ta.deny(409, 'ID "' || v_id || '" sudah dipakai.'); END IF;
  INSERT INTO ta.users(id, name, role, pin_hash, must_change_pin, created_by)
  VALUES (v_id, v_name, 'TA', crypt(v_pin, gen_salt('bf')), true, a->>'id');
  PERFORM ta.audit(a->>'id', a->>'role', 'AKUN_DIBUAT', v_id, NULL, 'TA', NULL, v_name || ' · ' || p_via || ' · wajib ganti PIN saat login pertama');
  RETURN jsonb_build_object('id', v_id, 'name', v_name, 'pin', v_pin);
END $$;

CREATE FUNCTION ta.login(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u ta.users; v_token text := encode(gen_random_bytes(24), 'hex'); v_dev text := coalesce(p->>'device_id', '?'); v_ended text;
        v_id text := lower(btrim(coalesce(p->>'user_id', ''))); v_min int;
BEGIN
  SELECT * INTO u FROM ta.users WHERE id = v_id FOR UPDATE;
  -- Terkunci sementara: PIN tidak diperiksa sama sekali selama kunci berlaku.
  IF FOUND AND u.locked_until > now() THEN
    v_min := ceil(extract(epoch FROM u.locked_until - now()) / 60);
    PERFORM ta.audit(u.id, u.role::text, 'LOGIN_DITOLAK_TERKUNCI', '-', p_device => v_dev);
    RETURN ta.err(423, 'Akun terkunci sementara karena PIN salah 5 kali. Coba lagi dalam ' || v_min || ' menit, atau minta Owner/Eksekutor reset PIN.');
  END IF;
  IF NOT FOUND OR u.pin_hash <> crypt(coalesce(p->>'pin', ''), u.pin_hash) THEN
    PERFORM ta.audit(CASE WHEN v_id = '' THEN '?' ELSE v_id END, '-', 'LOGIN_GAGAL', '-', p_device => v_dev);
    IF FOUND THEN
      IF u.failed_pins + 1 >= 5 THEN
        UPDATE ta.users SET failed_pins = 0, locked_until = now() + interval '15 minutes' WHERE id = u.id;
        PERFORM ta.audit(u.id, u.role::text, 'AKUN_TERKUNCI', u.id, NULL, NULL, NULL, 'PIN salah 5× berturut-turut · terkunci 15 menit', v_dev);
        RETURN ta.err(423, 'PIN salah 5 kali. Akun terkunci 15 menit, atau minta Owner/Eksekutor reset PIN.');
      END IF;
      UPDATE ta.users SET failed_pins = failed_pins + 1 WHERE id = u.id;
    END IF;
    RETURN ta.err(401, 'User atau PIN salah.');
  END IF;
  IF NOT u.active THEN RETURN ta.err(403, 'Akun dinonaktifkan. Hubungi Owner/Eksekutor.'); END IF;
  UPDATE ta.users SET failed_pins = 0, locked_until = NULL WHERE id = u.id;
  -- Login kedua MENONAKTIFKAN sesi login sebelumnya (C1 §5 no. 6) — tablet lama terkunci, draft lokalnya tetap.
  SELECT string_agg(device_id, ', ') INTO v_ended FROM ta.auth_tokens WHERE user_id = u.id AND active AND device_id <> v_dev;
  UPDATE ta.auth_tokens SET active = false,
         end_reason = CASE WHEN device_id = v_dev THEN 'Login ulang di perangkat yang sama' ELSE 'Akun ini login di perangkat lain (' || v_dev || ')' END
   WHERE user_id = u.id AND active;
  INSERT INTO ta.auth_tokens(token_hash, user_id, device_id, expires_at) VALUES (ta.sha256hex(v_token), u.id, v_dev, now() + interval '12 hours');
  PERFORM ta.audit(u.id, u.role::text, 'LOGIN', '-', p_detail => 'perangkat ' || v_dev || coalesce(' · sesi di ' || v_ended || ' dinonaktifkan', '')
                   || CASE WHEN u.must_change_pin THEN ' · wajib ganti PIN' ELSE '' END, p_device => v_dev);
  RETURN jsonb_build_object('ok', true, 'token', v_token,
    'user', jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role, 'mustChangePin', u.must_change_pin));
END $$;

-- ---------------- operasi dari tablet (B3 state machine) ----------------
CREATE FUNCTION ta.apply_op(u jsonb, op jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_uid text := u->>'id'; v_role text := u->>'role'; v_dev text := u->>'device';
  v_type text := op->>'type'; v_sid text := op->>'sessionId';
  s ta.sessions; v ta.versions; a ta.versions; v_no int; v_err text; v_miss text[];
  v_n int; v_chash text; v_conflict jsonb;
BEGIN
  IF v_type <> 'createSession' THEN
    SELECT * INTO s FROM ta.sessions WHERE id = v_sid FOR UPDATE;
    IF NOT FOUND THEN PERFORM ta.deny(404, 'Sesi tidak ditemukan'); END IF;
    a := ta.active_version(v_sid);
  END IF;

  CASE v_type
  WHEN 'createSession' THEN
    IF v_role <> 'TA' THEN PERFORM ta.deny(403, 'Hanya TA yang membuat sesi discovery.'); END IF;
    IF EXISTS (SELECT 1 FROM ta.sessions WHERE id = op#>>'{session,id}') THEN RETURN jsonb_build_object('ok', true); END IF;
    INSERT INTO ta.sessions(id, flow, created_by, created_at, deal_owner, active_days)
    VALUES (op#>>'{session,id}', NULL, v_uid, coalesce((op#>>'{session,createdAt}')::timestamptz, now()),
            coalesce(op#>>'{session,dealOwner}', v_uid), ARRAY[current_date]);
    INSERT INTO ta.versions(id, session_id, no, data, created_by, updated_by, last_device)
    VALUES (op#>>'{version,id}', op#>>'{session,id}', 1, '{}', v_uid, v_uid, v_dev);
    v_sid := op#>>'{session,id}';
    PERFORM ta.audit(v_uid, v_role, 'SESI_DIBUAT', v_sid, NULL, 'DRAFT', NULL, 'v1 · Deal Owner ' || coalesce(op#>>'{session,dealOwner}', v_uid), v_dev);
    IF op#>'{version,data}' IS NOT NULL AND op#>'{version,data}' <> '{}'::jsonb THEN
      RETURN ta.apply_op(u, jsonb_build_object('type', 'saveDraft', 'sessionId', v_sid, 'versionId', op#>>'{version,id}', 'data', op#>'{version,data}', 'baseRev', 1));
    END IF;

  WHEN 'saveDraft' THEN
    SELECT * INTO v FROM ta.versions WHERE id = op->>'versionId' AND session_id = v_sid FOR UPDATE;
    IF NOT FOUND THEN PERFORM ta.deny(404, 'Versi tidak ditemukan'); END IF;
    IF v.state IN ('SIGNED', 'SUPERSEDED') THEN
      PERFORM ta.deny(403, 'Isi versi ' || v.state || ' immutable — tidak ada jalur untuk mengubahnya, termasuk oleh Eksekutor. Revisi = versi baru + tanda tangan ulang.');
    END IF;
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Hanya TA pemilik sesi yang mengisi form.'); END IF;
    IF s.deleted_at IS NOT NULL THEN PERFORM ta.deny(403, 'Sesi sudah dibatalkan.'); END IF;
    IF s.archived_at IS NOT NULL THEN PERFORM ta.deny(403, 'Record sudah diarsipkan.'); END IF;
    v_err := ta.validate_data(coalesce(op#>>'{data,h_flow}', s.flow), op->'data');
    IF v_err IS NOT NULL THEN PERFORM ta.deny(422, v_err); END IF;
    -- Tidak ada last-write-wins: perubahan dari tablet lain / versi yang sudah dinaikkan → versi terpisah
    IF (v.last_device IS NOT NULL AND v.last_device <> v_dev AND coalesce((op->>'baseRev')::int, 0) < v.rev)
       OR v.state <> 'DRAFT' OR a.id <> v.id OR v.deleted_at IS NOT NULL THEN
      SELECT max(no) + 1 INTO v_no FROM ta.versions WHERE session_id = v_sid;
      INSERT INTO ta.versions(id, session_id, no, data, based_on, note, created_by, updated_by, last_device)
      VALUES (coalesce(op->>'conflictVersionId', 'v_' || encode(gen_random_bytes(8), 'hex')), v_sid, v_no, op->'data', v.no,
              format('Konflik: isian dari %s disimpan sebagai versi terpisah (v%s tidak ditimpa).', v_dev, v.no), v_uid, v_uid, v_dev)
      RETURNING jsonb_build_object('from', v.no, 'to', no, 'newVersionId', id) INTO v_conflict;
      PERFORM ta.audit(v_uid, v_role, 'KONFLIK_VERSI_TERPISAH', v_sid, 'v' || v.no, 'v' || v_no || ' (DRAFT)', NULL, 'perangkat ' || v_dev, v_dev);
      RETURN jsonb_build_object('ok', true, 'conflict', v_conflict);
    END IF;
    IF (op#>>'{data,h_flow}') IS DISTINCT FROM s.flow THEN
      IF ta.flow_locked(s.flow, v.data) THEN
        PERFORM ta.deny(409, 'Flow tidak dapat diubah setelah isian pertama tersimpan. Batalkan sesi (soft delete) lalu buat sesi baru.');
      END IF;
      PERFORM ta.audit(v_uid, v_role, 'FLOW_DIPILIH', v_sid, s.flow, op#>>'{data,h_flow}', NULL, NULL, v_dev);
      UPDATE ta.sessions SET flow = op#>>'{data,h_flow}' WHERE id = v_sid;
    END IF;
    UPDATE ta.versions SET data = ((op->'data') - 'u2') || CASE WHEN op#>>'{data,u1}' IS NOT NULL
                             THEN jsonb_build_object('u2', (100 - replace(op#>>'{data,u1}', '%', '')::int)::text || '%') ELSE '{}'::jsonb END,
           rev = rev + 1, updated_at = now(), updated_by = v_uid, last_device = v_dev
     WHERE id = v.id;
    UPDATE ta.sessions SET active_days = active_days || current_date WHERE id = v_sid AND NOT current_date = ANY(active_days);

  WHEN 'newVersion' THEN
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Revisi dibuat oleh TA pemilik sesi.'); END IF;
    IF s.deleted_at IS NOT NULL OR s.archived_at IS NOT NULL THEN PERFORM ta.deny(403, 'Sesi dibatalkan/diarsipkan.'); END IF;
    IF EXISTS (SELECT 1 FROM ta.versions WHERE id = op->>'newVersionId') THEN RETURN jsonb_build_object('ok', true); END IF;
    IF a.id IS DISTINCT FROM op->>'fromVersionId' THEN PERFORM ta.deny(409, 'Revisi hanya dari versi aktif.'); END IF;
    SELECT max(no) + 1 INTO v_no FROM ta.versions WHERE session_id = v_sid;
    INSERT INTO ta.versions(id, session_id, no, data, based_on, created_by, updated_by, last_device)
    VALUES (op->>'newVersionId', v_sid, v_no, a.data, a.no, v_uid, v_uid, v_dev);   -- salinan dari versi aktif di server
    PERFORM ta.audit(v_uid, v_role, 'VERSI_BARU', v_sid, format('v%s (%s)', a.no, a.state), format('v%s (DRAFT)', v_no), NULL, NULL, v_dev);

  WHEN 'promote' THEN
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Draft → Final Candidate hanya dipicu TA pemilik sesi.'); END IF;
    IF a.id IS DISTINCT FROM op->>'versionId' THEN PERFORM ta.deny(409, 'Hanya versi aktif yang bisa dinaikkan.'); END IF;
    IF a.state <> 'DRAFT' THEN PERFORM ta.deny(409, 'Hanya Draft yang bisa dinaikkan ke Final Candidate.'); END IF;
    v_miss := ta.missing_required(s.flow, a.data);
    IF cardinality(v_miss) > 0 THEN PERFORM ta.deny(422, 'Field Wajib belum lengkap: ' || array_to_string(v_miss, ', ')); END IF;
    UPDATE ta.versions SET state = 'FC', promoted_at = now() WHERE id = a.id;
    PERFORM ta.audit(v_uid, v_role, 'STATE', v_sid, 'DRAFT', 'FC', NULL, 'v' || a.no, v_dev);

  WHEN 'sign' THEN   -- persetujuan klik client (§3a): semua pernyataan dicentang lalu OK
    SELECT * INTO v FROM ta.versions WHERE id = op->>'versionId' AND session_id = v_sid FOR UPDATE;
    IF FOUND AND v.state = 'SIGNED' AND EXISTS (SELECT 1 FROM ta.consents WHERE version_id = v.id) THEN RETURN jsonb_build_object('ok', true); END IF;
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Persetujuan client dilakukan di tablet TA pemilik sesi.'); END IF;
    IF a.id IS DISTINCT FROM op->>'versionId' OR a.state <> 'FC' THEN PERFORM ta.deny(409, 'Hanya Final Candidate aktif yang bisa disetujui client.'); END IF;
    SELECT jsonb_array_length(statements) INTO v_n FROM ta.consent_texts WHERE version = op->>'consentVersion';
    IF NOT FOUND THEN PERFORM ta.deny(422, 'Versi teks consent tidak dikenal: ' || coalesce(op->>'consentVersion', '-')); END IF;
    IF jsonb_typeof(op->'checks') <> 'array' OR jsonb_array_length(op->'checks') <> v_n
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(op->'checks') e WHERE e <> 'true'::jsonb) THEN
      PERFORM ta.deny(422, 'Semua pernyataan harus dicentang client sebelum OK.');
    END IF;
    IF a.data <> op->'signedData' THEN PERFORM ta.deny(409, 'Isi versi di server berbeda dengan yang disetujui di tablet.'); END IF;
    v_chash := ta.sha256hex(jsonb_build_object('sessionId', v_sid, 'versionNo', a.no, 'data', a.data, 'consent', op->>'consentVersion')::text);
    -- versi Signed sebelumnya → Superseded
    FOR v IN SELECT * FROM ta.versions WHERE session_id = v_sid AND state = 'SIGNED' AND id <> a.id LOOP
      UPDATE ta.versions SET state = 'SUPERSEDED', superseded_at = now(), superseded_by = a.no WHERE id = v.id;
      PERFORM ta.audit('system', 'SYSTEM', 'STATE', v_sid, 'SIGNED', 'SUPERSEDED', NULL, format('v%s digantikan v%s', v.no, a.no), v_dev);
    END LOOP;
    UPDATE ta.versions SET state = 'SIGNED', signed_at = now(), content_hash = v_chash WHERE id = a.id;
    INSERT INTO ta.consents (version_id, session_id, consent_version, ta_id, device_id, accepted_at_device, content_hash)
    VALUES (a.id, v_sid, op->>'consentVersion', v_uid, v_dev, (op->>'acceptedAt')::timestamptz, v_chash);
    INSERT INTO ta.discovery_final(session_id, version_no, flow, deal_name, ta_id, deal_owner, data, content_hash, consent_version, signed_at, feed)
    VALUES (v_sid, a.no, s.flow, a.data->>'h_dealname', s.created_by, s.deal_owner, a.data, v_chash, op->>'consentVersion', now(),
            CASE s.flow WHEN '3' THEN 'Journey Composer' WHEN '4' THEN 'tim journey designer B2C' ELSE 'tim ops Head Office' END)
    ON CONFLICT (session_id, version_no) DO NOTHING;
    PERFORM ta.audit(v_uid, v_role, 'STATE', v_sid, 'FC', 'SIGNED', NULL,
                     format('v%s · persetujuan klik client %s (%s pernyataan dicentang) · hash isi %s', a.no, op->>'consentVersion', v_n, v_chash), v_dev);

  WHEN 'softDelete' THEN
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Bukan sesi Anda.'); END IF;
    IF s.deleted_at IS NOT NULL THEN RETURN jsonb_build_object('ok', true); END IF;
    IF a.state IN ('SIGNED', 'SUPERSEDED') THEN PERFORM ta.deny(403, 'Signed/Superseded tidak bisa dihapus TA. Gunakan Flag/request archive (A1 §3).'); END IF;
    IF ta.has_signed(v_sid) THEN  -- revisi setelah Signed: batalkan revisinya saja
      UPDATE ta.versions SET deleted_at = now(), deleted_reason = op->>'reason' WHERE id = a.id;
      PERFORM ta.audit(v_uid, v_role, 'SOFT_DELETE_VERSI', v_sid, a.state::text, NULL, op->>'reason', 'v' || a.no || ' dibatalkan', v_dev);
    ELSE
      UPDATE ta.sessions SET deleted_at = now(), deleted_by = v_uid, deleted_reason = op->>'reason' WHERE id = v_sid;
      PERFORM ta.audit(v_uid, v_role, 'SOFT_DELETE', v_sid, a.state::text, 'DIBATALKAN', op->>'reason', NULL, v_dev);
    END IF;

  WHEN 'flag' THEN
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Flag/request archive diajukan TA pemilik sesi.'); END IF;
    IF NOT ta.has_signed(v_sid) THEN PERFORM ta.deny(409, 'Flag hanya untuk record yang sudah Signed.'); END IF;
    IF btrim(coalesce(op->>'reason', '')) = '' THEN PERFORM ta.deny(422, 'Alasan wajib diisi untuk flag/request archive.'); END IF;
    IF s.flag_at IS NULL THEN
      UPDATE ta.sessions SET flag_at = now(), flag_by = v_uid, flag_reason = btrim(op->>'reason') WHERE id = v_sid;
      PERFORM ta.audit(v_uid, v_role, 'FLAG_REQUEST_ARCHIVE', v_sid, NULL, NULL, btrim(op->>'reason'), NULL, v_dev);
    END IF;

  WHEN 'hide', 'unhide' THEN
    IF v_role <> 'TA' OR s.created_by <> v_uid THEN PERFORM ta.deny(403, 'Hide from my list hanya untuk TA pemilik.'); END IF;
    DELETE FROM ta.session_hidden WHERE session_id = v_sid AND user_id = v_uid;
    IF v_type = 'hide' THEN INSERT INTO ta.session_hidden(session_id, user_id) VALUES (v_sid, v_uid); END IF;
    PERFORM ta.audit(v_uid, v_role, CASE v_type WHEN 'hide' THEN 'HIDE_FROM_MY_LIST' ELSE 'UNHIDE' END, v_sid, NULL, NULL, NULL, 'Status record tidak berubah', v_dev);

  WHEN 'stateChange' THEN
    PERFORM ta.deny(403, 'Perubahan state manual ditolak. Pada Signed/Superseded TA hanya bisa flag/request archive.');
  WHEN 'hardDelete' THEN
    PERFORM ta.deny(403, 'Hard delete tidak tersedia lewat app (A1 §3).');
  ELSE
    PERFORM ta.deny(400, 'Operasi tidak dikenal: ' || coalesce(v_type, '(kosong)'));
  END CASE;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------- operasi privasi A4 ----------------
CREATE FUNCTION ta.exec_privacy(u jsonb, r ta.privacy_requests) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s ta.sessions; v_hashes text; v_last text; v_n int;
BEGIN
  SELECT * INTO s FROM ta.sessions WHERE id = r.session_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM ta.deny(404, 'Record tidak ditemukan'); END IF;
  IF r.type = 'soft_archive' THEN
    UPDATE ta.sessions SET archived_at = now(), archived_by = u->>'id', archived_reason = r.reason, archived_request = r.id WHERE id = s.id;
    PERFORM ta.audit(u->>'id', u->>'role', 'PRIVASI_SOFT_ARCHIVE', s.id, NULL, 'ARCHIVED', r.reason, r.id || ' · record tetap dihitung di metrik');
  ELSIF r.type = 'hard_delete_personal' THEN
    -- Sejak persetujuan klik (26 Nov 2026) TA App tidak menyimpan nama, jabatan, atau gambar tanda tangan client.
    -- Yang tercatat: permintaan dijalankan, hash isi versi tetap. Data Perusahaan (termasuk Deal Name) tetap (A4, B1 §3).
    SELECT string_agg(format('v%s:%s', v.no, coalesce(v.content_hash, ta.sha256hex(v.data::text))), ' ; ' ORDER BY v.no) INTO v_hashes
      FROM ta.versions v WHERE v.session_id = s.id;
    UPDATE ta.sessions SET personal_deleted_at = now(), personal_deleted_request = r.id WHERE id = s.id;
    PERFORM ta.audit(u->>'id', u->>'role', 'PRIVASI_HARD_DELETE_DATA_PRIBADI', s.id, NULL, NULL, r.reason,
      format('%s · TA App tidak menyimpan data pribadi client (persetujuan klik, tanpa nama/gambar) · hash isi: %s · Data Perusahaan (termasuk Deal Name) tetap · approval Owner: %s',
             r.id, coalesce(v_hashes, '-'), r.owner_approved_by));
  ELSE
    SELECT string_agg(format('v%s:isi=%s%s', v.no, coalesce(v.content_hash, ta.sha256hex(v.data::text)), coalesce(',consent=' || c.consent_version, '')), ' ; ' ORDER BY v.no),
           count(*) INTO v_hashes, v_n
      FROM ta.versions v LEFT JOIN ta.consents c ON c.version_id = v.id WHERE v.session_id = s.id;
    v_last := CASE WHEN s.archived_at IS NOT NULL THEN 'ARCHIVED' WHEN s.deleted_at IS NOT NULL THEN 'DIBATALKAN'
                   ELSE (SELECT state::text FROM ta.versions WHERE session_id = s.id AND deleted_at IS NULL AND state <> 'SUPERSEDED' ORDER BY no DESC LIMIT 1) END;
    INSERT INTO ta.deleted_by_request VALUES (s.id, s.created_at, now(), coalesce(v_last, '-'), v_n, r.id);
    DELETE FROM ta.sessions WHERE id = s.id;   -- cascade: versi, persetujuan, discovery_final, hidden
    PERFORM ta.audit(u->>'id', u->>'role', 'PRIVASI_HARD_DELETE_SELURUH_RECORD', s.id, v_last, 'DIHAPUS', r.reason,
      format('%s · dua otorisasi: Owner %s, Eksekutor %s · hash: %s · masuk kategori "dihapus atas permintaan client"', r.id, r.owner_approved_by, r.eksekutor_auth_by, v_hashes));
  END IF;
  UPDATE ta.privacy_requests SET status = 'dieksekusi', executed_at = now(), executed_by = u->>'id' WHERE id = r.id;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------- metrik (A2 §5.1) ----------------
CREATE FUNCTION ta.metrics() RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH per AS (
    SELECT s.id, s.created_by, s.flow, s.deleted_at IS NOT NULL AS cancelled, s.flag_at IS NOT NULL AS flagged,
           (SELECT min(signed_at) FROM ta.versions v WHERE v.session_id = s.id) AS first_signed,
           (SELECT min(no) FROM ta.versions v WHERE v.session_id = s.id AND signed_at IS NOT NULL) AS signed_no,
           cardinality(s.active_days) AS days,
           EXISTS (SELECT 1 FROM ta.versions v WHERE v.session_id = s.id AND v.note LIKE 'Konflik%') AS conflict,
           s.created_at, av.data, s.flow AS fl, av.state AS active_state, s.archived_at IS NOT NULL AS archived,
           s.personal_deleted_at IS NOT NULL AS personal_deleted
    FROM ta.sessions s LEFT JOIN LATERAL (SELECT * FROM ta.active_version(s.id)) av ON true
  ), req AS (
    SELECT p.*, (SELECT count(*) FROM ta.field_def f WHERE f.flow IN ('H','U',p.fl) AND f.req <> 'P') AS req_total,
           (SELECT count(*) FROM ta.field_def f WHERE f.flow IN ('H','U',p.fl) AND f.req <> 'P'
              AND (f.session_level OR f.key = 'h_flow' AND p.fl IS NOT NULL OR ta.field_filled(f.input_type, f.key, coalesce(p.data, '{}')))) AS req_done
    FROM per p
  ), m AS (SELECT * FROM req WHERE NOT cancelled)
  SELECT jsonb_build_object(
    'sessions', (SELECT count(*) FROM m),
    'cancelled', (SELECT count(*) FROM req WHERE cancelled),
    'avg_minutes_to_signed', (SELECT round(avg(extract(epoch FROM first_signed - created_at) / 60)::numeric, 1) FROM m WHERE first_signed IS NOT NULL),
    'avg_required_pct', (SELECT round(avg(100.0 * req_done / nullif(req_total, 0)), 1) FROM m),
    'finalisation_pct', (SELECT round(100.0 * count(*) FILTER (WHERE first_signed IS NOT NULL) / nullif(count(*), 0), 1) FROM m),
    'avg_revisions_per_final', (SELECT round(avg(signed_no - 1), 2) FROM m WHERE signed_no IS NOT NULL),
    'resume_success_pct', (SELECT round(100.0 * count(*) FILTER (WHERE NOT conflict) / nullif(count(*), 0), 1) FROM m WHERE days >= 2),
    'flagged', (SELECT count(*) FROM m WHERE flagged),
    'deleted_by_client_request', (SELECT count(*) FROM ta.deleted_by_request),
    'per_session', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'ta', created_by, 'flow', fl, 'deal', data->>'h_dealname',
                       'state', CASE WHEN cancelled THEN 'DELETED' WHEN archived THEN 'ARCHIVED' ELSE coalesce(active_state::text, 'DRAFT') END,
                       'req', req_done || '/' || req_total, 'req_done', req_done, 'req_total', req_total,
                       'minutes_to_signed', round((extract(epoch FROM first_signed - created_at) / 60)::numeric, 1),
                       'signed', first_signed IS NOT NULL, 'revisions', signed_no - 1, 'days', days, 'flagged', flagged, 'cancelled', cancelled,
                       'archived', archived, 'personal_deleted', personal_deleted, 'conflict', conflict) ORDER BY created_at), '[]') FROM req),
    'resume_sessions', (SELECT count(*) FROM m WHERE days >= 2))
$$;

-- =====================================================================
-- PINTU TUNGGAL untuk N8N: api.handle(payload jsonb) → jsonb
-- =====================================================================
CREATE FUNCTION api.handle(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ta, public AS $$
DECLARE
  v_action text := p->>'action'; u jsonb; r jsonb; v_key text; v_prev ta.processed_requests;
  v_msg text; v_hint text; v_code int; pr ta.privacy_requests; v_id text;
BEGIN
  IF v_action = 'login' THEN RETURN ta.login(p); END IF;
  u := ta.token_user(p->>'token');
  IF NOT (u->>'ok')::boolean THEN RETURN u; END IF;
  -- Akun baru / PIN direset: hanya boleh ganti PIN, ping, users, logout. Kode 428 (bukan 403) supaya
  -- tablet TIDAK menganggapnya penolakan permanen dan tidak membuang antrean sync.
  IF (u->>'mustChangePin')::boolean AND v_action NOT IN ('change_pin', 'logout', 'ping', 'users') THEN
    RETURN ta.err(428, 'Ganti PIN dulu sebelum memakai app.');
  END IF;
  IF p ? 'device_id' AND v_action IN ('op') THEN u := u || jsonb_build_object('device', p->>'device_id'); END IF;

  BEGIN
    CASE v_action
    WHEN 'logout' THEN
      UPDATE ta.auth_tokens SET active = false, end_reason = 'Logout oleh user' WHERE token_hash = ta.sha256hex(p->>'token');
      PERFORM ta.audit(u->>'id', u->>'role', 'LOGOUT', '-', p_device => u->>'device');
      r := jsonb_build_object('ok', true);
    WHEN 'ping' THEN r := jsonb_build_object('ok', true, 'user', u);
    WHEN 'users' THEN                           -- nama & peran untuk tampilan (tanpa PIN); konsol dapat status akun
      r := jsonb_build_object('ok', true, 'users', (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role, 'active', x.active)
             || CASE WHEN u->>'role' IN ('OWNER','EKSEKUTOR','REVIEWER') THEN jsonb_build_object('mustChangePin', x.must_change_pin,
                  'lockedUntil', CASE WHEN x.locked_until > now() THEN x.locked_until END, 'createdAt', x.created_at, 'createdBy', x.created_by,
                  'lastLogin', (SELECT max(issued_at) FROM ta.auth_tokens k WHERE k.user_id = x.id)) ELSE '{}'::jsonb END
             ORDER BY x.role, x.id) FROM ta.users x));

    WHEN 'consent_text' THEN                    -- teks consent aktif (diganti lewat DB, tanpa ubah kode)
      r := jsonb_build_object('ok', true, 'consent', (SELECT jsonb_build_object('version', version, 'title', title, 'statements', statements, 'footnote', footnote)
                                                     FROM ta.consent_texts WHERE active));
      IF r->'consent' = 'null'::jsonb THEN r := ta.err(503, 'Belum ada teks consent aktif. Hubungi Eksekutor.'); END IF;

    WHEN 'change_pin' THEN                      -- semua peran, untuk akunnya sendiri
      SELECT pin_hash INTO v_msg FROM ta.users WHERE id = u->>'id' FOR UPDATE;
      IF v_msg <> crypt(coalesce(p->>'old_pin', ''), v_msg) THEN PERFORM ta.deny(422, 'PIN lama salah.'); END IF;
      IF ta.pin_problem(p->>'new_pin') IS NOT NULL THEN PERFORM ta.deny(422, ta.pin_problem(p->>'new_pin')); END IF;
      IF p->>'new_pin' = p->>'old_pin' THEN PERFORM ta.deny(422, 'PIN baru harus berbeda dari PIN lama.'); END IF;
      UPDATE ta.users SET pin_hash = crypt(p->>'new_pin', gen_salt('bf')), must_change_pin = false WHERE id = u->>'id';
      PERFORM ta.audit(u->>'id', u->>'role', 'PIN_DIGANTI', u->>'id', p_device => u->>'device');
      r := jsonb_build_object('ok', true);

    WHEN 'op' THEN                              -- operasi dari outbox tablet, dengan idempotency key
      v_key := p#>>'{op,key}';
      IF v_key IS NULL OR length(v_key) < 8 THEN PERFORM ta.deny(400, 'Idempotency key wajib.'); END IF;
      SELECT * INTO v_prev FROM ta.processed_requests WHERE key = v_key;
      IF FOUND THEN
        r := v_prev.result || jsonb_build_object('dedup', true);
      ELSE
        r := ta.apply_op(u, p->'op');
        INSERT INTO ta.processed_requests(key, user_id, op_type, session_id, result) VALUES (v_key, u->>'id', p#>>'{op,type}', p#>>'{op,sessionId}', r);
      END IF;
      v_id := coalesce(p#>>'{op,sessionId}', p#>>'{op,session,id}');
      IF v_id IS NOT NULL THEN r := r || jsonb_build_object('result', ta.snapshot(v_id)); END IF;

    WHEN 'status' THEN                          -- verifikasi pasca-sukses (TC-G5b)
      r := jsonb_build_object('ok', true, 'applied', EXISTS (SELECT 1 FROM ta.processed_requests WHERE key = p->>'key'));
    WHEN 'pull' THEN
      r := jsonb_build_object('ok', true, 'sessions', coalesce((SELECT jsonb_agg(ta.snapshot(id) ORDER BY created_at) FROM ta.sessions WHERE created_by = u->>'id'), '[]'));
    WHEN 'session' THEN
      IF u->>'role' = 'TA' AND NOT EXISTS (SELECT 1 FROM ta.sessions WHERE id = p->>'session_id' AND created_by = u->>'id') THEN PERFORM ta.deny(403, 'Bukan sesi Anda.'); END IF;
      r := jsonb_build_object('ok', true, 'snap', ta.snapshot(p->>'session_id'));

    -- ---------- konsol Owner / Eksekutor / Reviewer ----------
    WHEN 'admin_list', 'audit_list', 'metrics', 'privacy_list', 'reviewer_privacy_log', 'verify_audit' THEN
      IF u->>'role' NOT IN ('OWNER','EKSEKUTOR','REVIEWER') THEN PERFORM ta.deny(403, 'Hanya Owner / Eksekutor / Reviewer.'); END IF;
      r := CASE v_action
        WHEN 'admin_list' THEN jsonb_build_object('ok', true, 'sessions', coalesce((SELECT jsonb_agg(ta.snapshot(id, false) ORDER BY created_at DESC) FROM ta.sessions), '[]'),
                                  'deletedByRequest', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM ta.deleted_by_request d), '[]'))
        WHEN 'audit_list' THEN jsonb_build_object('ok', true, 'log', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY seq DESC) FROM (SELECT * FROM ta.audit_log ORDER BY seq DESC LIMIT 500) a), '[]'))
        WHEN 'metrics' THEN jsonb_build_object('ok', true, 'm', ta.metrics())
        WHEN 'privacy_list' THEN jsonb_build_object('ok', true, 'list', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY created_at DESC) FROM ta.privacy_requests x), '[]'))
        WHEN 'reviewer_privacy_log' THEN jsonb_build_object('ok', true, 'log', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM api.v_reviewer_privacy x), '[]'))
        ELSE jsonb_build_object('ok', true, 'chain', ta.verify_audit_chain()) END;

    WHEN 'user_create', 'user_import', 'user_reset_pin' THEN
      IF u->>'role' NOT IN ('OWNER','EKSEKUTOR') THEN PERFORM ta.deny(403, 'Hanya Owner / Eksekutor yang dapat mengelola akun.'); END IF;
      IF v_action = 'user_create' THEN
        r := jsonb_build_object('ok', true, 'created', jsonb_build_array(ta.create_user(u, p->>'user_id', p->>'name', 'dibuat manual')));
      ELSIF v_action = 'user_import' THEN
        -- Semua-atau-tidak-sama-sekali: bila ada satu baris bermasalah, tidak ada akun yang dibuat.
        IF jsonb_typeof(p->'rows') <> 'array' OR jsonb_array_length(p->'rows') = 0 THEN PERFORM ta.deny(422, 'File tidak berisi baris akun.'); END IF;
        IF jsonb_array_length(p->'rows') > 200 THEN PERFORM ta.deny(422, 'Maksimal 200 akun per impor.'); END IF;
        SELECT coalesce(jsonb_agg(jsonb_build_object('row', n, 'id', id, 'msg', msg) ORDER BY n), '[]') INTO r FROM (
          SELECT n, id, coalesce(ta.user_id_problem(id),
                   CASE WHEN length(nm) < 2 OR length(nm) > 60 THEN 'Nama wajib, 2–60 karakter.' END,
                   CASE WHEN count(*) OVER (PARTITION BY id) > 1 THEN 'ID muncul lebih dari sekali di file.' END,
                   CASE WHEN EXISTS (SELECT 1 FROM ta.users x WHERE x.id = q.id) THEN 'ID sudah dipakai.' END) AS msg
          FROM (SELECT n::int, lower(btrim(coalesce(e->>'id', ''))) AS id, btrim(coalesce(e->>'name', '')) AS nm
                FROM jsonb_array_elements(p->'rows') WITH ORDINALITY AS z(e, n)) q) w
        WHERE msg IS NOT NULL;
        IF jsonb_array_length(r) > 0 THEN
          PERFORM ta.audit(u->>'id', u->>'role', 'IMPOR_AKUN_DITOLAK', '-', NULL, NULL, NULL, jsonb_array_length(r) || ' baris bermasalah dari ' || jsonb_array_length(p->'rows'));
          RETURN jsonb_build_object('ok', false, 'code', 422, 'msg', jsonb_array_length(r) || ' baris bermasalah — tidak ada akun yang dibuat.', 'errors', r);
        END IF;
        r := jsonb_build_object('ok', true, 'created', (SELECT jsonb_agg(ta.create_user(u, e->>'id', e->>'name', 'impor CSV') ORDER BY n)
                                                       FROM jsonb_array_elements(p->'rows') WITH ORDINALITY AS z(e, n)));
      ELSE -- user_reset_pin
        v_id := lower(btrim(coalesce(p->>'user_id', '')));
        IF v_id = u->>'id' THEN PERFORM ta.deny(403, 'PIN sendiri diganti lewat "Ganti PIN", bukan reset.'); END IF;
        IF NOT EXISTS (SELECT 1 FROM ta.users WHERE id = v_id AND role = 'TA') THEN PERFORM ta.deny(404, 'Akun TA tidak ditemukan.'); END IF;
        v_msg := ta.gen_pin();
        UPDATE ta.users SET pin_hash = crypt(v_msg, gen_salt('bf')), must_change_pin = true, failed_pins = 0, locked_until = NULL WHERE id = v_id;
        UPDATE ta.auth_tokens SET active = false, end_reason = 'PIN direset oleh Owner/Eksekutor. Login dengan PIN baru.' WHERE user_id = v_id AND active;
        PERFORM ta.audit(u->>'id', u->>'role', 'PIN_DIRESET', v_id, NULL, NULL, NULL, 'kunci dibuka · sesi login aktif diakhiri · wajib ganti PIN');
        r := jsonb_build_object('ok', true, 'id', v_id, 'pin', v_msg);
      END IF;

    WHEN 'archive', 'admin_soft_delete', 'set_deal_owner', 'set_user_active', 'privacy_create', 'privacy_approve', 'privacy_execute' THEN
      IF u->>'role' NOT IN ('OWNER','EKSEKUTOR') THEN PERFORM ta.deny(403, 'Hanya Owner / Eksekutor yang dapat melakukan ini.'); END IF;
      v_id := p->>'session_id';
      IF v_action = 'archive' THEN
        IF btrim(coalesce(p->>'reason', '')) = '' THEN PERFORM ta.deny(422, 'Alasan wajib.'); END IF;
        UPDATE ta.sessions SET archived_at = now(), archived_by = u->>'id', archived_reason = p->>'reason' WHERE id = v_id AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM ta.deny(409, 'Tidak ditemukan atau sudah diarsipkan.'); END IF;
        PERFORM ta.audit(u->>'id', u->>'role', 'ARSIP', v_id, NULL, 'ARCHIVED', p->>'reason');
      ELSIF v_action = 'admin_soft_delete' THEN
        IF (ta.active_version(v_id)).state IN ('SIGNED','SUPERSEDED') THEN PERFORM ta.deny(403, 'Untuk Signed gunakan Arsipkan.'); END IF;
        UPDATE ta.sessions SET deleted_at = now(), deleted_by = u->>'id', deleted_reason = p->>'reason' WHERE id = v_id AND deleted_at IS NULL;
        IF NOT FOUND THEN PERFORM ta.deny(409, 'Tidak ditemukan atau sudah dibatalkan.'); END IF;
        PERFORM ta.audit(u->>'id', u->>'role', 'SOFT_DELETE', v_id, NULL, 'DIBATALKAN', p->>'reason');
      ELSIF v_action = 'set_deal_owner' THEN
        SELECT deal_owner INTO v_msg FROM ta.sessions WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN PERFORM ta.deny(404, 'Tidak ditemukan.'); END IF;
        UPDATE ta.sessions SET deal_owner = p->>'deal_owner' WHERE id = v_id;
        PERFORM ta.audit(u->>'id', u->>'role', 'DEAL_OWNER_DIUBAH', v_id, v_msg, p->>'deal_owner');
      ELSIF v_action = 'set_user_active' THEN
        IF NOT EXISTS (SELECT 1 FROM ta.users WHERE id = p->>'user_id' AND role = 'TA') THEN PERFORM ta.deny(404, 'Akun TA tidak ditemukan.'); END IF;
        UPDATE ta.users SET active = (p->>'active')::boolean WHERE id = p->>'user_id';
        IF NOT (p->>'active')::boolean THEN
          UPDATE ta.auth_tokens SET active = false, end_reason = 'Akun dinonaktifkan oleh Owner/Eksekutor' WHERE user_id = p->>'user_id' AND active;
        END IF;
        PERFORM ta.audit(u->>'id', u->>'role', CASE WHEN (p->>'active')::boolean THEN 'AKUN_DIAKTIFKAN' ELSE 'AKUN_DINONAKTIFKAN' END, p->>'user_id');
      ELSIF v_action = 'privacy_create' THEN
        IF NOT EXISTS (SELECT 1 FROM ta.sessions WHERE id = v_id) THEN PERFORM ta.deny(404, 'Record tidak ditemukan'); END IF;
        IF btrim(coalesce(p->>'reason', '')) = '' THEN PERFORM ta.deny(422, 'Isi permintaan wajib.'); END IF;
        v_id := 'PR-' || lpad(((SELECT count(*) FROM ta.privacy_requests) + 1)::text, 3, '0');
        INSERT INTO ta.privacy_requests(id, session_id, type, channel, request_date, reason, created_by)
        VALUES (v_id, p->>'session_id', (p->>'type')::ta.privacy_type, p->>'channel', coalesce((p->>'request_date')::date, current_date), p->>'reason', u->>'id');
        PERFORM ta.audit(u->>'id', u->>'role', 'PRIVASI_PERMINTAAN_DICATAT', p->>'session_id', NULL, NULL, p->>'reason', v_id || ' · ' || (p->>'type') || ' · kanal ' || coalesce(p->>'channel', '-'));
        r := jsonb_build_object('ok', true, 'id', v_id);
      ELSIF v_action = 'privacy_approve' THEN
        IF u->>'role' = 'OWNER' THEN
          UPDATE ta.privacy_requests SET owner_approved_at = now(), owner_approved_by = u->>'id' WHERE id = p->>'request_id' AND status = 'menunggu';
        ELSE
          UPDATE ta.privacy_requests SET eksekutor_auth_at = now(), eksekutor_auth_by = u->>'id' WHERE id = p->>'request_id' AND status = 'menunggu';
        END IF;
        IF NOT FOUND THEN PERFORM ta.deny(404, 'Permintaan tidak ditemukan / sudah dieksekusi.'); END IF;
        PERFORM ta.audit(u->>'id', u->>'role', 'PRIVASI_APPROVAL', (SELECT session_id FROM ta.privacy_requests WHERE id = p->>'request_id'), NULL, NULL, NULL, p->>'request_id');
      ELSIF v_action = 'privacy_execute' THEN
        SELECT * INTO pr FROM ta.privacy_requests WHERE id = p->>'request_id' FOR UPDATE;
        IF NOT FOUND THEN PERFORM ta.deny(404, 'Permintaan tidak ditemukan.'); END IF;
        IF pr.status = 'dieksekusi' THEN PERFORM ta.deny(409, 'Sudah dieksekusi.'); END IF;
        IF u->>'role' <> 'EKSEKUTOR' THEN PERFORM ta.deny(403, 'Eksekusi hanya oleh Eksekutor (A4 §3.2).'); END IF;
        IF pr.type = 'hard_delete_personal' AND pr.owner_approved_at IS NULL THEN PERFORM ta.deny(403, 'Ditolak: hard delete data pribadi butuh approval Owner (A4 §4.1).'); END IF;
        IF pr.type = 'hard_delete_record' AND (pr.owner_approved_at IS NULL OR pr.eksekutor_auth_at IS NULL) THEN
          PERFORM ta.deny(403, 'Ditolak: hard delete seluruh record butuh dua otorisasi (Owner + Eksekutor) (A4 §4.1).');
        END IF;
        r := ta.exec_privacy(u, pr);
      END IF;
      r := coalesce(r, jsonb_build_object('ok', true));
    ELSE
      PERFORM ta.deny(400, 'Aksi tidak dikenal: ' || coalesce(v_action, '(kosong)'));
    END CASE;
    RETURN r;
  EXCEPTION WHEN raise_exception OR check_violation OR foreign_key_violation OR unique_violation OR not_null_violation OR invalid_text_representation THEN
    -- Seluruh perubahan aksi dibatalkan; penolakan dicatat di audit log (di luar sub-transaksi yang gagal).
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_hint = PG_EXCEPTION_HINT;
    v_code := CASE WHEN v_hint LIKE 'DENY:%' THEN substr(v_hint, 6)::int WHEN v_msg LIKE 'SIGNED_IMMUTABLE%' OR v_msg LIKE 'AUDIT_APPEND_ONLY%' THEN 403 ELSE 422 END;
    PERFORM ta.audit(u->>'id', u->>'role', 'DITOLAK', coalesce(p#>>'{op,sessionId}', p->>'session_id', '-'), NULL, NULL, NULL,
                     coalesce(p#>>'{op,type}', v_action) || ': ' || v_msg, u->>'device');
    RETURN ta.err(v_code, v_msg);
  END;
END $$;

COMMIT;
