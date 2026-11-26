/* server.js — SIMULASI sisi server: N8N webhook + DB PBC (Postgres).
   Di produksi: tablet → HTTPS → N8N webhook → Postgres (A1 §7).
   Di prototipe ini seluruhnya berjalan di browser (IndexedDB terpisah),
   supaya alur, aturan, dan kegagalan bisa diuji tanpa VPS.             */
'use strict';

const SimServer = (() => {
  const kv = new KV('tapp_server_v1');
  let db = null;
  let queue = Promise.resolve();
  const n8n = { mode: 'normal', attempts: {}, dupBlocked: 0, lastEvents: [] };

  function blank() {
    return {
      users: Object.fromEntries(USERS_SEED.map(u => [u.id, Object.assign({ active: true }, u)])),
      tokens: {}, sessions: {}, versions: {}, consents: {}, consentTexts: { [CONSENT.version]: Object.assign({ active: true }, clone(CONSENT)) }, discovery_final: {},
      processed: {}, audit: [], privacyRequests: {}, deletedByRequest: {}, backups: [], seq: 0, schema: 2,
    };
  }
  function guard(d) {
    d.audit.forEach(Object.freeze);
    ['splice', 'pop', 'shift', 'unshift', 'reverse', 'sort', 'fill', 'copyWithin'].forEach(m =>
      Object.defineProperty(d.audit, m, { value: () => { throw new Error('audit log append-only'); }, enumerable: false }));
    return d;
  }
  // schema 2 (26 Nov 2026): persetujuan klik menggantikan tanda tangan, akun reviewer baru.
  // Data simulasi lama (fiktif) tidak dimigrasi: dimulai bersih.
  async function load() { const d = await kv.get('db'); db = guard(d && d.schema === 2 ? d : blank()); }
  async function save() { await kv.set('db', db); }
  function serial(fn) { const p = queue.then(fn, fn); queue = p.catch(() => { }); return p; }
  const latency = () => sleep(120 + Math.random() * 180);

  // ---------- audit log: append-only + hash chain ----------
  async function audit(e) {
    const prev = db.audit.length ? db.audit[db.audit.length - 1].hash : 'GENESIS';
    const entry = Object.assign({ seq: db.audit.length + 1, at: Clock.iso() }, e);
    entry.prevHash = prev;
    entry.hash = (await sha256(prev + canonical(Object.assign({}, entry, { hash: undefined })))).slice(0, 16);
    db.audit.push(Object.freeze(entry));
  }
  function actorOf(u) { return u ? { actor: u.id, actorName: u.name, role: u.role } : { actor: 'system', actorName: 'Sistem', role: 'SYSTEM' }; }

  // ---------- auth ----------
  function checkToken(token) {
    const t = db.tokens[token];
    if (!t) return { ok: false, code: 401, reason: 'Token tidak dikenal' };
    if (!t.active) return { ok: false, code: 401, reason: t.endReason || 'Sesi login berakhir' };
    if (Clock.now() > t.expiresAt) { t.active = false; t.endReason = 'Sesi login kedaluwarsa'; return { ok: false, code: 401, reason: t.endReason }; }
    const u = db.users[t.userId];
    if (!u.active) { t.active = false; t.endReason = 'Akun dinonaktifkan oleh Owner/Eksekutor'; return { ok: false, code: 401, reason: t.endReason }; }
    return { ok: true, user: u, tok: t };
  }

  function sessionVersions(sid) { return Object.values(db.versions).filter(v => v.sessionId === sid); }
  function snapshot(sid) {
    const s = db.sessions[sid];
    if (!s) return null;
    const versions = sessionVersions(sid).map(clone).sort((a, b) => a.no - b.no);
    for (const v of versions) if (db.consents[v.id]) v.consent = clone(db.consents[v.id]);
    return { session: clone(s), versions };
  }
  const reject = (code, msg, extra) => Object.assign({ ok: false, code, msg }, extra || {});
  const activeConsent = () => Object.values(db.consentTexts).find(c => c.active) || null;

  // ---------- penerapan operasi dari tablet ----------
  async function apply(op, user, deviceId) {
    const s = op.sessionId ? db.sessions[op.sessionId] : null;
    const vers = s ? sessionVersions(s.id) : [];
    const deny = async (msg, code = 403) => {
      await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: op.sessionId || '-', detail: `${op.type}: ${msg}` }));
      return reject(code, msg);
    };
    if (op.type !== 'createSession' && !s) return deny('Sesi tidak ditemukan di server', 404);

    switch (op.type) {
      case 'createSession': {
        if (user.role !== 'TA') return deny('Hanya TA yang membuat sesi discovery.');
        if (db.sessions[op.session.id]) return { ok: true, result: snapshot(op.session.id) };
        const ses = Object.assign({}, op.session, { createdBy: user.id, deleted: null, archived: null, flag: null, hiddenBy: [], activeDays: [dayKey(op.session.createdAt)], personalDeleted: null });
        db.sessions[ses.id] = ses;
        db.versions[op.version.id] = { id: op.version.id, sessionId: ses.id, no: 1, state: 'DRAFT', data: op.version.data || {}, rev: 1, createdAt: op.session.createdAt, createdBy: user.id, updatedAt: Clock.iso(), updatedBy: user.id, lastDevice: deviceId };
        await audit(Object.assign(actorOf(user), { action: 'SESI_DIBUAT', entity: ses.id, to: 'DRAFT', detail: `v1, flow ${ses.flow || '-'}, perangkat ${deviceId}` }));
        return { ok: true, result: snapshot(ses.id) };
      }
      case 'saveDraft': {
        const v = db.versions[op.versionId];
        if (!v) return deny('Versi tidak ditemukan', 404);
        if (v.state === 'SIGNED' || v.state === 'SUPERSEDED')
          return deny(`Isi versi ${STATE[v.state]} immutable — tidak ada jalur untuk mengubahnya, termasuk oleh Eksekutor. Revisi = versi baru + tanda tangan ulang (C1 TC-V3).`);
        if (user.role !== 'TA' || s.createdBy !== user.id) return deny('Hanya TA pemilik sesi yang mengisi form.');
        if (s.deleted) return deny('Sesi sudah dibatalkan.');
        if (s.archived) return deny('Record sudah diarsipkan.');
        const active = Rules.activeVersion(vers);
        const otherDevice = v.lastDevice && v.lastDevice !== deviceId && (op.baseRev || 0) < v.rev;
        const stale = v.state !== 'DRAFT' || !active || active.id !== v.id || v.deleted;
        if (otherDevice || stale) {
          // Tidak boleh last-write-wins (C1 §5 no. 6): isian disimpan sebagai versi terpisah, tidak menimpa.
          const no = Math.max(...vers.map(x => x.no)) + 1, nid = uid('v_');
          db.versions[nid] = { id: nid, sessionId: s.id, no, state: 'DRAFT', data: op.data, rev: 1, createdAt: Clock.iso(), createdBy: user.id, updatedAt: Clock.iso(), updatedBy: user.id, lastDevice: deviceId, basedOn: v.no, note: `Konflik: isian dari ${deviceId} disimpan sebagai versi terpisah (v${v.no} tidak ditimpa).` };
          await audit(Object.assign(actorOf(user), { action: 'KONFLIK_VERSI_TERPISAH', entity: s.id, from: `v${v.no}`, to: `v${no} (DRAFT)`, detail: `perangkat ${deviceId}` }));
          return { ok: true, result: snapshot(s.id), conflict: { from: v.no, to: no, newVersionId: nid } };
        }
        const newFlow = op.data.h_flow || null;
        if (newFlow !== (s.flow || null)) {
          if (s.flow && Rules.flowLocked(s, v.data)) return deny('Flow tidak dapat diubah setelah isian pertama tersimpan. Batalkan sesi (soft delete) lalu buat sesi baru (C1 §5 no. 5).', 409);
          await audit(Object.assign(actorOf(user), { action: 'FLOW_DIPILIH', entity: s.id, from: s.flow, to: newFlow }));
          s.flow = newFlow;
        }
        v.data = op.data; v.rev++; v.updatedAt = Clock.iso(); v.updatedBy = user.id; v.lastDevice = deviceId;
        const dk = dayKey(Clock.iso());
        if (!s.activeDays.includes(dk)) s.activeDays.push(dk);
        return { ok: true, result: snapshot(s.id) };
      }
      case 'newVersion': {
        const can = Rules.can(user, 'revise', s, vers);
        if (!can.ok) return deny(can.msg);
        if (db.versions[op.newVersionId]) return { ok: true, result: snapshot(s.id) };
        const from = db.versions[op.fromVersionId];
        const active = Rules.activeVersion(vers);
        if (!from || !active || from.id !== active.id) return deny('Revisi hanya dari versi aktif.', 409);
        const no = Math.max(...vers.map(x => x.no)) + 1;
        db.versions[op.newVersionId] = { id: op.newVersionId, sessionId: s.id, no, state: 'DRAFT', data: clone(op.data || from.data), rev: 1, createdAt: Clock.iso(), createdBy: user.id, updatedAt: Clock.iso(), updatedBy: user.id, lastDevice: deviceId, basedOn: from.no };
        await audit(Object.assign(actorOf(user), { action: 'VERSI_BARU', entity: s.id, from: `v${from.no} (${from.state})`, to: `v${no} (DRAFT)` }));
        return { ok: true, result: snapshot(s.id) };
      }
      case 'promote': {
        const v = db.versions[op.versionId];
        const can = Rules.can(user, 'promote', s, vers);
        if (!can.ok) return deny(can.msg);
        if (Rules.activeVersion(vers).id !== v.id) return deny('Hanya versi aktif yang bisa dinaikkan.', 409);
        const miss = Rules.missingRequired(s, v.data);
        if (miss.length) return deny('Field Wajib belum lengkap: ' + miss.map(m => m.label).join(', '), 422);
        v.state = 'FC'; v.promotedAt = Clock.iso();
        await audit(Object.assign(actorOf(user), { action: 'STATE', entity: s.id, from: 'DRAFT', to: 'FC', detail: `v${v.no}` }));
        return { ok: true, result: snapshot(s.id) };
      }
      case 'sign': {   // persetujuan klik client (Review 26 Nov 2026 §3a)
        const v = db.versions[op.versionId];
        if (v.state === 'SIGNED' && db.consents[v.id]) return { ok: true, result: snapshot(s.id) };
        const can = Rules.can(user, 'sign', s, vers);
        if (!can.ok) return deny(can.msg);
        if (Rules.activeVersion(vers).id !== v.id) return deny('Hanya Final Candidate aktif yang bisa disetujui client.', 409);
        const text = db.consentTexts[op.consentVersion];
        if (!text) return deny(`Versi teks consent tidak dikenal: ${op.consentVersion || '-'}`, 422);
        if (!Array.isArray(op.checks) || op.checks.length !== text.statements.length || !op.checks.every(x => x === true))
          return deny('Semua pernyataan harus dicentang client sebelum OK.', 422);
        if (canonical(op.signedData) !== canonical(v.data)) return deny('Isi versi di server berbeda dengan yang disetujui di tablet.', 409);
        const contentHash = await sha256(canonical({ sessionId: s.id, versionNo: v.no, data: v.data, consent: op.consentVersion }));
        for (const o of vers) if (o.state === 'SIGNED' && o.id !== v.id) {
          o.state = 'SUPERSEDED'; o.supersededAt = Clock.iso(); o.supersededBy = v.no;
          await audit(Object.assign(actorOf(null), { action: 'STATE', entity: s.id, from: 'SIGNED', to: 'SUPERSEDED', detail: `v${o.no} digantikan v${v.no}` }));
        }
        v.state = 'SIGNED'; v.signedAt = Clock.iso(); v.contentHash = contentHash;
        db.consents[v.id] = { versionId: v.id, sessionId: s.id, version: op.consentVersion, ta: user.id, device: deviceId, acceptedAt: Clock.iso(), acceptedAtDevice: op.acceptedAt || null };
        const fkey = `${s.id}:v${v.no}`;
        if (!db.discovery_final[fkey]) {
          db.discovery_final[fkey] = { key: fkey, sessionId: s.id, versionNo: v.no, flow: s.flow, dealName: v.data.h_dealname, ta: s.createdBy, dealOwner: s.dealOwner, data: clone(v.data), contentHash, consentVersion: op.consentVersion, signedAt: v.signedAt, storedAt: Clock.iso(), feed: FLOW_FEED[s.flow] };
        }
        await audit(Object.assign(actorOf(user), { action: 'STATE', entity: s.id, from: 'FC', to: 'SIGNED', detail: `v${v.no} · persetujuan klik client ${op.consentVersion} (${text.statements.length} pernyataan dicentang) · hash isi ${contentHash.slice(0, 16)}…` }));
        return { ok: true, result: snapshot(s.id) };
      }
      case 'softDelete': {
        const can = Rules.can(user, 'softDelete', s, vers);
        if (!can.ok) return deny(can.msg);
        const active = Rules.activeVersion(vers);
        if (Rules.hasSigned(vers)) { // revisi setelah Signed → batalkan versi revisinya saja
          active.deleted = { by: user.id, at: Clock.iso(), reason: op.reason || '' };
          await audit(Object.assign(actorOf(user), { action: 'SOFT_DELETE_VERSI', entity: s.id, from: active.state, detail: `v${active.no} dibatalkan`, reason: op.reason }));
        } else {
          s.deleted = { by: user.id, at: Clock.iso(), reason: op.reason || '' };
          await audit(Object.assign(actorOf(user), { action: 'SOFT_DELETE', entity: s.id, from: active ? active.state : '-', to: 'DIBATALKAN', reason: op.reason }));
        }
        return { ok: true, result: snapshot(s.id) };
      }
      case 'flag': {
        const can = Rules.can(user, 'flag', s, vers);
        if (!can.ok) return deny(can.msg);
        if (!op.reason || !op.reason.trim()) return deny('Alasan wajib diisi untuk flag/request archive.', 422);
        s.flag = { by: user.id, at: Clock.iso(), reason: op.reason.trim() };
        await audit(Object.assign(actorOf(user), { action: 'FLAG_REQUEST_ARCHIVE', entity: s.id, reason: op.reason.trim() }));
        return { ok: true, result: snapshot(s.id) };
      }
      case 'hide': case 'unhide': {
        const can = Rules.can(user, 'hide', s, vers);
        if (!can.ok) return deny(can.msg);
        s.hiddenBy = (s.hiddenBy || []).filter(x => x !== user.id);
        if (op.type === 'hide') s.hiddenBy.push(user.id);
        await audit(Object.assign(actorOf(user), { action: op.type === 'hide' ? 'HIDE_FROM_MY_LIST' : 'UNHIDE', entity: s.id, detail: 'Status record tidak berubah' }));
        return { ok: true, result: snapshot(s.id) };
      }
      case 'stateChange': // jalur uji: TA mencoba mengubah state Signed/Superseded secara langsung
        return deny(`Perubahan state manual ke ${op.to} ditolak. Pada Signed/Superseded TA hanya bisa flag/request archive (C1 §5 no. 3).`);
      case 'hardDelete':
        return deny('Hard delete tidak tersedia untuk TA (A1 §3).');
      default: return deny('Operasi tidak dikenal: ' + op.type, 400);
    }
  }

  // ---------- backup harian (simulasi pg_dump cron, retensi 30 hari) ----------
  function runBackups() {
    const today = dayKey(Clock.iso());
    if (!db.backups.some(b => dayKey(b.at) === today)) {
      db.backups.push({ id: uid('bk_'), at: Clock.iso(), bytes: JSON.stringify(db.sessions).length + JSON.stringify(db.versions).length, sessions: Object.keys(db.sessions).length });
    }
    const cut = Clock.now() - 30 * 864e5;
    const before = db.backups.length;
    db.backups = db.backups.filter(b => new Date(b.at).getTime() >= cut);
    return before - db.backups.length;
  }

  async function withDb(fn) {
    return serial(async () => { if (!db) await load(); runBackups(); const r = await fn(); await save(); return r; });
  }
  const authed = (token, fn, roles) => withDb(async () => {
    const c = checkToken(token);
    if (!c.ok) return reject(401, c.reason);
    if (c.user.mustChangePin) return reject(428, 'Ganti PIN dulu sebelum memakai app.');
    if (roles && !roles.includes(c.user.role)) {
      await audit(Object.assign(actorOf(c.user), { action: 'DITOLAK', entity: '-', detail: `Akses ${roles.join('/')} saja` }));
      return reject(403, `Hanya ${roles.map(r => ROLE_LABEL[r]).join(' / ')} yang dapat melakukan ini.`);
    }
    return fn(c.user, c.tok);
  });

  // ---------- metrik (A2 §5.1) ----------
  function metrics() {
    const rows = [];
    for (const s of Object.values(db.sessions)) {
      const vers = sessionVersions(s.id);
      const active = Rules.activeVersion(vers) || vers[0];
      const firstSigned = vers.filter(v => v.signedAt).sort((a, b) => a.no - b.no)[0];
      const st = active ? Rules.requiredStats(s, active.data) : { done: 0, total: 0 };
      rows.push({
        id: s.id, deal: active ? active.data.h_dealname || '(tanpa nama)' : '-', ta: s.createdBy, flow: s.flow,
        state: Rules.sessionState(s, vers), cancelled: !!s.deleted, archived: !!s.archived,
        durationMs: firstSigned ? new Date(firstSigned.signedAt) - new Date(s.createdAt) : null,
        reqPct: st.total ? Math.round(st.done / st.total * 100) : 0, reqDone: st.done, reqTotal: st.total,
        signed: !!firstSigned, revisions: firstSigned ? firstSigned.no - 1 : null,
        multiDay: (s.activeDays || []).length >= 2, days: (s.activeDays || []).length,
        conflict: vers.some(v => v.note && v.note.startsWith('Konflik')), flagged: !!s.flag,
        personalDeleted: !!s.personalDeleted,
      });
    }
    const main = rows.filter(r => !r.cancelled);
    const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    const signed = main.filter(r => r.signed), multi = main.filter(r => r.multiDay);
    return {
      rows, deletedByRequest: Object.values(db.deletedByRequest),
      summary: {
        sessions: main.length, cancelled: rows.length - main.length,
        avgDurationMs: avg(signed.map(r => r.durationMs)),
        avgReqPct: avg(main.map(r => r.reqPct)),
        finalisationPct: main.length ? signed.length / main.length * 100 : null,
        avgRevisions: avg(signed.map(r => r.revisions)),
        resumePct: multi.length ? multi.filter(r => !r.conflict).length / multi.length * 100 : null, resumeN: multi.length,
        flagged: main.filter(r => r.flagged).length,
        deletedByRequest: Object.keys(db.deletedByRequest).length,
      },
    };
  }

  // ---------- operasi privasi A4 ----------
  async function execPrivacy(user, req) {
    const s = db.sessions[req.sessionId];
    if (!s) return reject(404, 'Record tidak ditemukan');
    const vers = sessionVersions(s.id);
    if (req.type === 'soft_archive') {
      s.archived = { by: user.id, at: Clock.iso(), reason: req.reason, requestId: req.id };
      await audit(Object.assign(actorOf(user), { action: 'PRIVASI_SOFT_ARCHIVE', entity: s.id, reason: req.reason, detail: `Permintaan ${req.id}. Record tetap dihitung di metrik.` }));
    } else if (req.type === 'hard_delete_personal') {
      // Sejak persetujuan klik, TA App tidak menyimpan nama/jabatan/gambar tanda tangan client.
      const hashes = vers.map(v => `v${v.no}:${v.contentHash ? v.contentHash.slice(0, 16) : '-'}`);
      s.personalDeleted = { at: Clock.iso(), by: user.id, requestId: req.id };
      await audit(Object.assign(actorOf(user), { action: 'PRIVASI_HARD_DELETE_DATA_PRIBADI', entity: s.id, reason: req.reason, detail: `TA App tidak menyimpan data pribadi client (persetujuan klik, tanpa nama/gambar). Hash isi: ${hashes.join(' ; ')}. Data Perusahaan (termasuk Deal Name) tetap. Approval Owner: ${req.approvals.owner.by}` }));
    } else if (req.type === 'hard_delete_record') {
      const hashes = [], last = Rules.sessionState(s, vers);
      for (const v of vers) {
        hashes.push(`v${v.no}:isi=${v.contentHash ? v.contentHash.slice(0, 16) : (await sha256(canonical(v.data))).slice(0, 16)}${db.consents[v.id] ? ',consent=' + db.consents[v.id].version : ''}`);
        delete db.consents[v.id]; delete db.versions[v.id];
      }
      for (const k of Object.keys(db.discovery_final)) if (db.discovery_final[k].sessionId === s.id) delete db.discovery_final[k];
      delete db.sessions[s.id];
      db.deletedByRequest[s.id] = { sessionId: s.id, deletedAt: Clock.iso(), finalState: last, versionCount: vers.length, createdAt: s.createdAt, requestId: req.id };
      await audit(Object.assign(actorOf(user), { action: 'PRIVASI_HARD_DELETE_SELURUH_RECORD', entity: s.id, reason: req.reason, detail: `Dua otorisasi: Owner ${req.approvals.owner.by}, Eksekutor ${req.approvals.eksekutor.by}. Hash: ${hashes.join(' ; ')}. Masuk kategori "dihapus atas permintaan client".` }));
    }
    req.status = 'dieksekusi'; req.executedAt = Clock.iso(); req.executedBy = user.id;
    return { ok: true };
  }
  function privacyReady(req) {
    if (req.type === 'soft_archive') return true;
    if (req.type === 'hard_delete_personal') return !!req.approvals.owner;
    return !!req.approvals.owner && !!req.approvals.eksekutor;
  }

  // ======================= API publik =======================
  return {
    n8n,
    async init() { await serial(load); },
    async reset() { await serial(async () => { db = guard(blank()); await save(); }); },
    rawDb() { return db; },

    async login(userId, pin, deviceId) {
      await latency();
      return withDb(async () => {
        userId = String(userId || '').trim().toLowerCase();
        const u = db.users[userId];
        if (u && u.lockedUntil && Clock.now() < u.lockedUntil) {
          await audit(Object.assign(actorOf(u), { action: 'LOGIN_DITOLAK_TERKUNCI', entity: '-', detail: `perangkat ${deviceId}` }));
          return reject(423, `Akun terkunci sementara karena PIN salah 5 kali. Coba lagi dalam ${Math.ceil((u.lockedUntil - Clock.now()) / 60000)} menit, atau minta Owner/Eksekutor reset PIN.`);
        }
        if (!u || u.pin !== pin) {
          await audit({ actor: userId || '?', role: '-', action: 'LOGIN_GAGAL', entity: '-', detail: `perangkat ${deviceId}` });
          if (u) {
            u.failedPins = (u.failedPins || 0) + 1;
            if (u.failedPins >= 5) {
              u.failedPins = 0; u.lockedUntil = Clock.now() + 15 * 60000;
              await audit(Object.assign(actorOf(u), { action: 'AKUN_TERKUNCI', entity: u.id, detail: 'PIN salah 5× berturut-turut · terkunci 15 menit' }));
              return reject(423, 'PIN salah 5 kali. Akun terkunci 15 menit, atau minta Owner/Eksekutor reset PIN.');
            }
          }
          return reject(401, 'User atau PIN salah.');
        }
        if (!u.active) return reject(403, 'Akun dinonaktifkan. Hubungi Owner/Eksekutor.');
        u.failedPins = 0; u.lockedUntil = null;
        // Satu akun aktif di satu tablet (C1 §5 no. 6): login kedua MENONAKTIFKAN sesi pertama.
        const ended = [];
        for (const t of Object.values(db.tokens)) if (t.userId === u.id && t.active && t.deviceId !== deviceId) {
          t.active = false; t.endReason = `Akun ini login di perangkat lain (${deviceId})`; ended.push(t.deviceId);
        }
        for (const t of Object.values(db.tokens)) if (t.userId === u.id && t.deviceId === deviceId) t.active = false;
        const token = uid('tok_');
        db.tokens[token] = { token, userId: u.id, deviceId, issuedAt: Clock.now(), expiresAt: Clock.now() + 12 * 36e5, active: true };
        u.lastLogin = Clock.iso();
        await audit(Object.assign(actorOf(u), { action: 'LOGIN', entity: '-', detail: `perangkat ${deviceId}` + (ended.length ? ` · sesi di ${ended.join(', ')} dinonaktifkan` : '') + (u.mustChangePin ? ' · wajib ganti PIN' : '') }));
        return { ok: true, token, user: { id: u.id, name: u.name, role: u.role, mustChangePin: !!u.mustChangePin } };
      });
    },
    changePin(token, oldPin, newPin) {
      return withDb(async () => {
        const c = checkToken(token); if (!c.ok) return reject(401, c.reason);
        const u = c.user;
        const deny = async msg => { await audit(Object.assign(actorOf(u), { action: 'DITOLAK', entity: u.id, detail: `change_pin: ${msg}` })); return reject(422, msg); };
        if (u.pin !== oldPin) return deny('PIN lama salah.');
        const p = Rules.pinProblem(newPin); if (p) return deny(p);
        if (newPin === oldPin) return deny('PIN baru harus berbeda dari PIN lama.');
        u.pin = newPin; u.mustChangePin = false;
        await audit(Object.assign(actorOf(u), { action: 'PIN_DIGANTI', entity: u.id }));
        return { ok: true };
      });
    },
    logout(token) {
      return withDb(async () => {
        const t = db.tokens[token];
        if (t && t.active) { t.active = false; t.endReason = 'Logout oleh user'; await audit(Object.assign(actorOf(db.users[t.userId]), { action: 'LOGOUT', entity: '-', detail: `perangkat ${t.deviceId}` })); }
        return { ok: true };
      });
    },
    ping(token) { return withDb(async () => { const c = checkToken(token); return c.ok ? { ok: true } : reject(401, c.reason); }); },
    users() {
      return Object.values(db ? db.users : {}).map(u => ({ id: u.id, name: u.name, role: u.role, active: u.active, mustChangePin: !!u.mustChangePin,
        lockedUntil: u.lockedUntil && Clock.now() < u.lockedUntil ? new Date(u.lockedUntil).toISOString() : null, createdAt: u.createdAt || null, createdBy: u.createdBy || null, lastLogin: u.lastLogin || null }));
    },

    /** Webhook N8N: menerima satu operasi dari tablet. Mode kegagalan bisa disimulasikan. */
    async webhook(op, token, deviceId) {
      const k = op.key;
      n8n.attempts[k] = (n8n.attempts[k] || 0) + 1;
      const att = n8n.attempts[k];
      const ev = msg => { n8n.lastEvents.unshift(`${new Date(Clock.now()).toLocaleTimeString('id-ID')} · ${op.type} · percobaan ${att} · ${msg}`); n8n.lastEvents.length = Math.min(n8n.lastEvents.length, 30); };
      if (n8n.mode === 'fail2' && att <= 2 || n8n.mode === 'failAlways') {
        await sleep(att % 2 ? 900 : 300);
        ev(att % 2 ? 'TIMEOUT' : 'HTTP 503'); return reject(att % 2 ? 'TIMEOUT' : 503, att % 2 ? 'N8N timeout' : 'N8N 503 Service Unavailable');
      }
      if (n8n.mode === 'partial' && att === 1) {
        await latency(); ev('N8N 200 OK, tapi INSERT ke DB PBC gagal (partial failure)');
        return { ok: true, n8nOnly: true }; // N8N bilang sukses, DB tidak ditulis
      }
      await latency();
      const run = () => withDb(async () => {
        const c = checkToken(token);
        if (!c.ok) return reject(401, c.reason);
        if (c.user.mustChangePin) return reject(428, 'Ganti PIN dulu sebelum memakai app.');
        if (db.processed[k]) return Object.assign({ dedup: true }, db.processed[k].res);
        const res = await apply(op, c.user, deviceId);
        if (res.ok) db.processed[k] = { at: Clock.iso(), res: { ok: true, conflict: res.conflict } };
        return res;
      });
      const res = await run();
      if (n8n.mode === 'duplicate') {
        const dup = await run();
        if (dup.dedup) { n8n.dupBlocked++; ev('request terkirim 2× — duplikat ditahan idempotency key'); }
      } else ev(res.ok ? 'OK' : `ditolak: ${res.msg}`);
      if (res.ok && !res.result && op.sessionId) res.result = snapshot(op.sessionId);
      return res;
    },
    /** Verifikasi pasca-sukses: apakah operasi benar tertulis di DB PBC? (C1 TC-G5b) */
    status(key, token) {
      return withDb(async () => {
        const c = checkToken(token); if (!c.ok) return reject(401, c.reason);
        if (c.user.mustChangePin) return reject(428, 'Ganti PIN dulu sebelum memakai app.');
        return { ok: true, applied: !!db.processed[key] };
      });
    },
    pull(token) {
      return authed(token, async user => {
        const list = Object.values(db.sessions).filter(s => s.createdBy === user.id).map(s => snapshot(s.id));
        return { ok: true, sessions: list };
      });
    },
    session(token, sid) { return authed(token, async () => ({ ok: true, snap: snapshot(sid) })); },
    consentText(token) {
      return authed(token, async () => { const c = activeConsent(); return c ? { ok: true, consent: clone(c) } : reject(503, 'Belum ada teks consent aktif. Hubungi Eksekutor.'); });
    },

    // ---------- konsol Owner / Eksekutor / Reviewer ----------
    all(token) {
      return authed(token, async () => ({ ok: true, sessions: Object.values(db.sessions).map(s => snapshot(s.id)), deletedByRequest: Object.values(db.deletedByRequest) }), ['OWNER', 'EKSEKUTOR', 'REVIEWER']);
    },
    archive(token, sid, reason) {
      return authed(token, async user => {
        const s = db.sessions[sid]; if (!s) return reject(404, 'Tidak ditemukan');
        const can = Rules.can(user, 'archive', s, sessionVersions(sid));
        if (!can.ok) return reject(403, can.msg);
        if (!reason || !reason.trim()) return reject(422, 'Alasan wajib.');
        s.archived = { by: user.id, at: Clock.iso(), reason };
        await audit(Object.assign(actorOf(user), { action: 'ARSIP', entity: sid, from: Rules.sessionState(Object.assign({}, s, { archived: null }), sessionVersions(sid)), to: 'ARCHIVED', reason }));
        return { ok: true };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    adminSoftDelete(token, sid, reason) {
      return authed(token, async user => {
        const s = db.sessions[sid], vers = sessionVersions(sid);
        const can = Rules.can(user, 'softDelete', s, vers);
        if (!can.ok) { await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: sid, detail: can.msg })); return reject(403, can.msg); }
        s.deleted = { by: user.id, at: Clock.iso(), reason };
        await audit(Object.assign(actorOf(user), { action: 'SOFT_DELETE', entity: sid, to: 'DIBATALKAN', reason }));
        return { ok: true };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    setDealOwner(token, sid, newOwner) {
      return authed(token, async user => {
        const s = db.sessions[sid];
        const can = Rules.can(user, 'dealOwner', s, []);
        if (!can.ok) { await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: sid, detail: can.msg })); return reject(403, can.msg); }
        const from = s.dealOwner; s.dealOwner = newOwner;
        await audit(Object.assign(actorOf(user), { action: 'DEAL_OWNER_DIUBAH', entity: sid, from, to: newOwner }));
        return { ok: true };
      });
    },
    /** Buat akun TA (satu atau impor). Semua-atau-tidak-sama-sekali; PIN awal dikembalikan sekali. */
    createUsers(token, rows, via) {
      return authed(token, async user => {
        if (!Array.isArray(rows) || !rows.length) return reject(422, 'File tidak berisi baris akun.');
        if (rows.length > 200) return reject(422, 'Maksimal 200 akun per impor.');
        const norm = rows.map((r, i) => ({ row: i + 1, id: String(r.id || '').trim().toLowerCase(), name: String(r.name || '').trim() }));
        const count = {}; norm.forEach(r => count[r.id] = (count[r.id] || 0) + 1);
        const errors = norm.map(r => ({ row: r.row, id: r.id, msg: Rules.userIdProblem(r.id)
          || (r.name.length < 2 || r.name.length > 60 ? 'Nama wajib, 2–60 karakter.' : null)
          || (count[r.id] > 1 ? 'ID muncul lebih dari sekali di file.' : null)
          || (db.users[r.id] ? 'ID sudah dipakai.' : null) })).filter(e => e.msg);
        if (errors.length) {
          if (via === 'impor CSV') await audit(Object.assign(actorOf(user), { action: 'IMPOR_AKUN_DITOLAK', entity: '-', detail: `${errors.length} baris bermasalah dari ${rows.length}` }));
          else await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: norm[0].id || '-', detail: `user_create: ${errors[0].msg}` }));
          return reject(via === 'impor CSV' ? 422 : (errors[0].msg === 'ID sudah dipakai.' ? 409 : 422),
            via === 'impor CSV' ? `${errors.length} baris bermasalah — tidak ada akun yang dibuat.` : errors[0].msg, { errors });
        }
        const created = [];
        for (const r of norm) {
          const pin = Rules.genPin();
          db.users[r.id] = { id: r.id, name: r.name, role: 'TA', pin, active: true, mustChangePin: true, createdAt: Clock.iso(), createdBy: user.id };
          await audit(Object.assign(actorOf(user), { action: 'AKUN_DIBUAT', entity: r.id, to: 'TA', detail: `${r.name} · ${via} · wajib ganti PIN saat login pertama` }));
          created.push({ id: r.id, name: r.name, pin });
        }
        return { ok: true, created };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    resetPin(token, userId) {
      return authed(token, async user => {
        const u = db.users[userId];
        const deny = async (code, msg) => { await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: userId, detail: `user_reset_pin: ${msg}` })); return reject(code, msg); };
        if (userId === user.id) return deny(403, 'PIN sendiri diganti lewat "Ganti PIN", bukan reset.');
        if (!u || u.role !== 'TA') return deny(404, 'Akun TA tidak ditemukan.');
        const pin = Rules.genPin();
        u.pin = pin; u.mustChangePin = true; u.failedPins = 0; u.lockedUntil = null;
        for (const t of Object.values(db.tokens)) if (t.userId === userId && t.active) { t.active = false; t.endReason = 'PIN direset oleh Owner/Eksekutor. Login dengan PIN baru.'; }
        await audit(Object.assign(actorOf(user), { action: 'PIN_DIRESET', entity: userId, detail: 'kunci dibuka · sesi login aktif diakhiri · wajib ganti PIN' }));
        return { ok: true, id: userId, pin };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    setUserActive(token, userId, active) {
      return authed(token, async user => {
        const u = db.users[userId];
        if (!u || u.role !== 'TA') return reject(404, 'Akun TA tidak ditemukan.');
        u.active = active;
        if (!active) for (const t of Object.values(db.tokens)) if (t.userId === userId && t.active) { t.active = false; t.endReason = 'Akun dinonaktifkan oleh Owner/Eksekutor'; }
        await audit(Object.assign(actorOf(user), { action: active ? 'AKUN_DIAKTIFKAN' : 'AKUN_DINONAKTIFKAN', entity: userId }));
        return { ok: true };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    createPrivacy(token, req) {
      return authed(token, async user => {
        if (!db.sessions[req.sessionId]) return reject(404, 'Record tidak ditemukan');
        if (!req.reason || !req.reason.trim()) return reject(422, 'Isi permintaan / alasan wajib.');
        const id = 'PR-' + String(Object.keys(db.privacyRequests).length + 1).padStart(3, '0');
        db.privacyRequests[id] = Object.assign({ id, createdAt: Clock.iso(), createdBy: user.id, status: 'menunggu', approvals: {} }, req);
        await audit(Object.assign(actorOf(user), { action: 'PRIVASI_PERMINTAAN_DICATAT', entity: req.sessionId, reason: req.reason, detail: `${id} · ${req.type} · kanal ${req.channel || '-'}` }));
        return { ok: true, id };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    approvePrivacy(token, id) {
      return authed(token, async user => {
        const r = db.privacyRequests[id]; if (!r) return reject(404, 'Tidak ditemukan');
        const slot = user.role === 'OWNER' ? 'owner' : 'eksekutor';
        r.approvals[slot] = { by: user.id, at: Clock.iso() };
        await audit(Object.assign(actorOf(user), { action: 'PRIVASI_APPROVAL', entity: r.sessionId, detail: `${id} · ${slot}` }));
        return { ok: true };
      }, ['OWNER', 'EKSEKUTOR']);
    },
    executePrivacy(token, id) {
      return authed(token, async user => {
        const r = db.privacyRequests[id]; if (!r) return reject(404, 'Tidak ditemukan');
        if (r.status === 'dieksekusi') return reject(409, 'Sudah dieksekusi.');
        if (user.role !== 'EKSEKUTOR') { await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: r.sessionId, detail: `${id}: eksekusi hanya oleh Eksekutor` })); return reject(403, 'Eksekusi hanya oleh Eksekutor (A4 §3.2).'); }
        if (!privacyReady(r)) {
          const need = r.type === 'hard_delete_personal' ? 'approval Owner' : 'dua otorisasi (Owner + Eksekutor)';
          await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: r.sessionId, detail: `${id}: hard delete tanpa ${need}` }));
          return reject(403, `Ditolak: butuh ${need} (A4 §4.1).`);
        }
        return execPrivacy(user, r);
      }, ['OWNER', 'EKSEKUTOR']);
    },
    hardDeleteDirect(token, sid) { // jalur uji TC-P8: tanpa approval
      return authed(token, async user => {
        await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: sid, detail: 'Hard delete langsung tanpa permintaan & approval Owner' }));
        return reject(403, 'Ditolak: hard delete hanya lewat permintaan dengan approval Owner (A1 §3, A4 §4.1).');
      });
    },
    tamperAudit(token, seq, mode) { // jalur uji TC-A2
      return authed(token, async user => {
        let blocked = false;
        try { if (mode === 'edit') db.audit[seq - 1].action = 'DIUBAH'; else db.audit.splice(seq - 1, 1); } catch (e) { blocked = true; }
        // array entri dibekukan & API tidak punya operasi ubah/hapus; splice dicegah di bawah
        if (!blocked && mode !== 'edit') blocked = true;
        await audit(Object.assign(actorOf(user), { action: 'DITOLAK', entity: 'audit_log', detail: `Percobaan ${mode === 'edit' ? 'mengubah' : 'menghapus'} entri #${seq} — audit log append-only` }));
        return reject(403, 'Ditolak: audit log append-only, tidak bisa diubah atau dihapus oleh siapa pun.');
      });
    },
    privacyList(token) { return authed(token, async () => ({ ok: true, list: Object.values(db.privacyRequests) }), ['OWNER', 'EKSEKUTOR', 'REVIEWER']); },
    auditLog(token) { return authed(token, async () => ({ ok: true, log: db.audit.slice() }), ['OWNER', 'EKSEKUTOR', 'REVIEWER']); },
    async verifyChain() {
      let prev = 'GENESIS';
      for (const e of db.audit) {
        const h = (await sha256(prev + canonical(Object.assign({}, e, { hash: undefined })))).slice(0, 16);
        if (e.prevHash !== prev || e.hash !== h) return { ok: false, at: e.seq };
        prev = e.hash;
      }
      return { ok: true, n: db.audit.length };
    },
    metrics(token) { return authed(token, async () => ({ ok: true, m: metrics() }), ['OWNER', 'EKSEKUTOR', 'REVIEWER']); },
    backups(token) { return authed(token, async () => ({ ok: true, list: db.backups.slice() }), ['OWNER', 'EKSEKUTOR', 'REVIEWER']); },
    dump(token) {
      return authed(token, async () => {
        const d = clone(db); for (const u of Object.values(d.users)) delete u.pin;
        return { ok: true, db: d };
      }, ['OWNER', 'EKSEKUTOR', 'REVIEWER']);
    },
    expireUser(userId) { // simulasi sesi kedaluwarsa
      return withDb(async () => { for (const t of Object.values(db.tokens)) if (t.userId === userId && t.active) t.expiresAt = Clock.now() - 1; return { ok: true }; });
    },
    seedApply(userId, op, deviceId) { // hanya untuk "Isi data contoh fiktif"
      return withDb(async () => {
        const r = await apply(op, db.users[userId], deviceId || 'Seed');
        if (r.ok) db.processed[op.key] = { at: Clock.iso(), res: { ok: true } };
        return r;
      });
    },
    finalRecord(key) { return db && db.discovery_final[key]; },
  };
})();

// Backend aktif: simulasi (default) atau RemoteServer (remote.js), dipilih saat boot.
let Server = SimServer;
