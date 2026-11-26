/* tablet.js — sisi tablet: local cache (IndexedDB), outbox, sync ke N8N.
   Auto-save lokal dulu, sinkron saat ada koneksi (B1 §10.3).
   Draft yang belum sync tidak pernah dihapus diam-diam (C1 §5 no. 8).  */
'use strict';

const Sim = { wifi: { A: true, B: true } };

class Tablet {
  constructor(id) {
    this.id = id; this.deviceId = 'Tablet-' + id;
    this.kv = new KV('tapp_tablet_' + id + '_v1');
    this.st = null; this.listeners = new Set(); this.running = false; this.kickTimer = null; this.hb = null;
    this.toasts = [];
  }
  async load() {
    this.st = (await this.kv.get('state')) || { auth: null, locked: null, part: {} };
    if (DEPLOY.production) { // satu tablet fisik = satu ID perangkat unik dan tetap
      if (!this.st.deviceId) { this.st.deviceId = 'TAB-' + shortCode() + shortCode(); await this.persist(); }
      this.deviceId = this.st.deviceId;
    }
    this.heartbeat();
    return this;
  }
  async persist() { await this.kv.set('state', this.st); }
  on(cb) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  emit(what) { for (const cb of this.listeners) try { cb(what); } catch (e) { console.error(e); } }
  toast(msg, kind = 'info') { this.emit({ toast: msg, kind }); }
  get online() { return Sim.wifi[this.id]; }
  get user() { return this.st.auth; }
  part(uid) {
    uid = uid || (this.st.auth && this.st.auth.userId);
    if (!uid) return null;
    if (!this.st.part[uid]) this.st.part[uid] = { sessions: {}, outbox: [], sync: {} };
    return this.st.part[uid];
  }
  pendingFor(sid) { const p = this.part(); return p ? p.outbox.filter(o => o.sessionId === sid).length : 0; }

  // ---------- auth ----------
  async login(userId, pin) {
    if (!this.online) return { ok: false, msg: 'Tidak ada koneksi WiFi. Login butuh koneksi ke server.' };
    const r = await Server.login(userId, pin, this.deviceId);
    if (!r.ok) return r.code === 'NET' || r.code === 'TIMEOUT' || r.code === 503 ? Object.assign({}, r, { msg: 'Server tidak terjangkau: ' + r.msg }) : r;
    this.st.auth = { userId: r.user.id, name: r.user.name, role: r.user.role, token: r.token, at: Clock.iso(), mustChangePin: !!r.user.mustChangePin };
    this.st.locked = null;
    await this.persist();
    // Wajib ganti PIN: belum ada pull/sync. Antrean lokal (bila ada) tetap utuh sampai PIN diganti.
    if (r.user.role === 'TA' && !r.user.mustChangePin) { await this.loadConsent(); await this.pull(); this.kick(0); }
    this.emit('auth');
    return { ok: true };
  }
  async changePin(oldPin, newPin) {
    if (!this.online) return { ok: false, msg: 'Tidak ada koneksi WiFi. Ganti PIN butuh koneksi ke server.' };
    const r = await Server.changePin(this.st.auth.token, oldPin, newPin);
    if (!r.ok) { if (r.code === 401) await this.lock(r.msg); return r; }
    this.st.auth.mustChangePin = false;
    await this.persist();
    if (this.st.auth.role === 'TA') { await this.loadConsent(); await this.pull(); this.kick(0); }
    this.emit('auth');
    return { ok: true };
  }
  /** Logout oleh TA: DIBLOKIR selama ada draft lokal yang belum sync. */
  async logout(force) {
    const p = this.part();
    if (this.st.auth.role === 'TA' && p && p.outbox.length) return { ok: false, blocked: true, n: p.outbox.length };
    if (this.online) await Server.logout(this.st.auth.token);
    if (this.st.auth.role === 'TA') delete this.st.part[this.st.auth.userId]; // data lokal dihapus hanya setelah semua sync sukses
    this.st.auth = null; this.st.locked = null;
    await this.persist(); this.emit('auth');
    return { ok: true };
  }
  /** Logout yang TIDAK dimulai TA: draft lokal tetap disimpan, terkunci sampai login lagi. */
  async lock(reason) {
    if (!this.st.auth) return;
    if (/^Logout oleh user/.test(reason || '')) { // logout dilakukan di tab/jendela lain pada perangkat ini → layar login biasa
      this.st.auth = null; this.st.locked = null; await this.persist(); this.emit('auth'); return;
    }
    this.st.locked = { userId: this.st.auth.userId, name: this.st.auth.name, reason, at: Clock.iso() };
    this.st.auth = null;
    await this.persist(); this.emit('auth');
  }
  heartbeat() {
    clearInterval(this.hb);
    this.hb = setInterval(async () => {
      if (!this.st || !this.st.auth || !this.online) return;
      const r = await Server.ping(this.st.auth.token);
      if (!r.ok && r.code === 401) { await this.lock(r.msg); return; }
      this.kick(0);
    }, 4000);
  }
  stop() { clearInterval(this.hb); clearTimeout(this.kickTimer); }

  // ---------- data lokal ----------
  sessionsList() { const p = this.part(); return p ? Object.values(p.sessions) : []; }
  snap(sid) { const p = this.part(); return p && p.sessions[sid]; }
  async pull() {
    if (!this.online || !this.st.auth || this.st.auth.mustChangePin) return;
    const r = await Server.pull(this.st.auth.token);
    if (!r.ok) { if (r.code === 401) await this.lock(r.msg); if (r.code === 428) { this.st.auth.mustChangePin = true; await this.persist(); this.emit('auth'); } return; }
    const p = this.part();
    const seen = new Set();
    for (const s of r.sessions) {
      seen.add(s.session.id);
      if (!this.pendingFor(s.session.id)) p.sessions[s.session.id] = this.fromServer(s);
    }
    for (const sid of Object.keys(p.sessions)) if (!seen.has(sid) && !this.pendingFor(sid)) delete p.sessions[sid]; // mis. dihapus atas permintaan client
    await this.persist(); this.emit('data');
    await this.loadConsent();
  }
  fromServer(s) {
    const c = clone(s);
    for (const v of c.versions) v.serverRev = v.rev;
    return c;
  }

  enqueue(op) {
    const p = this.part();
    op.key = op.key || uid('op_'); op.attempts = 0; op.nextAt = 0; op.createdAt = Clock.iso();
    const last = p.outbox[p.outbox.length - 1];
    if (op.type === 'saveDraft' && last && last.type === 'saveDraft' && last.versionId === op.versionId && !last.attempts && !last.inflight) {
      last.data = op.data; last.createdAt = op.createdAt; // coalesce ketikan beruntun
    } else p.outbox.push(op);
    this.kick(700);
  }
  async mutate(sid, fn) {
    const s = this.snap(sid);
    const r = fn(s);
    await this.persist(); this.emit('data');
    return r;
  }

  newSession() {
    const p = this.part(), now = Clock.iso(), d = new Date(Clock.now());
    const id = `DS-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${shortCode()}`;
    const vid = uid('v_');
    const session = { id, flow: null, createdAt: now, createdBy: this.st.auth.userId, dealOwner: this.st.auth.userId, deleted: null, archived: null, flag: null, hiddenBy: [], activeDays: [dayKey(now)] };
    const version = { id: vid, sessionId: id, no: 1, state: 'DRAFT', data: { h_ta_coo: 'Indonesia' }, rev: 0, serverRev: 0, createdAt: now, createdBy: session.createdBy, updatedAt: now };
    p.sessions[id] = { session, versions: [version] };
    this.enqueue({ type: 'createSession', sessionId: id, session: { id, flow: null, createdAt: now, dealOwner: session.dealOwner }, version: { id: vid, data: clone(version.data) } });
    this.persist(); this.emit('data');
    return id;
  }
  async setField(sid, vid, k, val) {
    return this.mutate(sid, s => {
      const v = s.versions.find(x => x.id === vid);
      if (val === undefined) delete v.data[k]; else v.data[k] = val;
      if (k === 'u1') v.data.u2 = val ? (100 - parseInt(val, 10)) + '%' : undefined;
      if (k === 'h_flow') s.session.flow = val || null;
      v.updatedAt = Clock.iso(); v.localDirty = true;
      const dk = dayKey(Clock.iso()); if (!s.session.activeDays.includes(dk)) s.session.activeDays.push(dk);
      this.enqueue({ type: 'saveDraft', sessionId: sid, versionId: vid, data: clone(v.data) });
    });
  }
  async setFields(sid, vid, obj) {
    return this.mutate(sid, s => {
      const v = s.versions.find(x => x.id === vid);
      for (const [k, val] of Object.entries(obj)) { if (val === undefined) delete v.data[k]; else v.data[k] = val; }
      v.updatedAt = Clock.iso();
      this.enqueue({ type: 'saveDraft', sessionId: sid, versionId: vid, data: clone(v.data) });
    });
  }
  async promote(sid) {
    return this.mutate(sid, s => {
      const a = Rules.activeVersion(s.versions);
      const can = Rules.can(this.userObj(), 'promote', s.session, s.versions);
      if (!can.ok) return can;
      const miss = Rules.missingRequired(s.session, a.data);
      if (miss.length) return { ok: false, missing: miss };
      a.state = 'FC'; a.promotedAt = Clock.iso();
      this.enqueue({ type: 'promote', sessionId: sid, versionId: a.id });
      return { ok: true };
    });
  }
  async newVersion(sid) {
    return this.mutate(sid, s => {
      const can = Rules.can(this.userObj(), 'revise', s.session, s.versions);
      if (!can.ok) return can;
      const a = Rules.activeVersion(s.versions);
      const no = Math.max(...s.versions.map(v => v.no)) + 1, nid = uid('v_');
      s.versions.push({ id: nid, sessionId: sid, no, state: 'DRAFT', data: clone(a.data), rev: 0, serverRev: 0, createdAt: Clock.iso(), createdBy: s.session.createdBy, updatedAt: Clock.iso(), basedOn: a.no });
      this.enqueue({ type: 'newVersion', sessionId: sid, fromVersionId: a.id, newVersionId: nid, data: clone(a.data) });
      return { ok: true, no };
    });
  }
  /** Persetujuan klik client: semua pernyataan dicentang → OK (Review 26 Nov 2026 §3a). */
  async sign(sid, consent) {
    return this.mutate(sid, s => {
      const a = Rules.activeVersion(s.versions);
      const can = Rules.can(this.userObj(), 'sign', s.session, s.versions);
      if (!can.ok) return can;
      const acceptedAt = Clock.iso();
      for (const o of s.versions) if (o.state === 'SIGNED') { o.state = 'SUPERSEDED'; o.supersededAt = acceptedAt; }
      a.state = 'SIGNED'; a.signedAt = acceptedAt;
      a.consent = { version: consent.version, acceptedAtDevice: acceptedAt, ta: this.st.auth.userId, device: this.deviceId };
      this.enqueue({ type: 'sign', sessionId: sid, versionId: a.id, key: `sign:${sid}:v${a.no}`, signedData: clone(a.data),
        consentVersion: consent.version, checks: consent.checks, acceptedAt });
      return { ok: true };
    });
  }
  /** Teks consent aktif dari server, disimpan di tablet supaya layar persetujuan tetap bisa dibuka saat WiFi putus. */
  async loadConsent() {
    if (!this.online || !this.st.auth || this.st.auth.mustChangePin || !Server.consentText) return;
    const r = await Server.consentText(this.st.auth.token);
    if (r.ok && r.consent) { this.st.consent = r.consent; await this.persist(); }
  }
  async softDelete(sid, reason) {
    return this.mutate(sid, s => {
      const can = Rules.can(this.userObj(), 'softDelete', s.session, s.versions);
      if (!can.ok) return can;
      const a = Rules.activeVersion(s.versions);
      if (Rules.hasSigned(s.versions)) a.deleted = { at: Clock.iso(), reason };
      else s.session.deleted = { by: this.st.auth.userId, at: Clock.iso(), reason };
      this.enqueue({ type: 'softDelete', sessionId: sid, reason });
      return { ok: true };
    });
  }
  async flag(sid, reason) {
    return this.mutate(sid, s => {
      const can = Rules.can(this.userObj(), 'flag', s.session, s.versions);
      if (!can.ok) return can;
      if (!reason || !reason.trim()) return { ok: false, msg: 'Alasan wajib diisi.' };
      s.session.flag = { by: this.st.auth.userId, at: Clock.iso(), reason };
      this.enqueue({ type: 'flag', sessionId: sid, reason });
      return { ok: true };
    });
  }
  async hide(sid, hide) {
    return this.mutate(sid, s => {
      const u = this.st.auth.userId;
      s.session.hiddenBy = (s.session.hiddenBy || []).filter(x => x !== u);
      if (hide) s.session.hiddenBy.push(u);
      this.enqueue({ type: hide ? 'hide' : 'unhide', sessionId: sid });
      return { ok: true };
    });
  }
  userObj() { return { id: this.st.auth.userId, role: this.st.auth.role }; }

  // ---------- sync ke N8N ----------
  kick(delay = 0) {
    clearTimeout(this.kickTimer);
    this.kickTimer = setTimeout(() => this.syncLoop(), delay);
  }
  syncState() {
    const p = this.part();
    if (!p) return { label: '—', kind: 'muted' };
    const n = p.outbox.length;
    if (!n) return { label: 'Tersinkron', kind: 'ok', n };
    if (!this.online) return { label: `Offline · ${n} perubahan tersimpan lokal`, kind: 'warn', n };
    const head = p.outbox[0];
    if (head.incomplete) return { label: `Sync belum lengkap · mencoba lagi (${n})`, kind: 'bad', n, err: head.lastError };
    if (head.attempts >= 3) return { label: `Gagal sync berulang · ${n} menunggu`, kind: 'bad', n, err: head.lastError };
    if (head.attempts) return { label: `Mencoba sync lagi (${n})`, kind: 'warn', n, err: head.lastError };
    return { label: `Menyinkronkan ${n}…`, kind: 'warn', n };
  }
  async syncLoop() {
    if (this.running) return;
    this.running = true;
    try {
      while (true) {
        const auth = this.st.auth, p = this.part();
        if (!auth || auth.role !== 'TA' || auth.mustChangePin || !p || !p.outbox.length) break;
        if (!this.online) { this.emit('sync'); break; }
        const op = p.outbox[0];
        const wait = op.nextAt - Clock.now();
        if (wait > 0) { this.kick(Math.min(wait, 30000)); break; }
        const send = clone(op); delete send.attempts; delete send.nextAt; delete send.lastError; delete send.incomplete; delete send.inflight;
        if (op.type === 'saveDraft') {
          const s = this.snap(op.sessionId), v = s && s.versions.find(x => x.id === op.versionId);
          send.baseRev = v ? v.serverRev || 0 : 0;
        }
        op.inflight = true; this.emit('sync');
        let res;
        try { res = await Server.webhook(send, auth.token, this.deviceId); } catch (e) { res = { ok: false, code: 'NET', msg: String(e) }; }
        op.inflight = false;
        if (!this.st.auth) break;
        if (res.ok) {
          // Verifikasi: N8N bilang sukses — apakah benar tertulis di DB PBC?
          const chk = await Server.status(op.key, auth.token);
          if (!chk.ok && chk.code === 401) { await this.lock(chk.msg); break; }
          if (!chk.applied) {
            op.incomplete = true; op.attempts++; op.lastError = 'N8N membalas sukses tapi data tidak ada di DB PBC — ditandai "sync incomplete", dikirim ulang dengan idempotency key yang sama.';
            op.nextAt = Clock.now() + this.backoff(op.attempts);
            this.toast('Sync incomplete terdeteksi — akan dikirim ulang.', 'warn');
            await this.persist(); this.emit('sync'); continue;
          }
          p.outbox.shift();
          if (res.conflict) this.applyConflict(op, res.conflict);
          if (res.result) this.mergeServer(res.result);
          else if (op.sessionId) { const r2 = await Server.session(auth.token, op.sessionId); if (r2.ok && r2.snap) this.mergeServer(r2.snap); }
          if (res.dedup) this.toast('Request ganda dikenali server — tidak ada record duplikat.', 'info');
          p.sync.lastOk = Clock.iso();
          await this.persist(); this.emit('data');
          continue;
        }
        if (res.code === 401) { await this.lock(res.msg); break; }
        if (res.code === 428) { auth.mustChangePin = true; await this.persist(); this.emit('auth'); break; } // antrean tetap utuh
        if (![400, 403, 404, 409, 422].includes(res.code)) { // timeout, 5xx, jaringan, API key: COBA LAGI, jangan buang
          op.attempts++; op.lastError = res.msg; op.nextAt = Clock.now() + this.backoff(op.attempts);
          await this.persist(); this.emit('sync'); continue;
        }
        // ditolak aturan bisnis di server → kembalikan ke kebenaran server
        p.outbox.shift();
        this.toast('Ditolak server: ' + res.msg, 'bad');
        if (op.sessionId && !this.pendingFor(op.sessionId)) {
          const r2 = await Server.session(auth.token, op.sessionId);
          if (r2.ok && r2.snap) p.sessions[op.sessionId] = this.fromServer(r2.snap);
        }
        await this.persist(); this.emit('data');
      }
    } finally { this.running = false; }
  }
  backoff(n) { return Math.min(30000, 1000 * 2 ** (n - 1)); }
  applyConflict(op, c) {
    const p = this.part(), s = p.sessions[op.sessionId];
    this.toast(`Konflik: sesi diubah di tablet lain. Isian Anda disimpan sebagai v${c.to}, v${c.from} tidak ditimpa.`, 'warn');
    for (const o of p.outbox) if (o.sessionId === op.sessionId && o.type === 'saveDraft' && o.versionId === op.versionId) o.versionId = c.newVersionId;
    if (s) {
      const old = s.versions.find(v => v.id === op.versionId);
      if (old && !s.versions.find(v => v.id === c.newVersionId))
        s.versions.push({ id: c.newVersionId, sessionId: s.session.id, no: c.to, state: 'DRAFT', data: clone(old.data), rev: 1, serverRev: 1, createdAt: Clock.iso(), updatedAt: Clock.iso(), note: 'Konflik — versi terpisah' });
    }
  }
  mergeServer(snap) {
    const p = this.part(), sid = snap.session.id, local = p.sessions[sid];
    if (!this.pendingFor(sid) || !local) { p.sessions[sid] = this.fromServer(snap); return; }
    // masih ada perubahan lokal yang menunggu: pertahankan isian lokal, perbarui info server saja
    for (const sv of snap.versions) {
      const lv = local.versions.find(v => v.id === sv.id);
      if (lv) { lv.serverRev = sv.rev; lv.rev = sv.rev; if (sv.consent) lv.consent = sv.consent; }
      else local.versions.push(Object.assign(clone(sv), { serverRev: sv.rev }));
    }
  }
  async wipe() { // simulasi tablet hilang / diganti
    this.stop(); await this.kv.destroy();
    this.st = { auth: null, locked: null, part: {} }; await this.persist(); this.heartbeat(); this.emit('auth');
  }
}
