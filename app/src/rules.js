/* rules.js — aturan bersama (dipakai tablet DAN server simulasi)
   Validasi Wajib dibuat sebagai satu modul terpisah (C2 PL-08).
   Server tetap memvalidasi ulang: aturan tidak hanya di UI.            */
'use strict';

const Rules = {
  sectionsFor(flow) { return HEADER_SECTIONS.concat(flow ? FLOW_SECTIONS[flow] || [] : []); },
  fieldsFor(flow) {
    const seen = new Set(), out = [];
    for (const s of this.sectionsFor(flow)) for (const k of s.fields) if (!seen.has(k)) { seen.add(k); out.push(k); }
    if (flow === '4' && !seen.has('u2')) out.push('u2'); // Field Universal berlaku di semua flow
    return out;
  },
  isRequired(k) { return F[k].req !== 'P'; },

  /** nilai field (field sesi-level diambil dari session) */
  value(k, session, data) {
    switch (k) {
      case 'h_session': return session.id;
      case 'h_datetime': return session.createdAt;
      case 'h_ta': return session.createdBy;
      case 'h_dealowner': return session.dealOwner;
      case 'u2': return data.u1 ? (100 - parseInt(data.u1, 10)) + '%' : '';
      default: return data[k];
    }
  },
  filled(k, session, data) {
    const v = this.value(k, session, data), t = F[k].type;
    if (t === 'who') return Number(v) > 0;
    if (t === 'challenge') return !!v;                 // Challenge ID wajib; elaborasi bebas
    if (t === 'slider') return typeof v === 'number';
    if (t === 'number') return v !== '' && v != null && !isNaN(Number(v)) && Number(v) > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (t === 'country' && v === 'Lainnya') return false; // "Lainnya" harus diikuti teks
    return v != null && String(v).trim() !== '';
  },
  /** daftar field Wajib yang kosong → dipakai saat promote */
  missingRequired(session, data) {
    const flow = session.flow;
    const out = [];
    for (const s of this.sectionsFor(flow)) for (const k of s.fields) {
      if (this.isRequired(k) && !this.filled(k, session, data) && !out.some(o => o.k === k))
        out.push({ k, section: s.id, sectionTitle: s.title, label: F[k].label, n: F[k].n });
    }
    if (!flow) out.push({ k: 'h_flow', section: 'hdr2', sectionTitle: 'Common Header', label: 'Flow', n: 10 });
    return out;
  },
  requiredStats(session, data) {
    const ks = this.fieldsFor(session.flow).filter(k => this.isRequired(k));
    const done = ks.filter(k => this.filled(k, session, data)).length;
    return { done, total: ks.length + (session.flow ? 0 : 1) };
  },
  sectionStats(sec, session, data) {
    let w = 0, p = 0, wd = 0;
    for (const k of sec.fields) {
      if (this.isRequired(k)) { w++; if (this.filled(k, session, data)) wd++; } else p++;
    }
    return { w, p, wd };
  },
  stage1Complete(session, data) {
    return FLOW_SECTIONS['4'][0].fields.every(k => this.filled(k, session, data));
  },
  /** Flow terkunci setelah isian pertama tersimpan (C1 §5 no. 5) */
  flowLocked(session, data) {
    if (!session.flow) return false;
    const ignore = new Set(['h_flow', 'h_payee']);
    return Object.keys(data || {}).some(k => !ignore.has(k) && !k.endsWith('__lainnya') && !k.endsWith('_manual') &&
      data[k] != null && data[k] !== '' && !(Array.isArray(data[k]) && !data[k].length));
  },

  // ---------- versi & state ----------
  liveVersions(versions) { return versions.filter(v => !v.deleted); },
  activeVersion(versions) {
    const live = this.liveVersions(versions).filter(v => v.state !== 'SUPERSEDED');
    return live.sort((a, b) => b.no - a.no)[0] || null;
  },
  currentSigned(versions) { return this.liveVersions(versions).filter(v => v.state === 'SIGNED').sort((a, b) => b.no - a.no)[0] || null; },
  hasSigned(versions) { return versions.some(v => v.state === 'SIGNED' || v.state === 'SUPERSEDED'); },
  /** status tampilan sesi */
  sessionState(session, versions) {
    if (session.deleted) return 'DELETED';
    if (session.archived) return 'ARCHIVED';
    const a = this.activeVersion(versions);
    return a ? a.state : 'DRAFT';
  },

  // ---------- permission (A1 Section 3) ----------
  can(user, action, session, versions) {
    const role = user.role, own = session && session.createdBy === user.id;
    const a = session ? this.activeVersion(versions) : null;
    const st = a ? a.state : null;
    const reason = msg => ({ ok: false, msg });
    if (role === 'REVIEWER') return reason('Reviewer hanya melihat (A1 §3).');
    if (session && session.deleted && action !== 'view') return reason('Sesi sudah dibatalkan (soft delete).');
    switch (action) {
      case 'edit':
        if (role !== 'TA' || !own) return reason('Hanya TA pemilik sesi yang mengisi form.');
        if (session.archived) return reason('Record sudah diarsipkan.');
        if (st !== 'DRAFT') return reason(`Versi aktif berstatus ${STATE[st]}. Isi tidak bisa diubah — buat revisi (versi baru).`);
        return { ok: true };
      case 'promote':
        if (role !== 'TA' || !own) return reason('Draft → Final Candidate hanya dipicu TA pemilik sesi (C1 §5 no. 1).');
        if (st !== 'DRAFT') return reason('Hanya Draft yang bisa dinaikkan ke Final Candidate.');
        return { ok: true };
      case 'sign':
        if (role !== 'TA' || !own) return reason('Persetujuan client dilakukan di tablet TA pemilik sesi.');
        if (st !== 'FC') return reason('Hanya Final Candidate yang bisa ditandatangani.');
        return { ok: true };
      case 'revise':
        if (role !== 'TA' || !own) return reason('Revisi dibuat oleh TA pemilik sesi.');
        if (session.archived) return reason('Record sudah diarsipkan.');
        return { ok: true };
      case 'softDelete':
        if (role === 'TA') {
          if (!own) return reason('Bukan sesi Anda.');
          if (st === 'SIGNED' || st === 'SUPERSEDED') return reason('Signed/Superseded tidak bisa dihapus TA. Gunakan Flag/request archive (A1 §3).');
          return { ok: true };
        }
        if (st === 'SIGNED' || st === 'SUPERSEDED') return reason('Untuk Signed gunakan Arsipkan.');
        return { ok: true }; // Owner/Eksekutor: Draft & FC "bisa semua + log"
      case 'flag':
        if (role !== 'TA' || !own) return reason('Flag/request archive diajukan TA pemilik sesi.');
        if (!this.hasSigned(versions)) return reason('Flag hanya untuk record yang sudah Signed. Draft/FC bisa dibatalkan langsung.');
        if (session.flag) return reason('Record sudah di-flag.');
        return { ok: true };
      case 'hide': return role === 'TA' && own ? { ok: true } : reason('Hide from my list hanya untuk TA pemilik.');
      case 'archive':
        if (role !== 'OWNER' && role !== 'EKSEKUTOR') return reason('Arsip hanya oleh Owner/Eksekutor (A1 §3).');
        if (session.archived) return reason('Sudah diarsipkan.');
        return { ok: true };
      case 'dealOwner':
        if (role !== 'OWNER' && role !== 'EKSEKUTOR') return reason('Setelah sesi dibuat, hanya Owner dan Eksekutor yang dapat mengubah Deal Owner (C1 §5 no. 7).');
        return { ok: true };
      default: return reason('Aksi tidak dikenal.');
    }
  },

  // ---------- akun (sama dengan ta.pin_problem / ta.user_id_problem di Postgres) ----------
  pinProblem(p) {
    p = String(p || '');
    if (!/^[0-9]{6}$/.test(p)) return 'PIN harus 6 angka.';
    if (/^(.)\1{5}$/.test(p)) return 'PIN tidak boleh angka yang sama semua.';
    if (['012345', '123456', '234567', '345678', '456789', '987654', '876543', '765432', '654321', '543210'].includes(p)) return 'PIN tidak boleh angka berurutan.';
    return null;
  },
  userIdProblem(id) {
    return /^[a-z0-9][a-z0-9._-]{1,31}$/.test(id || '') ? null : 'ID harus 2–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah, diawali huruf/angka.';
  },
  genPin() {
    const a = new Uint32Array(1);
    for (;;) { crypto.getRandomValues(a); const p = String(a[0] % 1000000).padStart(6, '0'); if (!Rules.pinProblem(p)) return p; }
  },
  /** CSV → [{id, name}]. Kolom: ID, Nama. Pemisah koma atau titik koma (Excel versi Indonesia), tanda kutip didukung, baris judul opsional. */
  parseUsersCsv(text) {
    const src = String(text || '').replace(/^﻿/, '');
    const first = (src.split(/\r?\n/).find(l => l.trim()) || '');
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const rows = [];
    for (const line of src.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cells = []; let cur = '', q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === sep) { cells.push(cur); cur = ''; }
        else cur += ch;
      }
      cells.push(cur);
      rows.push({ id: (cells[0] || '').trim(), name: (cells[1] || '').trim() });
    }
    if (rows.length && /^(id|id pengguna|user ?id)$/i.test(rows[0].id)) rows.shift();
    return rows;
  },
};
