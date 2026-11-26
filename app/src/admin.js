/* admin.js — konsol Owner / Eksekutor / Reviewer (online, langsung ke server) */
'use strict';

const Admin = { tab: 'sesi', sel: null, data: null, filter: '', dbTable: 'sessions', tests: [] };

async function adminLoad() {
  const tok = UI.tablet.st.auth.token;
  const [all, pr, lg, mt, bk, dm] = await Promise.all([Server.all(tok), Server.privacyList(tok), Server.auditLog(tok), Server.metrics(tok), Server.backups(tok), Server.dump(tok), Server.loadUsers ? Server.loadUsers(tok) : null]);
  if (!all.ok) { if (all.code === 401) await UI.tablet.lock(all.msg); return null; }
  Admin.data = { user: UI.tablet.st.auth.userId, all, pr: pr.list, log: lg.log, m: mt.m, backups: bk.list, dump: dm.db };
  return Admin.data;
}
function viewAdmin() {
  const a = UI.tablet.st.auth;
  const root = h('div', { class: 'content', id: 'admin' }, Admin.data && Admin.data.user === a.userId ? adminBody() : h('p', { class: 'muted' }, 'Memuat data dari server…'));
  if (!UI.tablet.online) root.replaceChildren(h('div', { class: 'banner warn' }, 'Konsol butuh koneksi ke server. Nyalakan WiFi tablet ini.'));
  else adminLoad().then(d => { if (!document.body.contains(root)) return; const y = root.scrollTop; if (d) { root.replaceChildren(adminBody()); root.scrollTop = y; } else render(); });
  const tabs = [['sesi', 'Sesi'], ['privasi', 'Privasi (A4)'], ['audit', 'Audit log'], ['metrik', 'Metrik'], ['db', 'DB staging'], ['uji', 'Uji aturan'], ['akun', 'Kelola akun'], ['backup', 'Backup']].filter(([k]) => !(DEPLOY.production && (k === 'db' || k === 'uji')));
  if (DEPLOY.production && (Admin.tab === 'db' || Admin.tab === 'uji')) Admin.tab = 'sesi';
  return [topBar(h('span', { class: 'chip muted' }, 'Konsol ' + ROLE_LABEL[a.role] + (a.role === 'REVIEWER' ? ' · lihat saja' : ''))),
    h('div', { class: 'tabs' }, tabs.map(([k, l]) => h('button', { class: Admin.tab === k ? 'cur' : '', onclick: () => { Admin.tab = k; render(); } }, l))), root];
}
function adminBody() {
  switch (Admin.tab) {
    case 'sesi': return adminSessions();
    case 'privasi': return adminPrivacy();
    case 'audit': return adminAudit();
    case 'metrik': return adminMetrics();
    case 'db': return adminDb();
    case 'uji': return adminTests();
    case 'akun': return adminAccounts();
    case 'backup': return adminBackups();
  }
}
const isReviewer = () => UI.tablet.st.auth.role === 'REVIEWER';
const tok = () => UI.tablet.st.auth.token;
async function adminAct(p, okMsg) { const r = await p; if (!r.ok) toast(r.msg, 'bad'); else { toast(okMsg, 'ok'); } render(); return r; }

function adminSessions() {
  const { all } = Admin.data;
  const rows = all.sessions.sort((x, y) => y.session.createdAt > x.session.createdAt ? 1 : -1);
  const sel = Admin.sel && rows.find(r => r.session.id === Admin.sel);
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:12px' }, h('h2', { class: 'grow' }, 'Semua sesi discovery'), h('span', { class: 'small' }, `${rows.length} record aktif di DB · ${all.deletedByRequest.length} dihapus atas permintaan client`)),
    h('div', { class: 'scrollx' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, ['Session ID', 'Deal Name', 'TA', 'Deal Owner', 'Flow', 'Status', 'Versi', 'Disetujui', 'Dibuat'].map(x => h('th', null, x)))),
      h('tbody', null, rows.map(r => {
        const a = Rules.activeVersion(r.versions) || r.versions[0], st = Rules.sessionState(r.session, r.versions);
        return h('tr', { class: 'click', onclick: () => { Admin.sel = r.session.id; render(); } },
          h('td', { class: 'mono' }, r.session.id), h('td', null, a ? a.data.h_dealname || '—' : '—'), h('td', null, userName(r.session.createdBy)),
          h('td', null, userName(r.session.dealOwner)), h('td', null, r.session.flow || '—'), h('td', null, stateChip(st)),
          h('td', null, r.versions.map(v => 'v' + v.no + (v.state === 'SUPERSEDED' ? 'ˢ' : '')).join(' ')),
          h('td', null, r.session.flag ? h('span', { class: 'chip warn' }, 'flag') : null, (r.session.hiddenBy || []).length ? h('span', { class: 'chip muted' }, 'hidden oleh TA') : null,
            r.session.personalDeleted ? h('span', { class: 'chip bad' }, 'data pribadi dihapus') : null),
          h('td', null, fmtDT(r.session.createdAt)));
      })))),
    sel ? adminDetail(sel) : h('p', { class: 'small', style: 'margin-top:12px' }, 'Pilih baris untuk melihat detail, semua versi (termasuk Superseded), dan aksi.'));
}
function adminDetail(r) {
  const s = r.session, me = UI.tablet.st.auth, u = { id: me.userId, role: me.role };
  const owners = Server.users().filter(x => x.role === 'TA' || x.role === 'OWNER');
  const dOwn = h('select', { class: 'in', style: 'max-width:260px', disabled: isReviewer() }, owners.map(o => h('option', { value: o.id, selected: o.id === s.dealOwner }, o.name)));
  return h('div', { class: 'card stack', style: 'margin-top:16px' },
    h('div', { class: 'row' }, h('h3', { class: 'grow' }, s.id), stateChip(Rules.sessionState(s, r.versions))),
    s.flag ? h('div', { class: 'banner warn' }, `Flag/request archive oleh ${userName(s.flag.by)} (${fmtDT(s.flag.at)}): ${s.flag.reason}`) : null,
    s.archived ? h('div', { class: 'banner info' }, `Diarsipkan oleh ${userName(s.archived.by)} (${fmtDT(s.archived.at)}): ${s.archived.reason}`) : null,
    s.deleted ? h('div', { class: 'banner info' }, `Dibatalkan (soft delete) oleh ${userName(s.deleted.by)} (${fmtDT(s.deleted.at)}) ${s.deleted.reason ? '— ' + s.deleted.reason : ''}`) : null,
    (s.hiddenBy || []).length ? h('div', { class: 'small' }, 'Disembunyikan dari daftar: ' + s.hiddenBy.map(userName).join(', ') + ' (status tidak berubah, tetap dihitung).') : null,
    h('table', { class: 't' }, h('thead', null, h('tr', null, ['Versi', 'Status', 'Dibuat', 'Disetujui client', 'Persetujuan', 'Catatan'].map(x => h('th', null, x)))),
      h('tbody', null, r.versions.slice().reverse().map(v => h('tr', { class: 'click', onclick: () => adminShowVersion(r, v) },
        h('td', null, 'v' + v.no), h('td', null, stateChip(v.state), v.deleted ? h('span', { class: 'chip muted' }, 'dibatalkan') : null),
        h('td', null, fmtDT(v.createdAt)), h('td', null, fmtDT(v.signedAt)),
        h('td', { class: 'mono' }, v.consent ? `${v.consent.version} · ${userName(v.consent.ta)}` : '—'),
        h('td', { class: 'small' }, v.note || ''))))),
    isReviewer() ? h('div', { class: 'banner info' }, 'Mode Reviewer: hanya melihat. Tidak ada aksi ubah atau hapus (A1 §3).') :
      h('div', { class: 'stack' },
        h('div', { class: 'row' }, h('b', null, 'Deal Owner:'), dOwn, h('button', { class: 'btn sm', onclick: () => adminAct(Server.setDealOwner(tok(), s.id, dOwn.value), 'Deal Owner diubah & tercatat di log.') }, 'Simpan')),
        h('div', { class: 'row' },
          h('button', { class: 'btn', disabled: !Rules.can(u, 'archive', s, r.versions).ok, onclick: async () => { const x = await askReason('Arsipkan record', 'Soft archive: record tetap tersimpan dan tetap dihitung di metrik.'); if (x) adminAct(Server.archive(tok(), s.id, x), 'Record diarsipkan.'); } }, 'Arsipkan (soft archive)…'),
          h('button', { class: 'btn danger', disabled: !Rules.can(u, 'softDelete', s, r.versions).ok, title: Rules.can(u, 'softDelete', s, r.versions).msg || '', onclick: async () => { const x = await askReason('Batalkan sesi (soft delete)', 'Hanya untuk Draft / Final Candidate.'); if (x) adminAct(Server.adminSoftDelete(tok(), s.id, x), 'Sesi dibatalkan.'); } }, 'Batalkan (Draft/FC)…'),
          h('button', { class: 'btn', onclick: () => privacyDialog(s.id) }, 'Catat permintaan privasi…'))));
}
function adminShowVersion(r, v) {
  modal(`${r.session.id} · v${v.no} — ${STATE[v.state]}`, h('div', null,
    summaryView(r.session, v.data),
    v.consent ? h('div', null, h('h4', null, 'Persetujuan client (klik)'),
      h('table', { class: 't' }, h('tbody', null, [['Versi teks', v.consent.version], ['Waktu OK di tablet', fmtDT(v.consent.acceptedAtDevice)], ['Diterima server', fmtDT(v.consent.acceptedAt)],
        ['TA yang bertugas', userName(v.consent.ta)], ['Perangkat', v.consent.device], ['ID sesi', r.session.id], ['Hash isi', v.contentHash]].map(([k, x]) =>
        h('tr', null, h('td', { class: 'small' }, k), h('td', { class: 'mono' }, String(x == null ? '—' : x))))))) : null), null, true);
}

// ---------- privasi ----------
async function privacyDialog(sid) {
  let type = 'soft_archive';
  const types = [['soft_archive', 'Soft archive', 'Default; penghentian penggunaan. Approver: Eksekutor.'], ['hard_delete_personal', 'Hard delete data pribadi', 'Sejak persetujuan klik, TA App tidak menyimpan nama/gambar client: eksekusi hanya mencatat permintaan + hash. Butuh approval Owner. (A4 perlu disesuaikan.)'], ['hard_delete_record', 'Hard delete seluruh record', 'Butuh dua otorisasi: Owner + Eksekutor.']];
  const box = h('div', { class: 'stack' }, types.map(([k, t, d]) => {
    const b = h('button', { class: 'opt' + (k === type ? ' sel' : ''), style: 'width:100%;flex-direction:column;align-items:flex-start', onclick: () => { type = k; box.querySelectorAll('.opt').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); } }, h('span', null, t), h('span', { class: 'small', style: 'color:inherit;font-weight:400' }, d));
    return b;
  }));
  const ch = h('select', { class: 'in' }, ['Tatap muka', 'Email', 'Telepon', 'WhatsApp'].map(x => h('option', null, x)));
  const rs = h('textarea', { class: 'in', placeholder: 'Isi permintaan (apa yang diminta dihapus) + catatan' });
  const r = await modal('Catat permintaan privasi client (A4 §3)', h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'Permintaan masuk lewat TA → Owner/Eksekutor (bukan self-service di app). Catat di sini untuk approval & eksekusi dengan log.'), box,
    h('div', null, h('div', { class: 'small' }, 'Kanal permintaan'), ch), rs),
    [{ t: 'Batal', v: null }, { t: 'Catat permintaan', cls: 'primary', v: () => true }]);
  if (!r) return;
  const res = await Server.createPrivacy(tok(), { sessionId: sid, type, channel: ch.value, reason: rs.value, requestDate: Clock.iso() });
  if (!res.ok) return toast(res.msg, 'bad');
  toast(`Permintaan ${res.id} dicatat.`, 'ok'); Admin.tab = 'privasi'; render();
}
function adminPrivacy() {
  const { pr, log } = Admin.data, role = UI.tablet.st.auth.role;
  const T = { soft_archive: 'Soft archive', hard_delete_personal: 'Hard delete data pribadi', hard_delete_record: 'Hard delete seluruh record' };
  const execs = log.filter(e => /^PRIVASI_(SOFT|HARD)|^ARSIP$/.test(e.action)).slice().reverse();
  return h('div', { class: 'stack' },
    h('h2', null, 'Permintaan privasi client'),
    h('p', { class: 'small' }, 'Matriks A4 §4.1: soft archive → Eksekutor · hard delete data pribadi → approval Owner · hard delete seluruh record → Owner + Eksekutor. Eksekusi selalu oleh Eksekutor, dengan log.'),
    pr.length ? h('table', { class: 't' }, h('thead', null, h('tr', null, ['ID', 'Record', 'Jenis', 'Kanal', 'Isi', 'Approval', 'Status', ''].map(x => h('th', null, x)))),
      h('tbody', null, pr.slice().reverse().map(q => h('tr', null,
        h('td', { class: 'mono' }, q.id), h('td', { class: 'mono' }, q.sessionId), h('td', null, T[q.type]), h('td', null, q.channel), h('td', { class: 'small' }, q.reason),
        h('td', { class: 'small' }, `Owner: ${q.approvals.owner ? '✓ ' + fmtDT(q.approvals.owner.at) : '—'}`, h('br'), `Eksekutor: ${q.approvals.eksekutor ? '✓ ' + fmtDT(q.approvals.eksekutor.at) : '—'}`),
        h('td', null, h('span', { class: 'chip ' + (q.status === 'dieksekusi' ? 'ok' : 'warn') }, q.status)),
        h('td', null, isReviewer() || q.status === 'dieksekusi' ? null : h('div', { class: 'row' },
          q.type !== 'soft_archive' && !q.approvals[role === 'OWNER' ? 'owner' : 'eksekutor'] ? h('button', { class: 'btn sm', onclick: () => adminAct(Server.approvePrivacy(tok(), q.id), 'Approval tercatat.') }, role === 'OWNER' ? 'Approve (Owner)' : 'Otorisasi (Eksekutor)') : null,
          h('button', { class: 'btn sm danger', onclick: async () => {
            const ok = await modal('Eksekusi ' + T[q.type], h('p', null, q.type === 'soft_archive' ? 'Record diarsipkan, tetap dihitung di metrik.' : 'Tidak bisa dibatalkan. Hash tetap tersimpan di audit log.'), [{ t: 'Batal', v: false }, { t: 'Eksekusi', cls: 'danger', v: true }]);
            if (ok) adminAct(Server.executePrivacy(tok(), q.id), 'Dieksekusi & tercatat di audit log.');
          } }, 'Eksekusi')))))))
      : h('div', { class: 'empty' }, 'Belum ada permintaan. Catat dari tab Sesi → pilih record → "Catat permintaan privasi…".'),
    h('h3', { style: 'margin-top:18px' }, 'View Reviewer: eksekusi hard delete / soft archive terbaru (A4 §8)'),
    h('p', { class: 'small' }, 'Untuk cek mingguan A4 §3.5: (a) data pribadi terhapus, (b) hash tersimpan, (c) siapa/kapan/alasan, (d) kategori metrik. Tanpa akses langsung ke DB produksi.'),
    execs.length ? h('table', { class: 't' }, h('thead', null, h('tr', null, ['#', 'Waktu', 'Oleh', 'Aksi', 'Record', 'Alasan', 'Detail (hash)'].map(x => h('th', null, x)))),
      h('tbody', null, execs.map(e => h('tr', null, h('td', null, e.seq), h('td', null, fmtDT(e.at)), h('td', null, e.actorName), h('td', null, e.action), h('td', { class: 'mono' }, e.entity), h('td', { class: 'small' }, e.reason || ''), h('td', { class: 'small mono' }, e.detail || '')))))
      : h('p', { class: 'muted' }, 'Belum ada eksekusi.'));
}

// ---------- audit ----------
function adminAudit() {
  const log = Admin.data.log.slice().reverse().filter(e => !Admin.filter || JSON.stringify(e).toLowerCase().includes(Admin.filter.toLowerCase()));
  const res = h('span', { class: 'small' });
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:10px' }, h('h2', { class: 'grow' }, `Audit log (${Admin.data.log.length} entri, append-only)`),
      h('input', { class: 'in', style: 'max-width:260px', placeholder: 'Cari…', value: Admin.filter, oninput: e => { Admin.filter = e.target.value; clearTimeout(Admin._ft); Admin._ft = setTimeout(() => { const y = document.activeElement; render(); }, 350); } }),
      h('button', { class: 'btn sm', onclick: async () => { const r = await Server.verifyChain(); res.textContent = r.ok ? `✓ Rantai hash utuh (${r.n} entri)` : `✗ Rantai rusak di entri #${r.at}`; } }, 'Verifikasi rantai hash'), res),
    h('div', { class: 'scrollx' }, h('table', { class: 't' }, h('thead', null, h('tr', null, ['#', 'Waktu', 'Aktor', 'Peran', 'Aksi', 'Entitas', 'Dari → Ke', 'Alasan', 'Detail', 'Hash'].map(x => h('th', null, x)))),
      h('tbody', null, log.slice(0, 300).map(e => h('tr', null, h('td', null, e.seq), h('td', { class: 'small' }, fmtDT(e.at)), h('td', null, e.actorName || e.actor), h('td', { class: 'small' }, e.role),
        h('td', null, h('span', { class: 'chip ' + (e.action === 'DITOLAK' ? 'bad' : e.action.startsWith('PRIVASI') ? 'warn' : 'muted') }, e.action)), h('td', { class: 'mono' }, e.entity),
        h('td', { class: 'small' }, e.from || e.to ? `${e.from || '—'} → ${e.to || '—'}` : ''), h('td', { class: 'small' }, e.reason || ''), h('td', { class: 'small' }, e.detail || ''), h('td', { class: 'mono' }, e.hash)))))));
}

// ---------- metrik ----------
function adminMetrics() {
  const { summary: s, rows, deletedByRequest } = Admin.data.m;
  const pct = x => x == null ? '—' : Math.round(x) + '%';
  const k = (v, l, d) => h('div', { class: 'kpi', title: d || '' }, h('div', { class: 'v' }, v), h('div', { class: 'k' }, l));
  return h('div', null,
    h('h2', { style: 'margin-bottom:12px' }, 'Leading indicators (A2 §5.1)'),
    h('div', { class: 'kpis' },
      k(fmtDur(s.avgDurationMs), 'Waktu rata-rata per sesi', 'Dari buka sesi sampai versi pertama Signed'),
      k(pct(s.avgReqPct), 'Tingkat field Wajib terisi', 'Rata-rata % Wajib terisi pada versi aktif'),
      k(pct(s.finalisationPct), 'Tingkat finalisasi', '% sesi yang sampai Signed'),
      k(s.avgRevisions == null ? '—' : s.avgRevisions.toFixed(1), 'Revisi per final', 'Nomor versi Signed pertama − 1'),
      k(pct(s.resumePct), `Resume berhasil (${s.resumeN} sesi lintas hari)`, 'Sesi aktif ≥2 hari tanpa konflik versi'),
      k(s.flagged, 'Flag / request archive', 'Sinyal kesehatan proses')),
    h('p', { class: 'small' }, `${s.sessions} sesi dihitung · ${s.cancelled} dibatalkan (soft delete, tidak masuk penyebut) · soft archive & hard delete data pribadi tetap dihitung · `, h('b', null, `${s.deletedByRequest} record dihapus atas permintaan client`), ' (kategori terpisah, keluar dari metrik utama — A4 §6).'),
    h('h3', { style: 'margin:16px 0 8px' }, 'Per sesi (untuk cek manual TC-M1)'),
    h('div', { class: 'scrollx' }, h('table', { class: 't' }, h('thead', null, h('tr', null, ['Session', 'Deal', 'TA', 'Status', 'Wajib', 'Durasi s/d Signed', 'Revisi', 'Hari aktif', 'Flag', 'Catatan'].map(x => h('th', null, x)))),
      h('tbody', null, rows.map(r => h('tr', null, h('td', { class: 'mono' }, r.id), h('td', null, r.deal), h('td', null, userName(r.ta)), h('td', null, stateChip(r.state)),
        h('td', null, `${r.reqDone}/${r.reqTotal} (${r.reqPct}%)`), h('td', null, fmtDur(r.durationMs)), h('td', null, r.revisions == null ? '—' : r.revisions), h('td', null, r.days),
        h('td', null, r.flagged ? 'ya' : ''), h('td', { class: 'small' }, [r.cancelled ? 'dibatalkan' : '', r.archived ? 'diarsipkan' : '', r.personalDeleted ? 'data pribadi dihapus' : '', r.conflict ? 'ada konflik' : ''].filter(Boolean).join(', '))))))),
    deletedByRequest.length ? [h('h3', { style: 'margin:16px 0 8px' }, 'Kategori: dihapus atas permintaan client'),
      h('table', { class: 't' }, h('tbody', null, deletedByRequest.map(d => h('tr', null, h('td', { class: 'mono' }, d.sessionId), h('td', null, 'status akhir ' + d.finalState), h('td', null, d.versionCount + ' versi'), h('td', null, 'dihapus ' + fmtDT(d.deletedAt)), h('td', { class: 'mono' }, d.requestId)))))] : null);
}

// ---------- DB staging ----------
const SQL_HINTS = `-- Query verifikasi di DB PBC (schema ta, lihat backend/README.md)
-- TC-G4: versi final = yang ditandatangani
SELECT f.session_id, f.version_no, f.data = v.data AND f.content_hash = v.content_hash AS cocok
FROM ta.discovery_final f JOIN ta.versions v ON v.session_id = f.session_id AND v.no = f.version_no;
-- TC-G5c: tidak ada duplikat per sesi-versi (harus 0 baris)
SELECT session_id, version_no, count(*) FROM ta.discovery_final GROUP BY 1, 2 HAVING count(*) > 1;
-- TC-G5b: operasi dari tablet benar tercatat
SELECT key, op_type, session_id, at FROM ta.processed_requests ORDER BY at DESC LIMIT 20;
-- TC-A7 / A4 §3.5: cek mingguan eksekusi privasi
SELECT * FROM api.v_privacy_check;
-- TC-A2: rantai audit utuh
SELECT ta.verify_audit_chain();`;
function adminDb() {
  const d = Admin.data.dump;
  if (!d) return h('div', { class: 'stack' }, h('h2', null, 'DB PBC (Postgres)'),
    h('div', { class: 'banner info' }, 'Mode API: konsol tidak membaca tabel mentah (N8N hanya punya hak EXECUTE api.handle). Untuk verifikasi langsung, Eksekutor menjalankan query di bawah lewat psql di staging; Reviewer memakai view api.v_privacy_check.'),
    h('pre', { class: 'json' }, SQL_HINTS));
  const tables = ['sessions', 'versions', 'consents', 'consentTexts', 'discovery_final', 'audit', 'privacyRequests', 'deletedByRequest', 'processed', 'tokens', 'backups'];
  const v = d[Admin.dbTable];
  const n = Array.isArray(v) ? v.length : Object.keys(v || {}).length;
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:10px' }, h('h2', { class: 'grow' }, 'DB staging (simulasi DB PBC)'), h('span', { class: 'small' }, 'Data contoh fiktif. Gambar tanda tangan ditampilkan sebagai ukuran saja.')),
    h('div', { class: 'opts', style: 'margin-bottom:10px' }, tables.map(t => h('button', { class: 'opt' + (t === Admin.dbTable ? ' sel' : ''), onclick: () => { Admin.dbTable = t; render(); } }, t))),
    h('p', { class: 'small' }, `${Admin.dbTable}: ${n} baris`),
    h('pre', { class: 'json' }, JSON.stringify(v, null, 2)),
    h('h3', { style: 'margin:16px 0 8px' }, 'Query verifikasi (untuk versi Postgres)'), h('pre', { class: 'json' }, SQL_HINTS));
}

// ---------- uji aturan (negatif) ----------
function adminTests() {
  const all = Admin.data.all.sessions;
  const signed = all.find(r => r.versions.some(v => v.state === 'SIGNED'));
  const any = all[0];
  const run = async (name, p) => { const r = await p; Admin.tests.unshift({ name, ok: !r.ok, msg: r.ok ? 'BERHASIL (tidak diharapkan!)' : r.msg, at: Clock.iso() }); render(); };
  const tests = [
    ['TC-V3 · Ubah isi versi Signed lewat API', signed, () => Server.webhook({ key: uid('t_'), type: 'saveDraft', sessionId: signed.session.id, versionId: signed.versions.find(v => v.state === 'SIGNED').id, data: { h_dealname: 'DIUBAH' } }, tok(), 'Konsol')],
    ['TC-A2 · Hapus entri audit log #1', true, () => Server.tamperAudit(tok(), 1, 'delete')],
    ['TC-A2 · Ubah entri audit log #1', true, () => Server.tamperAudit(tok(), 1, 'edit')],
    ['TC-P8 · Hard delete langsung tanpa approval Owner', any, () => Server.hardDeleteDirect(tok(), any.session.id)],
    ['TC-P7 · Hard delete via jalur tablet', any, () => Server.webhook({ key: uid('t_'), type: 'hardDelete', sessionId: any.session.id }, tok(), 'Konsol')],
    ['TC-P6 · Reviewer mencoba mengarsipkan', isReviewer() && any, () => Server.archive(tok(), any.session.id, 'uji')],
  ];
  return h('div', { class: 'stack' },
    h('h2', null, 'Uji aturan (negatif)'),
    h('p', { class: 'small' }, `Menjalankan aksi terlarang langsung ke server sebagai ${UI.tablet.st.auth.name}. Hasil yang diharapkan: DITOLAK, dan penolakan tercatat di audit log. Uji untuk TA ada di panel simulasi (atas) saat TA membuka sesi.`),
    h('div', { class: 'row' }, tests.map(([n, need, fn]) => h('button', { class: 'btn sm', disabled: !need, title: need ? '' : 'Butuh data contoh (misalnya sesi Signed)', onclick: () => run(n, fn()) }, n))),
    Admin.tests.length ? h('table', { class: 't' }, h('tbody', null, Admin.tests.map(t => h('tr', null, h('td', null, t.ok ? h('span', { class: 'chip ok' }, 'DITOLAK ✓') : h('span', { class: 'chip bad' }, 'LOLOS ✗')), h('td', null, t.name), h('td', { class: 'small' }, t.msg))))) : null);
}

// ---------- kelola akun ----------
const fmtAgo = iso => iso ? fmtDT(iso) : '—';
function downloadText(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + text], { type: type || 'text/csv;charset=utf-8' })), download: name });
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const csvCell = v => /[",;\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);

/** Tampilkan PIN awal SEKALI. Setelah ditutup, PIN tidak bisa dilihat lagi (hanya hash yang tersimpan). */
async function showInitialPins(created, title) {
  const many = created.length > 1;
  const body = h('div', { class: 'stack' },
    h('div', { class: 'banner warn' }, h('b', null, 'PIN awal hanya tampil sekali. '), 'Berikan langsung ke masing-masing TA (tatap muka atau pesan pribadi, bukan grup). Saat login pertama, TA wajib membuat PIN pribadi.'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, ['Nama', 'ID pengguna', 'PIN awal'].map(x => h('th', null, x)))),
      h('tbody', null, created.map(c => h('tr', null, h('td', null, c.name), h('td', { class: 'mono' }, c.id), h('td', { class: 'mono', style: 'font-size:18px;letter-spacing:2px' }, c.pin))))),
    many ? h('p', { class: 'small' }, 'File daftar PIN berisi PIN awal: simpan sementara, bagikan, lalu hapus file-nya.') : null);
  const acts = [{ t: 'Sudah dicatat, tutup', cls: 'primary', v: 'close' }];
  if (many) acts.unshift({ t: 'Unduh daftar PIN (CSV)', v: 'csv' });
  for (;;) {
    const r = await modal(title, body, acts, true);
    if (r === 'csv') { downloadText(`pin-awal-${Clock.iso().slice(0, 10)}.csv`, 'ID,Nama,PIN awal\n' + created.map(c => [c.id, c.name, c.pin].map(csvCell).join(',')).join('\n')); continue; }
    if (r === 'close') return;
    // ditutup tanpa tombol: tanya dulu, supaya PIN tidak hilang tanpa sengaja
    const sure = await modal('Tutup tanpa mencatat?', h('p', null, 'PIN awal tidak bisa dilihat lagi. Bila terlewat, gunakan Reset PIN.'), [{ t: 'Kembali', v: false }, { t: 'Tutup', cls: 'danger', v: true }]);
    if (sure) return;
  }
}

async function addUserDialog() {
  let v = { id: '', name: '' };
  for (;;) {
    const idIn = h('input', { class: 'in', id: 'nu-id', value: v.id, placeholder: 'mis. ta-putu', autocapitalize: 'none', spellcheck: false });
    const nmIn = h('input', { class: 'in', id: 'nu-name', value: v.name, placeholder: 'Nama lengkap' });
    const r = await modal('Tambah akun TA', h('div', { class: 'stack' },
      h('label', { class: 'small' }, 'ID pengguna'), idIn,
      h('p', { class: 'small' }, '2–32 karakter: huruf kecil, angka, titik, minus, garis bawah. ID tidak rahasia dan tidak bisa diubah.'),
      h('label', { class: 'small' }, 'Nama'), nmIn,
      h('p', { class: 'small' }, 'PIN awal 6 angka dibuat otomatis oleh sistem dan ditampilkan sekali.')),
      [{ t: 'Batal', v: null }, { t: 'Buat akun', cls: 'primary', v: () => ({ id: idIn.value.trim().toLowerCase(), name: nmIn.value.trim() }) }]);
    if (!r) return;
    v = r;
    const prob = Rules.userIdProblem(v.id) || (v.name.length < 2 || v.name.length > 60 ? 'Nama wajib, 2–60 karakter.' : null)
      || (Server.users().some(u => u.id === v.id) ? `ID "${v.id}" sudah dipakai.` : null);
    if (prob) { toast(prob, 'bad'); continue; }
    const res = await Server.createUsers(tok(), [v], 'dibuat manual');
    if (!res.ok) { toast(res.msg, 'bad'); if (res.code === 409 || res.code === 422) continue; return; }
    render();
    await showInitialPins(res.created, 'Akun dibuat');
    render(); return;
  }
}

async function importUsersDialog() {
  let rows = [], text = '';
  const preview = h('div');
  const area = h('textarea', { class: 'in', rows: 8, placeholder: 'ID,Nama\nta-putu,Putu Ardana\nta-kadek,Kadek Wira', oninput: e => { text = e.target.value; refresh(); } });
  const file = h('input', { type: 'file', accept: '.csv,.txt,text/csv', onchange: async e => { const f = e.target.files[0]; if (!f) return; text = await f.text(); area.value = text; refresh(); } });
  function refresh() {
    rows = Rules.parseUsersCsv(text);
    const count = {}; rows.forEach(r => { r.id = r.id.toLowerCase(); count[r.id] = (count[r.id] || 0) + 1; });
    const existing = new Set(Server.users().map(u => u.id));
    rows.forEach((r, i) => { r.row = i + 1; r.msg = Rules.userIdProblem(r.id) || (r.name.length < 2 || r.name.length > 60 ? 'Nama wajib, 2–60 karakter.' : null)
      || (count[r.id] > 1 ? 'ID muncul lebih dari sekali.' : null) || (existing.has(r.id) ? 'ID sudah dipakai.' : null); });
    const bad = rows.filter(r => r.msg).length;
    preview.replaceChildren(rows.length ? h('div', { class: 'stack' },
      h('p', { class: 'small' }, `${rows.length} baris terbaca` + (bad ? ` · ${bad} bermasalah (perbaiki dulu — impor hanya jalan bila semua baris benar)` : ' · semua benar') + (rows.length > 200 ? ' · maksimal 200 per impor' : '')),
      h('div', { class: 'scrollx', style: 'max-height:240px;overflow:auto' }, h('table', { class: 't' }, h('thead', null, h('tr', null, ['#', 'ID', 'Nama', 'Cek'].map(x => h('th', null, x)))),
        h('tbody', null, rows.map(r => h('tr', null, h('td', null, r.row), h('td', { class: 'mono' }, r.id), h('td', null, r.name),
          h('td', null, r.msg ? h('span', { class: 'chip bad' }, r.msg) : h('span', { class: 'chip ok' }, 'OK')))))))) : '');
  }
  for (;;) {
    const r = await modal('Impor akun TA dari CSV', h('div', { class: 'stack' },
      h('p', { class: 'small' }, 'Dua kolom: ID pengguna, Nama. Baris judul boleh ada. Bisa dari Excel: Simpan Sebagai → CSV. Semua akun dibuat sebagai Travel Advisor, dengan PIN awal acak.'),
      h('div', { class: 'row' }, file, h('button', { class: 'btn sm ghost', onclick: () => downloadText('contoh-akun-ta.csv', 'ID,Nama\nta-putu,Putu Ardana\nta-kadek,Kadek Wira\nta-nyoman,Nyoman Sari\n') }, 'Unduh contoh CSV')),
      h('label', { class: 'small' }, 'atau tempel isinya di sini'), area, preview),
      [{ t: 'Batal', v: null }, { t: 'Buat akun', cls: 'primary', v: 'go' }], true);
    if (!r) return;
    if (!rows.length) { toast('Belum ada baris akun.', 'bad'); continue; }
    if (rows.length > 200) { toast('Maksimal 200 akun per impor.', 'bad'); continue; }
    if (rows.some(x => x.msg)) { toast('Masih ada baris bermasalah. Perbaiki dulu.', 'bad'); continue; }
    const res = await Server.createUsers(tok(), rows.map(x => ({ id: x.id, name: x.name })), 'impor CSV');
    if (!res.ok) {
      toast(res.msg, 'bad');
      if (res.errors) { const m = new Map(res.errors.map(e => [e.row, e.msg])); rows.forEach(x => x.msg = m.get(x.row) || x.msg); }
      continue;
    }
    render();
    await showInitialPins(res.created, `${res.created.length} akun dibuat`);
    render(); return;
  }
}

async function resetPinDialog(u) {
  const ok = await modal('Reset PIN ' + u.name + '?', h('div', { class: 'stack' },
    h('p', null, 'Sistem membuat PIN awal baru. PIN lama langsung tidak berlaku, login di tablet TA ini diakhiri, dan kunci (bila terkunci) dibuka.'),
    h('p', { class: 'small' }, 'Draft yang belum tersinkron tetap aman di tablet dan terkirim setelah TA login lagi dengan PIN baru lalu membuat PIN pribadi.')),
    [{ t: 'Batal', v: false }, { t: 'Reset PIN', cls: 'danger', v: true }]);
  if (!ok) return;
  const r = await Server.resetPin(tok(), u.id);
  if (!r.ok) { toast(r.msg, 'bad'); return; }
  render();
  await showInitialPins([{ id: u.id, name: u.name, pin: r.pin }], 'PIN direset');
  render();
}

function adminAccounts() {
  const ro = isReviewer();
  const all = Server.users();
  const q = (Admin.userQ || '').toLowerCase();
  const match = u => !q || u.id.includes(q) || u.name.toLowerCase().includes(q);
  const users = all;
  const tas = all.filter(u => u.role === 'TA');
  const locked = u => u.lockedUntil && new Date(u.lockedUntil) > new Date(Clock.iso());
  const search = h('input', { class: 'in', style: 'max-width:280px', placeholder: 'Cari nama / ID…', value: Admin.userQ || '',
    oninput: e => { Admin.userQ = e.target.value; const qq = Admin.userQ.toLowerCase();   // filter di tempat, tanpa render ulang (fokus tetap)
      document.querySelectorAll('#acc-tbl tbody tr').forEach(tr => { tr.style.display = !qq || tr.dataset.k.includes(qq) ? '' : 'none'; }); } });
  return h('div', { class: 'stack' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Kelola akun'),
      ro ? h('span', { class: 'chip muted' }, 'Reviewer: lihat saja') : [
        h('button', { class: 'btn', onclick: importUsersDialog }, 'Impor CSV…'),
        h('button', { class: 'btn primary', onclick: addUserDialog }, '+ Tambah TA')]),
    h('div', { class: 'row' },
      h('span', { class: 'chip muted' }, `${tas.length} TA`),
      h('span', { class: 'chip ok' }, `${tas.filter(u => u.active).length} aktif`),
      tas.some(u => u.mustChangePin) ? h('span', { class: 'chip warn' }, `${tas.filter(u => u.mustChangePin).length} belum membuat PIN pribadi`) : null,
      tas.some(locked) ? h('span', { class: 'chip bad' }, `${tas.filter(locked).length} terkunci`) : null,
      h('span', { class: 'grow' }), search),
    h('div', { class: 'scrollx' }, h('table', { class: 't', id: 'acc-tbl' },
      h('thead', null, h('tr', null, ['Nama', 'ID pengguna', 'Peran', 'Status', 'Login terakhir', ''].map(x => h('th', null, x)))),
      h('tbody', null, users.map(u => h('tr', { 'data-k': (u.id + ' ' + u.name).toLowerCase(), style: match(u) ? '' : 'display:none' },
        h('td', null, u.name), h('td', { class: 'mono' }, u.id), h('td', null, ROLE_LABEL[u.role]),
        h('td', null, h('div', { class: 'row', style: 'gap:4px' },
          h('span', { class: 'chip ' + (u.active ? 'ok' : 'bad') }, u.active ? 'aktif' : 'nonaktif'),
          u.mustChangePin ? h('span', { class: 'chip warn', title: 'Belum login pertama / PIN baru direset' }, 'belum buat PIN pribadi') : null,
          locked(u) ? h('span', { class: 'chip bad' }, 'terkunci s/d ' + fmtDT(u.lockedUntil).split(', ').pop()) : null)),
        h('td', { class: 'small' }, fmtAgo(u.lastLogin)),
        h('td', null, ro || u.role !== 'TA' ? null : h('div', { class: 'row', style: 'gap:6px;justify-content:flex-end' },
          h('button', { class: 'btn sm', onclick: () => resetPinDialog(u) }, locked(u) ? 'Buka kunci / reset PIN' : 'Reset PIN'),
          h('button', { class: 'btn sm', onclick: () => adminAct(Server.setUserActive(tok(), u.id, !u.active), u.active ? 'Akun dinonaktifkan — sesi login di tablet berakhir, draft lokal tetap.' : 'Akun diaktifkan.') }, u.active ? 'Nonaktifkan' : 'Aktifkan')))))))),
    h('p', { class: 'small' }, 'Akun Owner, Eksekutor, dan Reviewer tidak dikelola dari sini (dibuat Eksekutor langsung di database dengan persetujuan Owner). Akun tidak pernah dihapus — TA yang keluar dinonaktifkan, supaya riwayat sesi dan audit log tetap utuh. Semua aksi di halaman ini tercatat di audit log.'));
}

// ---------- backup ----------
function adminBackups() {
  return h('div', { class: 'stack' },
    h('h2', { style: 'margin-top:12px' }, 'Backup Postgres (A4 §7)'),
    Server.remote ? h('div', { class: 'banner info' }, 'Mode API: backup berjalan di VPS lewat cron (tools/backup.sh, harian, retensi 30 hari). Bukti untuk TC-A8: crontab + log /var/log/ta-app-backup.log + isi folder backup.') : null,
    h('p', { class: 'small' }, 'Kebijakan: backup otomatis harian, retensi 30 hari, backup lama terhapus otomatis. Backup hanya untuk pemulihan bencana, bukan untuk restore data yang dihapus atas permintaan client. Di prototipe: dicatat sekali per hari simulasi; gunakan "+1 hari" di panel simulasi untuk melihat retensi.'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, ['ID', 'Waktu', 'Ukuran (simulasi)', 'Jumlah sesi', 'Kedaluwarsa'].map(x => h('th', null, x)))),
      h('tbody', null, Admin.data.backups.slice().reverse().map(b => h('tr', null, h('td', { class: 'mono' }, b.id), h('td', null, fmtDT(b.at)), h('td', null, Math.round(b.bytes / 1024) + ' KB'), h('td', null, b.sessions), h('td', null, fmtDate(new Date(new Date(b.at).getTime() + 30 * 864e5).toISOString())))))));
}
