/* remote.js — adapter ke backend sungguhan: tablet → HTTPS → N8N webhook → Postgres api.handle
   Antarmukanya sama dengan server simulasi (server.js), sehingga tablet.js / ui.js / admin.js
   tidak perlu tahu sedang memakai yang mana. Kontrak: backend/README.md (draft B5).       */
'use strict';

const RemoteServer = (() => {
  const cfg = { endpoint: '', apiKey: '', timeoutMs: 15000 };
  let usersCache = [], lastToken = null;
  const n8n = { mode: 'remote', attempts: {}, dupBlocked: 0, lastEvents: [] };

  function online(deviceId) {
    const m = /^Tablet-([AB])$/.exec(deviceId || '');
    if (m) return Sim.wifi[m[1]];
    return UI.tablet ? UI.tablet.online : true;
  }
  async function call(body, deviceId) {
    if (body.token) lastToken = body.token;
    if (!online(deviceId || body.device_id)) return { ok: false, code: 'NET', msg: 'Tidak ada koneksi WiFi' };
    if (!cfg.endpoint) return { ok: false, code: 'NET', msg: 'Endpoint server belum diatur' };
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
    try {
      const res = await fetch(cfg.endpoint, {
        method: 'POST', signal: ctl.signal, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-TA-App-Key': cfg.apiKey },
        body: JSON.stringify(body),
      });
      let json = null;
      try { json = await res.json(); } catch (e) { /* bukan JSON */ }
      if (json && typeof json === 'object' && 'ok' in json) return json;
      if (res.status >= 500) return { ok: false, code: 503, msg: `Server ${res.status}` };
      if (res.status === 401 || res.status === 403) return { ok: false, code: 'KEY', msg: `Ditolak gateway (${res.status}) — cek API key` };
      return { ok: false, code: 503, msg: `Respons tidak dikenal (HTTP ${res.status})` };
    } catch (e) {
      return e.name === 'AbortError' ? { ok: false, code: 'TIMEOUT', msg: 'Server tidak menjawab (timeout)' } : { ok: false, code: 'NET', msg: 'Gagal terhubung ke server' };
    } finally { clearTimeout(timer); }
  }
  const uname = id => (usersCache.find(u => u.id === id) || {}).name || id;

  return {
    remote: true, n8n,
    configure(o) { Object.assign(cfg, o); },
    get config() { return Object.assign({}, cfg); },
    async init() { },
    async reset() { },
    users() { return usersCache; },
    async loadUsers(token) { const r = await call({ action: 'users', token }); if (r.ok) usersCache = r.users; return r; },
    async probe() { // cek endpoint terjangkau & API key diterima
      const r = await call({ action: 'ping', token: 'x' });
      if (r.code === 401) return { ok: true, msg: 'Server terjangkau, API key diterima.' };
      return { ok: false, msg: r.msg || 'Tidak terjangkau' };
    },

    async login(userId, pin, deviceId) {
      const r = await call({ action: 'login', user_id: userId, pin, device_id: deviceId }, deviceId);
      if (r.ok) await this.loadUsers(r.token);
      return r;
    },
    logout(token) { return call({ action: 'logout', token }); },
    ping(token) { return call({ action: 'ping', token }); },
    webhook(op, token, deviceId) { return call({ action: 'op', token, device_id: deviceId, op }, deviceId); },
    status(key, token) { return call({ action: 'status', token, key }); },
    pull(token) { return call({ action: 'pull', token }); },
    session(token, sid) { return call({ action: 'session', token, session_id: sid }); },

    // ---------- konsol ----------
    all(token) { return call({ action: 'admin_list', token }); },
    archive(token, sid, reason) { return call({ action: 'archive', token, session_id: sid, reason }); },
    adminSoftDelete(token, sid, reason) { return call({ action: 'admin_soft_delete', token, session_id: sid, reason }); },
    setDealOwner(token, sid, owner) { return call({ action: 'set_deal_owner', token, session_id: sid, deal_owner: owner }); },
    consentText(token) { return call({ action: 'consent_text', token }); },
    changePin(token, oldPin, newPin) { return call({ action: 'change_pin', token, old_pin: oldPin, new_pin: newPin }); },
    async createUsers(token, rows, via) {
      const r = rows.length === 1 && via !== 'impor CSV'
        ? await call({ action: 'user_create', token, user_id: rows[0].id, name: rows[0].name })
        : await call({ action: 'user_import', token, rows });
      await this.loadUsers(token); return r;
    },
    async resetPin(token, userId) { const r = await call({ action: 'user_reset_pin', token, user_id: userId }); await this.loadUsers(token); return r; },
    async setUserActive(token, userId, active) { const r = await call({ action: 'set_user_active', token, user_id: userId, active }); await this.loadUsers(token); return r; },
    createPrivacy(token, q) { return call({ action: 'privacy_create', token, session_id: q.sessionId, type: q.type, channel: q.channel, reason: q.reason }); },
    approvePrivacy(token, id) { return call({ action: 'privacy_approve', token, request_id: id }); },
    executePrivacy(token, id) { return call({ action: 'privacy_execute', token, request_id: id }); },
    hardDeleteDirect(token, sid) { return call({ action: 'hard_delete', token, session_id: sid }); },     // tidak ada di API → ditolak & dicatat
    tamperAudit(token, seq, mode) { return call({ action: mode === 'edit' ? 'audit_update' : 'audit_delete', token, seq }); }, // idem
    async privacyList(token) {
      const r = await call({ action: 'privacy_list', token });
      if (!r.ok) return r;
      return { ok: true, list: r.list.map(x => ({
        id: x.id, sessionId: x.session_id, type: x.type, channel: x.channel, reason: x.reason, status: x.status, createdAt: x.created_at, executedAt: x.executed_at,
        approvals: Object.assign({}, x.owner_approved_at ? { owner: { by: x.owner_approved_by, at: x.owner_approved_at } } : {},
          x.eksekutor_auth_at ? { eksekutor: { by: x.eksekutor_auth_by, at: x.eksekutor_auth_at } } : {}),
      })).reverse() };
    },
    async auditLog(token) {
      const r = await call({ action: 'audit_list', token });
      if (!r.ok) return r;
      return { ok: true, log: r.log.map(e => ({ seq: e.seq, at: e.at, actor: e.actor, actorName: uname(e.actor), role: e.role, action: e.action, entity: e.entity,
        from: e.from_state, to: e.to_state, reason: e.reason, detail: e.detail, hash: (e.hash || '').slice(0, 16) })).reverse() };
    },
    async verifyChain() {
      const r = await call({ action: 'verify_audit', token: lastToken });
      if (!r.ok) return { ok: false, at: '?' };
      return r.chain.ok ? { ok: true, n: r.chain.entries } : { ok: false, at: r.chain.broken_at };
    },
    async metrics(token) {
      const [r, all] = await Promise.all([call({ action: 'metrics', token }), call({ action: 'admin_list', token })]);
      if (!r.ok) return r;
      const m = r.m;
      return { ok: true, m: {
        summary: { sessions: m.sessions, cancelled: m.cancelled, avgDurationMs: m.avg_minutes_to_signed == null ? null : m.avg_minutes_to_signed * 60000,
          avgReqPct: m.avg_required_pct, finalisationPct: m.finalisation_pct, avgRevisions: m.avg_revisions_per_final == null ? null : Number(m.avg_revisions_per_final),
          resumePct: m.resume_success_pct, resumeN: m.resume_sessions || 0, flagged: m.flagged, deletedByRequest: m.deleted_by_client_request },
        rows: m.per_session.map(x => ({ id: x.id, deal: x.deal || '(tanpa nama)', ta: x.ta, flow: x.flow, state: x.state, cancelled: x.cancelled, archived: x.archived,
          durationMs: x.minutes_to_signed == null ? null : x.minutes_to_signed * 60000, reqPct: x.req_total ? Math.round(x.req_done / x.req_total * 100) : 0,
          reqDone: x.req_done, reqTotal: x.req_total, signed: x.signed, revisions: x.revisions, days: x.days, conflict: x.conflict, flagged: x.flagged, personalDeleted: x.personal_deleted })),
        deletedByRequest: (all.ok ? all.deletedByRequest : []).map(d => ({ sessionId: d.session_id, finalState: d.final_state, versionCount: d.version_count, deletedAt: d.deleted_at, requestId: d.request_id })),
      } };
    },
    async backups() { return { ok: true, list: [], remote: true }; },
    async dump() { return { ok: true, db: null, remote: true }; },
    rawDb() { return null; },
  };
})();
