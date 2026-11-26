SET client_encoding = 'UTF8';  -- wajib: file ini UTF-8 (penting di Windows)
-- =====================================================================
-- TA App — DB PBC (Postgres 16) — DRAFT B2 Data Model & DB Schema
-- Sumber: B1 v0.8, B1A v0.4, B1B v0.3, B1C v0.3, A1 §3/§6, A4, C1 §5.
-- Jalankan berurutan: 01_schema → 02_reference_data → 03_api → 04_views
-- Uji di STAGING dengan data contoh fiktif dulu (A1 §7, A0 §4).
-- =====================================================================
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- crypt() untuk hash PIN
CREATE SCHEMA IF NOT EXISTS ta;            -- data
CREATE SCHEMA IF NOT EXISTS api;           -- fungsi yang dipanggil N8N

SET search_path = ta, public;

-- ---------- enum ----------
CREATE TYPE ta.user_role     AS ENUM ('TA', 'OWNER', 'EKSEKUTOR', 'REVIEWER');
CREATE TYPE ta.version_state AS ENUM ('DRAFT', 'FC', 'SIGNED', 'SUPERSEDED');
CREATE TYPE ta.privacy_type  AS ENUM ('soft_archive', 'hard_delete_personal', 'hard_delete_record');
CREATE TYPE ta.data_class    AS ENUM ('INTERNAL', 'DATA_PERUSAHAAN', 'DATA_PRIBADI', 'CASE_BY_CASE');

-- ---------- pengguna & login ----------
CREATE TABLE ta.users (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  role        ta.user_role NOT NULL,
  pin_hash    text NOT NULL,                       -- crypt(pin, gen_salt('bf'))
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  must_change_pin boolean NOT NULL DEFAULT false,   -- akun baru / PIN direset: wajib ganti PIN saat login pertama
  failed_pins int NOT NULL DEFAULT 0,               -- PIN salah berturut-turut (5× → terkunci 15 menit)
  locked_until timestamptz,
  created_by  text,
  CONSTRAINT users_id_format CHECK (id ~ '^[a-z0-9][a-z0-9._-]{1,31}$')
);

-- Satu akun aktif di satu tablet (C1 §5 no. 6): dijaga di api.login + unique index di bawah.
CREATE TABLE ta.auth_tokens (
  token_hash  text PRIMARY KEY,                    -- sha256 token; token mentah hanya ada di tablet
  user_id     text NOT NULL REFERENCES ta.users(id),
  device_id   text NOT NULL,
  issued_at   timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  end_reason  text
);
CREATE UNIQUE INDEX one_active_token_per_user ON ta.auth_tokens(user_id) WHERE active;

-- ---------- referensi (statis, B1A/B1B/B1C + definisi field B1) ----------
CREATE TABLE ta.lib_challenge (            -- B1A
  id text PRIMARY KEY CHECK (id ~ '^C-\d\d$'),
  name text NOT NULL, grp text NOT NULL, description text, learning_theme text, discovery_prompt text,
  signals jsonb NOT NULL DEFAULT '[]', examples jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE ta.lib_archetype (            -- B1B (kode Travel Style BC)
  id text PRIMARY KEY CHECK (id IN ('WJ','CD','NA','RE','FD','CJ')),
  name text NOT NULL, description text, signals jsonb NOT NULL DEFAULT '[]', five_pillars text,
  discovery_prompt text, experience_nodes jsonb NOT NULL DEFAULT '[]', combos text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE ta.lib_event (                -- B1C bagian 1 (Flow 1)
  id text PRIMARY KEY CHECK (id ~ '^E-\d\d$'),
  name text NOT NULL, description text, signals jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE ta.lib_program (              -- B1C bagian 2 (Flow 2)
  id text PRIMARY KEY CHECK (id ~ '^P-\d\d$'),
  name text NOT NULL, description text, signals jsonb NOT NULL DEFAULT '[]', leader_profile text
);
CREATE TABLE ta.lib_program_challenge (    -- Cross-related B1A Mapping
  program_id text REFERENCES ta.lib_program(id), challenge_id text REFERENCES ta.lib_challenge(id),
  PRIMARY KEY (program_id, challenge_id)
);

-- Definisi field B1: dipakai untuk validasi Wajib (B1 §9.3) dan klasifikasi A4 (B1 §2).
-- flow = 'H' (Common Header), 'U' (Field Universal), '1'..'4'
CREATE TABLE ta.field_def (
  key        text NOT NULL,
  flow       text NOT NULL CHECK (flow IN ('H','U','1','2','3','4')),
  no         text NOT NULL,                      -- nomor di tabel B1
  label      text NOT NULL,
  req        char(1) NOT NULL CHECK (req IN ('W','P','A')),   -- A = auto, dihitung Wajib
  input_type text NOT NULL,
  lib        text,                               -- 'challenge'|'archetype'|'event'|'program'
  options    jsonb,                              -- nilai dropdown (null = bebas / dari library)
  data_class ta.data_class NOT NULL,
  stage      int,                                -- Flow 4: tahap 1/2/3
  session_level boolean NOT NULL DEFAULT false,  -- disimpan di kolom sessions, bukan di data
  PRIMARY KEY (flow, key)
);

-- ---------- sesi discovery ----------
CREATE TABLE ta.sessions (
  id           text PRIMARY KEY CHECK (id ~ '^DS-\d{8}-[A-Z0-9]{4,}$'),
  flow         char(1) CHECK (flow IN ('1','2','3','4')),   -- terkunci setelah isian pertama (C1 §5 no. 5)
  created_by   text NOT NULL REFERENCES ta.users(id),       -- Header #3 TA
  created_at   timestamptz NOT NULL DEFAULT now(),          -- Header #2
  deal_owner   text NOT NULL REFERENCES ta.users(id),       -- Header #4 (ubah: Owner/Eksekutor)
  active_days  date[] NOT NULL DEFAULT '{}',                -- untuk metrik resume
  deleted_at   timestamptz, deleted_by text REFERENCES ta.users(id), deleted_reason text,    -- soft delete (Draft/FC)
  archived_at  timestamptz, archived_by text REFERENCES ta.users(id), archived_reason text, archived_request text, -- soft archive
  flag_at      timestamptz, flag_by text REFERENCES ta.users(id), flag_reason text,          -- flag/request archive (TA)
  personal_deleted_at timestamptz, personal_deleted_request text
);
CREATE TABLE ta.session_hidden (           -- Hide from my list: status record tidak berubah
  session_id text REFERENCES ta.sessions(id) ON DELETE CASCADE,
  user_id    text REFERENCES ta.users(id),
  hidden_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id)
);

-- Setiap versi = snapshot isian. Versi lama tidak pernah ditimpa (A1 Fase 3).
CREATE TABLE ta.versions (
  id            text PRIMARY KEY,
  session_id    text NOT NULL REFERENCES ta.sessions(id) ON DELETE CASCADE,
  no            int  NOT NULL CHECK (no >= 1),
  state         ta.version_state NOT NULL DEFAULT 'DRAFT',
  data          jsonb NOT NULL DEFAULT '{}',     -- isian field (library disimpan sebagai ID, TC-F4)
  rev           int  NOT NULL DEFAULT 1,
  based_on      int,
  note          text,
  last_device   text,
  created_at    timestamptz NOT NULL DEFAULT now(), created_by text REFERENCES ta.users(id),
  updated_at    timestamptz NOT NULL DEFAULT now(), updated_by text REFERENCES ta.users(id),
  promoted_at   timestamptz,
  signed_at     timestamptz,
  content_hash  text,
  superseded_at timestamptz, superseded_by int,
  deleted_at    timestamptz, deleted_reason text,   -- revisi yang dibatalkan TA
  UNIQUE (session_id, no)
);
CREATE INDEX ON ta.versions(session_id);

-- Signed immutable (C1 §5 no. 4): isi versi SIGNED/SUPERSEDED tidak bisa diubah oleh siapa pun.
CREATE FUNCTION ta.guard_signed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state IN ('SIGNED','SUPERSEDED') THEN
    IF NEW.data IS DISTINCT FROM OLD.data OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
       OR NEW.signed_at IS DISTINCT FROM OLD.signed_at OR NEW.no <> OLD.no THEN
      RAISE EXCEPTION 'SIGNED_IMMUTABLE: isi versi % tidak dapat diubah', OLD.state USING ERRCODE = 'P0001';
    END IF;
    IF OLD.state = 'SUPERSEDED' AND NEW.state <> 'SUPERSEDED' THEN
      RAISE EXCEPTION 'SIGNED_IMMUTABLE: Superseded tidak bisa kembali' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.state = 'SIGNED' AND NEW.state NOT IN ('SIGNED','SUPERSEDED') THEN
      RAISE EXCEPTION 'SIGNED_IMMUTABLE: Signed hanya bisa menjadi Superseded' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER versions_guard_signed BEFORE UPDATE ON ta.versions FOR EACH ROW EXECUTE FUNCTION ta.guard_signed();

-- ---------- persetujuan klik client (Review Owner 26 Nov 2026 §3a — menggantikan tanda tangan) ----------
-- Teks consent bisa diganti TANPA mengubah kode: tambah baris versi baru, lalu jadikan aktif (README → Teks consent).
-- Teks yang sudah dipakai tidak bisa diubah (trigger) — perubahan selalu = versi baru, supaya setiap persetujuan
-- bisa dibuktikan dengan teks persis yang dibaca client.
CREATE TABLE ta.consent_texts (
  version     text PRIMARY KEY,
  title       text NOT NULL,
  statements  jsonb NOT NULL CHECK (jsonb_typeof(statements) = 'array' AND jsonb_array_length(statements) BETWEEN 1 AND 10),
  footnote    text,
  active      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX consent_texts_one_active ON ta.consent_texts (active) WHERE active;
CREATE FUNCTION ta.guard_consent_text() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.version, NEW.title, NEW.statements, NEW.footnote) IS DISTINCT FROM (OLD.version, OLD.title, OLD.statements, OLD.footnote) THEN
    RAISE EXCEPTION 'CONSENT_TEXT_IMMUTABLE: teks consent % tidak bisa diubah. Buat versi baru lalu aktifkan.', OLD.version;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER consent_texts_guard BEFORE UPDATE ON ta.consent_texts FOR EACH ROW EXECUTE FUNCTION ta.guard_consent_text();

INSERT INTO ta.consent_texts (version, title, statements, footnote, active) VALUES ('CONSENT-v1.0', 'Persetujuan client', jsonb_build_array(
  'Saya sudah membaca ringkasan hasil diskusi ini, dan isinya sesuai dengan yang saya sampaikan.',
  'Saya setuju BaliConnect menggunakan ringkasan ini, beserta nama, jabatan, dan kontak saya, untuk merancang journey dan menyusun proposal.',
  'Saya mengerti bahwa ini bukan dan tidak dapat diartikan sebagai kontrak dan/atau konfirmasi pembelian.'),
  'Data disimpan 2 tahun sejak kontak terakhir dan bisa dihapus atas permintaan Client', true);

-- Satu persetujuan per versi Signed: waktu, versi teks, ID sesi, TA yang bertugas (§3a). Tidak ada nama/gambar client.
CREATE TABLE ta.consents (
  version_id         text PRIMARY KEY REFERENCES ta.versions(id) ON DELETE CASCADE,
  session_id         text NOT NULL REFERENCES ta.sessions(id) ON DELETE CASCADE,
  consent_version    text NOT NULL REFERENCES ta.consent_texts(version),
  ta_id              text NOT NULL REFERENCES ta.users(id),
  device_id          text NOT NULL,
  accepted_at        timestamptz NOT NULL DEFAULT now(),   -- waktu server menerima
  accepted_at_device timestamptz,                          -- waktu OK ditekan di tablet (bisa lebih awal bila WiFi putus)
  content_hash       text NOT NULL                         -- sha256 isi versi + versi consent
);

-- ---------- versi final untuk Head Office (satu record per sesi-versi, TC-G5c) ----------
CREATE TABLE ta.discovery_final (
  session_id      text NOT NULL REFERENCES ta.sessions(id) ON DELETE CASCADE,
  version_no      int  NOT NULL,
  flow            char(1) NOT NULL,
  deal_name       text,
  ta_id           text NOT NULL,
  deal_owner      text NOT NULL,
  data            jsonb NOT NULL,
  content_hash    text NOT NULL,
  consent_version text NOT NULL,
  signed_at       timestamptz NOT NULL,
  stored_at       timestamptz NOT NULL DEFAULT now(),
  feed            text NOT NULL,                  -- Journey Composer / tim ops / tim B2C (B1 §11)
  PRIMARY KEY (session_id, version_no)
);

-- ---------- idempotency (TC-G5a/c) ----------
CREATE TABLE ta.processed_requests (
  key        text PRIMARY KEY,
  user_id    text NOT NULL,
  op_type    text NOT NULL,
  session_id text,
  result     jsonb NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);

-- ---------- audit log: append-only, rantai hash (A4 §4.3, §8; TC-A1/A2) ----------
CREATE TABLE ta.audit_log (
  seq        bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor      text NOT NULL,
  role       text NOT NULL,
  action     text NOT NULL,
  entity     text NOT NULL,
  from_state text,
  to_state   text,
  reason     text,
  detail     text,
  device_id  text,
  prev_hash  text NOT NULL,
  hash       text NOT NULL
);
CREATE INDEX ON ta.audit_log(entity);
CREATE INDEX ON ta.audit_log(action);

CREATE FUNCTION ta.audit_block() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_APPEND_ONLY: audit_log tidak bisa diubah atau dihapus (%)', TG_OP USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON ta.audit_log FOR EACH ROW EXECUTE FUNCTION ta.audit_block();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON ta.audit_log FOR EACH STATEMENT EXECUTE FUNCTION ta.audit_block();

-- ---------- privasi A4 ----------
CREATE TABLE ta.privacy_requests (
  id            text PRIMARY KEY,                    -- PR-001
  session_id    text NOT NULL,                       -- tanpa FK: record bisa dihapus seluruhnya
  type          ta.privacy_type NOT NULL,
  channel       text,
  request_date  date,
  reason        text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL REFERENCES ta.users(id),
  owner_approved_at timestamptz, owner_approved_by text REFERENCES ta.users(id),
  eksekutor_auth_at timestamptz, eksekutor_auth_by text REFERENCES ta.users(id),
  executed_at   timestamptz, executed_by text REFERENCES ta.users(id),
  status        text NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','dieksekusi'))
);
-- Metadata minimum record yang dihapus seluruhnya (A4 §4.3, §6) — kategori metrik terpisah
CREATE TABLE ta.deleted_by_request (
  session_id    text PRIMARY KEY,
  created_at    timestamptz NOT NULL,
  deleted_at    timestamptz NOT NULL DEFAULT now(),
  final_state   text NOT NULL,
  version_count int NOT NULL,
  request_id    text NOT NULL REFERENCES ta.privacy_requests(id)
);

COMMIT;
