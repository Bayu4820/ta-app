/* ui.js — layar TA: login, daftar sesi, editor bertahap, versi, persetujuan client, cetak */
'use strict';

const UI = {
  tablet: null, views: {}, root: null,
  get view() { return this.views[this.tablet.id] || (this.views[this.tablet.id] = { name: 'home' }); },
  set view(v) { this.views[this.tablet.id] = v; },
};

function userName(id) { const u = Server.users().find(x => x.id === id); return u ? u.name : id || '—'; }
function stateChip(st) {
  const L = { DRAFT: 'Draft', FC: 'Final Candidate', SIGNED: 'Signed', SUPERSEDED: 'Superseded', DELETED: 'Dibatalkan', ARCHIVED: 'Diarsipkan' };
  return h('span', { class: 'chip st-' + st }, L[st] || st);
}
function toast(msg, kind) {
  let box = document.querySelector('.toasts');
  if (!box) { box = h('div', { class: 'toasts' }); document.body.appendChild(box); }
  const t = h('div', { class: 'toast ' + (kind || '') }, msg);
  box.appendChild(t); setTimeout(() => t.remove(), kind === 'bad' ? 7000 : 4500);
}
function modal(title, body, actions, wide) {
  return new Promise(res => {
    const close = v => { ov.remove(); res(v); };
    const ov = h('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(null); } },
      h('div', { class: 'modal' + (wide ? ' wide' : '') }, h('h3', null, title), body,
        h('div', { class: 'actions' }, (actions || [{ t: 'Tutup', v: null }]).map(a =>
          h('button', { class: 'btn ' + (a.cls || ''), onclick: () => close(typeof a.v === 'function' ? a.v() : a.v) }, a.t)))));
    document.body.appendChild(ov);
    const f = ov.querySelector('textarea, input'); if (f) setTimeout(() => f.focus(), 50);
  });
}
async function askReason(title, note, required = true) {
  const ta = h('textarea', { class: 'in', placeholder: 'Alasan…' });
  const r = await modal(title, h('div', { class: 'stack' }, note ? h('p', { class: 'small' }, note) : null, ta),
    [{ t: 'Batal', v: null }, { t: 'Lanjutkan', cls: 'primary', v: () => ta.value }]);
  if (r == null) return null;
  if (required && !r.trim()) { toast('Alasan wajib diisi.', 'bad'); return null; }
  return r.trim();
}

// ======================================================================
// format nilai untuk ringkasan / cetak
// ======================================================================
function libItem(lib, id) { return (LIBS[lib] || []).find(x => x.id === id); }
function fmtValue(k, session, data) {
  const f = F[k], v = Rules.value(k, session, data);
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  switch (f.type) {
    case 'auto': return k === 'h_datetime' ? fmtDT(v) : v;
    case 'ta': case 'dealowner': return userName(v);
    case 'flow': return 'Flow ' + v + ' — ' + FLOW_NAME[v];
    case 'lib': { const it = libItem(f.lib, v); return it ? `${it.id} — ${it.name}` : v; }
    case 'challenge': { const it = libItem('challenges', v); const e = data.f3_challenge_elab; return (it ? `${it.id} — ${it.name}` : v) + (e ? `\nElaborasi: ${e}` : ''); }
    case 'ordered': return v.map((id, i) => `${i + 1}. ${id} — ${(libItem('archetypes', id) || {}).name || ''}`).join('\n');
    case 'slider': return `Fun ${v} : ${100 - v} Reflection`;
    case 'who': return `${v} orang` + (data.f4_who_text ? ` — ${data.f4_who_text}` : '');
    case 'u1': return `${v} Curated / ${100 - parseInt(v, 10)}% Personal`;
    case 'multi': return v.join(', ');
    default: return String(v);
  }
}
function summaryView(session, data, opts = {}) {
  const secs = Rules.sectionsFor(session.flow);
  return h('div', { class: 'summary' }, secs.map(sec => {
    const rows = sec.fields.filter(k => opts.all || fmtValue(k, session, data) !== '');
    if (!rows.length) return null;
    return [h('h4', null, sec.title), h('dl', null, rows.map(k => [
      h('dt', null, `${typeof F[k].n === 'number' ? '#' + F[k].n + ' ' : F[k].n + ' '}${F[k].label}`),
      h('dd', null, fmtValue(k, session, data) || h('span', { class: 'muted' }, '—'))]))];
  }));
}

// ======================================================================
// LOGIN / LOCK
// ======================================================================
function viewLogin() {
  const t = UI.tablet, locked = t.st.locked;
  let sel = locked ? locked.userId : null, pin = '';
  const err = h('div', { class: 'banner bad', style: 'display:none' });
  const users = Server.users();
  const idIn = h('input', { class: 'in', id: 'login-id', placeholder: 'ID pengguna', value: locked ? locked.userId : '', autocapitalize: 'none', autocomplete: 'username', spellcheck: false,
    oninput: e => sel = e.target.value.trim(), onkeydown: e => { if (e.key === 'Enter') pinIn.focus(); } });
  // Review 26 Nov 2026 (3b): tidak ada daftar akun/PIN di layar login, di build mana pun.
  const pick = h('div', { class: 'stack' }, h('label', { class: 'small', for: 'login-id' }, 'ID pengguna'), idIn);
  const pinIn = h('input', { class: 'pin', id: 'login-pin', type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: '••••••', oninput: e => pin = e.target.value, onkeydown: e => { if (e.key === 'Enter') go(); } });
  async function go() {
    sel = idIn.value.trim();
    if (!sel) { err.textContent = 'Isi ID pengguna dulu.'; err.style.display = ''; idIn.focus(); return; }
    if (!pin) { err.textContent = 'Isi PIN.'; err.style.display = ''; pinIn.focus(); return; }
    btn.disabled = true;
    const r = await t.login(sel, pin);
    btn.disabled = false;
    if (!r.ok) { err.textContent = r.msg; err.style.display = ''; pinIn.value = ''; pin = ''; return; }
    UI.loginPin = t.st.auth && t.st.auth.mustChangePin ? pin : null;   // hanya di memori, untuk layar ganti PIN
    UI.view = { name: 'home' }; render();
  }
  const btn = h('button', { class: 'btn primary', style: 'width:100%', onclick: go }, 'Masuk');
  const pending = Object.entries(t.st.part).filter(([, p]) => p.outbox.length).map(([u, p]) => `${userName(u)}: ${p.outbox.length} perubahan`);
  return h('div', { class: 'center' }, h('div', { class: 'card login stack' },
    h('h2', null, locked ? 'Sesi login berakhir' : 'Masuk ke TA App'),
    locked ? h('div', { class: 'lockbox' }, h('b', null, 'Alasan: '), locked.reason, h('br'),
      'Draft lokal yang belum tersinkron tetap tersimpan di tablet ini, tidak bisa diakses tanpa login, dan akan tersinkron setelah Anda login kembali.') : null,
    pending.length ? h('p', { class: 'small' }, 'Data lokal terkunci di tablet ini (belum sync): ' + pending.join(' · ')) : null,
    !t.online ? h('div', { class: 'banner warn' }, 'WiFi tablet ini mati. Login butuh koneksi.') : null,
    pick, h('label', { class: 'small', for: 'login-pin' }, 'PIN'), pinIn, err, btn,
    h('p', { class: 'small' }, 'Satu akun hanya aktif di satu tablet: login di tablet lain menonaktifkan sesi login di tablet sebelumnya.'),
    DEPLOY.production && !isInstalled() ? (installPrompt
      ? h('button', { class: 'btn', onclick: installApp }, '⬇ Pasang TA App di tablet ini')
      : h('p', { class: 'small' }, 'Untuk memasang di layar utama: menu browser (⋮ / ⎙) → "Install app" atau "Add to Home Screen".')) : null,
    Server.remote ? h('div', { class: 'row' }, h('span', { class: 'small grow' }, 'Server: ' + (RemoteServer.config.endpoint || 'belum diatur') + ' · perangkat ' + t.deviceId),
      h('button', { class: 'btn sm ghost', onclick: () => showSettings() }, 'Pengaturan server')) : null,
    h('p', { class: 'small', id: 'app-version', style: 'text-align:center;margin:4px 0 0' }, 'Versi ' + APP_VERSION)));
}

// ======================================================================
// GANTI PIN (wajib setelah akun dibuat / PIN direset; bisa juga atas kemauan sendiri)
// ======================================================================
function viewChangePin() {
  const t = UI.tablet, a = t.st.auth, forced = !!a.mustChangePin;
  const known = forced && UI.loginPin;
  const pinBox = (id, ph) => h('input', { class: 'pin', id, type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: ph || '••••••', autocomplete: 'off' });
  const oldIn = pinBox('pin-old'), newIn = pinBox('pin-new'), repIn = pinBox('pin-rep');
  const err = h('div', { class: 'banner bad', style: 'display:none' });
  const show = m => { err.textContent = m; err.style.display = ''; };
  async function go() {
    const oldPin = known ? UI.loginPin : oldIn.value, np = newIn.value, rp = repIn.value;
    if (!oldPin) return show(forced ? 'Isi PIN awal dari Owner/Eksekutor.' : 'Isi PIN lama.');
    const prob = Rules.pinProblem(np); if (prob) return show(prob);
    if (np !== rp) return show('Ulangi PIN baru: tidak sama.');
    if (np === oldPin) return show('PIN baru harus berbeda dari PIN lama.');
    btn.disabled = true;
    const r = await t.changePin(oldPin, np);
    btn.disabled = false;
    if (!r.ok) { if (r.msg === 'PIN lama salah.') UI.loginPin = null; return show(r.msg); }
    UI.loginPin = null;
    toast('PIN baru tersimpan. Gunakan PIN ini untuk login berikutnya.', 'ok');
    UI.view = forced ? { name: 'home' } : (UI.back || { name: 'home' }); render();
  }
  repIn.onkeydown = e => { if (e.key === 'Enter') go(); };
  const btn = h('button', { class: 'btn primary', style: 'width:100%', onclick: go }, 'Simpan PIN baru');
  return [topBar(), h('div', { class: 'center' }, h('div', { class: 'card login stack' },
    h('h2', null, forced ? 'Buat PIN pribadi' : 'Ganti PIN'),
    forced ? h('p', null, `Halo ${a.name}. Ini login pertama dengan PIN dari Owner/Eksekutor. Buat PIN pribadi dulu — setelah ini hanya Anda yang tahu PIN Anda.`) : null,
    known ? null : [h('label', { class: 'small', for: 'pin-old' }, forced ? 'PIN awal' : 'PIN lama'), oldIn],
    h('label', { class: 'small', for: 'pin-new' }, 'PIN baru (6 angka)'), newIn,
    h('label', { class: 'small', for: 'pin-rep' }, 'Ulangi PIN baru'), repIn,
    h('p', { class: 'small' }, 'Jangan pakai angka sama semua (mis. 000000) atau berurutan (mis. 123456). Jangan beritahu PIN ke siapa pun, termasuk sesama TA.'),
    err, btn,
    forced ? h('button', { class: 'btn ghost', onclick: doLogout }, 'Logout') : h('button', { class: 'btn ghost', onclick: () => { UI.view = UI.back || { name: 'home' }; render(); } }, 'Batal')))];
}

// ======================================================================
// TOP BAR
// ======================================================================
function topBar(extra) {
  const t = UI.tablet, a = t.st.auth, ss = t.syncState();
  return h('div', { class: 'topbar' },
    h('div', { class: 'brand' }, 'BaliConnect · TA App', h('small', null, 'Discovery tool — ' + APP_VERSION)),
    h('span', { class: 'devtag' }, t.deviceId + (t.online ? ' · WiFi' : ' · tanpa WiFi')),
    extra || null,
    h('div', { class: 'grow' }),
    a && a.role === 'TA' ? h('span', { class: 'chip ' + ss.kind, id: 'syncchip', title: ss.err || '' }, h('span', { class: 'dot' }), ss.label) : null,
    a ? h('span', { class: 'small' }, a.name) : null,
    a && !a.mustChangePin && UI.view.name !== 'changePin' ? h('button', { class: 'btn sm ghost', onclick: () => { UI.back = UI.view; UI.view = { name: 'changePin' }; render(); } }, 'Ganti PIN') : null,
    a ? h('button', { class: 'btn sm', onclick: doLogout }, 'Logout') : null);
}
async function doLogout() {
  const r = await UI.tablet.logout();
  if (r.blocked) {
    const go = await modal('Logout diblokir', h('div', { class: 'stack' },
      h('p', null, `Masih ada ${r.n} perubahan yang belum tersinkron ke server. Logout diblokir supaya draft tidak hilang (C1 §5 no. 8).`),
      h('p', { class: 'small' }, UI.tablet.online ? 'Coba sync sekarang, lalu logout lagi.' : 'Tablet sedang tanpa WiFi. Sambungkan WiFi agar data bisa tersinkron.')),
      [{ t: 'Tetap di app', v: null }, { t: 'Coba sync sekarang', cls: 'primary', v: 'sync' }]);
    if (go === 'sync') { UI.tablet.part().outbox.forEach(o => o.nextAt = 0); UI.tablet.kick(0); }
    return;
  }
  render();
}

// ======================================================================
// HOME (daftar sesi TA)
// ======================================================================
function viewHome() {
  const t = UI.tablet, me = t.st.auth.userId, v = UI.view;
  const all = t.sessionsList().filter(s => !s.session.deleted);
  const hidden = all.filter(s => (s.session.hiddenBy || []).includes(me));
  const list = (v.showHidden ? hidden : all.filter(s => !(s.session.hiddenBy || []).includes(me)))
    .sort((a, b) => (Rules.activeVersion(b.versions) || {}).updatedAt > (Rules.activeVersion(a.versions) || {}).updatedAt ? 1 : -1);
  return [topBar(), h('div', { class: 'content' },
    h('div', { class: 'row', style: 'margin-bottom:14px' },
      h('h2', { class: 'grow' }, v.showHidden ? 'Disembunyikan dari daftar saya' : 'Sesi discovery saya'),
      hidden.length || v.showHidden ? h('button', { class: 'btn sm', onclick: () => { UI.view = { name: 'home', showHidden: !v.showHidden }; render(); } }, v.showHidden ? '← Kembali ke daftar' : `Tersembunyi (${hidden.length})`) : null,
      h('button', { class: 'btn primary', onclick: newSessionDialog }, '+ Sesi baru')),
    v.showHidden ? h('div', { class: 'banner info' }, 'Hide from my list hanya menyembunyikan dari daftar Anda. Status record tidak berubah; Owner dan Reviewer tetap melihatnya dan record tetap dihitung.') : null,
    list.length ? h('div', { class: 'list' }, list.map(s => {
      const a = Rules.activeVersion(s.versions) || s.versions[0], st = Rules.sessionState(s.session, s.versions);
      const req = Rules.requiredStats(s.session, a.data), pend = t.pendingFor(s.session.id);
      return h('button', { class: 'sesrow', onclick: () => { UI.view = { name: 'session', sid: s.session.id, sec: 'hdr1' }; render(); } },
        h('div', null,
          h('div', { class: 't' }, a.data.h_dealname || h('span', { class: 'muted' }, '(Deal Name belum diisi)')),
          h('div', { class: 'small' }, `${s.session.id} · ${s.session.flow ? 'Flow ' + s.session.flow + ' ' + FLOW_NAME[s.session.flow] : 'Flow belum dipilih'} · v${a.no} · diubah ${fmtDT(a.updatedAt)}`)),
        h('div', { class: 'row', style: 'justify-content:flex-end' },
          s.session.flag ? h('span', { class: 'chip warn' }, 'Flag archive') : null,
          s.session.archived ? stateChip('ARCHIVED') : null,
          h('span', { class: 'chip muted' }, `Wajib ${req.done}/${req.total}`),
          pend ? h('span', { class: 'chip warn' }, `${pend} belum sync`) : null,
          stateChip(st)));
    })) : h('div', { class: 'empty' }, v.showHidden ? 'Tidak ada record tersembunyi.' : 'Belum ada sesi. Tekan "+ Sesi baru" untuk memulai discovery.'))];
}
async function newSessionDialog() {
  const t = UI.tablet, me = t.st.auth.userId;
  const owners = Server.users().filter(u => u.role === 'TA' || u.role === 'OWNER');
  let sel = me;
  const box = h('div', { class: 'opts' }, owners.map(u => {
    const b = h('button', { class: 'opt' + (u.id === sel ? ' sel' : ''), onclick: () => { sel = u.id; box.querySelectorAll('.opt').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); } }, u.name);
    return b;
  }));
  const r = await modal('Sesi discovery baru', h('div', { class: 'stack' },
    h('p', null, h('b', null, 'Deal Owner'), ' (nomenklatur HubSpot). Setelah sesi dibuat, hanya Owner/Eksekutor yang bisa mengubahnya.'), box),
    [{ t: 'Batal', v: null }, { t: 'Buat sesi', cls: 'primary', v: () => sel }]);
  if (!r) return;
  const sid = t.newSession();
  if (r !== me) { const s = t.snap(sid); s.session.dealOwner = r; const op = t.part().outbox.find(o => o.sessionId === sid && o.type === 'createSession'); op.session.dealOwner = r; await t.persist(); }
  UI.view = { name: 'session', sid, sec: 'hdr1' }; render();
}

// ======================================================================
// EDITOR SESI
// ======================================================================
function ctxFor(sid) {
  const t = UI.tablet, s = t.snap(sid);
  if (!s) return null;
  const a = Rules.activeVersion(s.versions) || s.versions[0];
  const can = Rules.can(t.userObj(), 'edit', s.session, s.versions);
  return { t, s, session: s.session, version: a, data: a.data, ro: !can.ok, roMsg: can.msg };
}
function viewSession() {
  const v = UI.view, c = ctxFor(v.sid);
  if (!c) { UI.view = { name: 'home' }; return viewHome(); }
  const secs = Rules.sectionsFor(c.session.flow).concat([{ id: 'versi', title: 'Versi & Persetujuan', fields: [] }]);
  if (!secs.find(s => s.id === v.sec)) v.sec = 'hdr1';
  const req = Rules.requiredStats(c.session, c.data);
  const st = Rules.sessionState(c.session, c.s.versions);
  const stage1 = c.session.flow === '4' ? Rules.stage1Complete(c.session, c.data) : true;
  const rail = h('div', { class: 'rail' },
    h('button', { onclick: () => { UI.view = { name: 'home' }; render(); } }, h('span', { class: 'nm' }, '← Daftar sesi')),
    h('h4', null, 'Common Header'),
    secs.map((sec, i) => {
      const isFlow = !sec.id.startsWith('hdr') && sec.id !== 'versi';
      const head = isFlow && (i === 2) ? h('h4', null, 'Flow ' + c.session.flow + ' — ' + FLOW_NAME[c.session.flow]) : sec.id === 'versi' ? h('h4', null, 'Versi') : null;
      const ss = sec.fields.length ? Rules.sectionStats(sec, c.session, c.data) : null;
      const locked = sec.stage > 1 && !stage1;
      return [head, h('button', { class: v.sec === sec.id ? 'cur' : '', 'data-sec': sec.id, onclick: () => { UI.view = Object.assign({}, v, { sec: sec.id }); render(); } },
        h('span', { class: 'nm' }, sec.title.replace('Common Header — ', '')),
        locked ? h('span', { class: 'cnt' }, '🔒') :
          ss ? h('span', { class: 'cnt' + (ss.wd === ss.w ? ' done' : '') }, ss.w ? `${ss.wd}/${ss.w}` : `${ss.p} P`) : null)];
    }),
    !c.session.flow ? h('p', { class: 'small', style: 'padding:8px' }, 'Pilih Flow di "Customer & Flow" untuk membuka field extension flow.') : null);
  const sec = secs.find(s => s.id === v.sec);
  const body = sec.id === 'versi' ? viewVersions(c) : viewSection(c, sec, secs);
  return [topBar([
    h('span', { class: 'small mono' }, c.session.id),
    h('span', { class: 'chip muted' }, 'v' + c.version.no), stateChip(st),
    h('span', { class: 'chip ' + (req.done === req.total ? 'ok' : 'muted'), id: 'reqchip' }, `Wajib ${req.done}/${req.total}`)]),
  h('div', { class: 'main' }, rail, h('div', { class: 'content', id: 'secbody' }, body))];
}

function viewSection(c, sec, secs) {
  const ss = Rules.sectionStats(sec, c.session, c.data);
  const idx = secs.indexOf(sec);
  const go = d => { UI.view = Object.assign({}, UI.view, { sec: secs[idx + d].id }); render(); document.getElementById('secbody') && (document.getElementById('secbody').scrollTop = 0); };
  if (sec.stage > 1 && !Rules.stage1Complete(c.session, c.data))
    return h('div', null, h('h2', null, sec.title), h('div', { class: 'banner warn', style: 'margin-top:14px' },
      'Progressive disclosure (B1 §8): lengkapi Tahap 1 — Lead Capture (5 field Wajib) dulu untuk membuka tahap ini.'),
      h('button', { class: 'btn', onclick: () => { UI.view = Object.assign({}, UI.view, { sec: 'f4a' }); render(); } }, '← Ke Tahap 1'));
  const miss = UI.view.missing || [];
  return h('div', null,
    h('div', { class: 'sechead' }, h('h2', null, sec.title),
      h('div', { class: 'legend' }, ss.w ? h('span', { class: 'lw' }, `Wajib ${ss.wd}/${ss.w}`) : null, ss.p ? h('span', { class: 'lp' }, `Pelengkap ${ss.p}`) : null)),
    c.ro ? h('div', { class: 'banner info' }, c.roMsg) : null,
    c.version.note ? h('div', { class: 'banner warn' }, c.version.note) : null,
    sec.fields.map(k => renderField(k, c, miss.includes(k))),
    h('div', { class: 'navbtns' },
      idx > 0 ? h('button', { class: 'btn', onclick: () => go(-1) }, '← ' + secs[idx - 1].title.replace('Common Header — ', '')) : h('span'),
      idx < secs.length - 1 ? h('button', { class: 'btn primary', onclick: () => go(1) }, secs[idx + 1].title.replace('Common Header — ', '') + ' →') : null));
}

/** perbarui chip & badge tanpa re-render (supaya fokus input tidak hilang) */
function refreshChrome() {
  const v = UI.view, t = UI.tablet;
  const ss = t.syncState(), chip = document.getElementById('syncchip');
  if (chip) { chip.className = 'chip ' + ss.kind; chip.title = ss.err || ''; chip.lastChild.textContent = ss.label; }
  if (v.name !== 'session') return;
  const c = ctxFor(v.sid); if (!c) return;
  const ssy = document.getElementById('sesssync');
  if (ssy) { const n = t.pendingFor(c.session.id); ssy.textContent = 'Sync sesi ini: ' + (n ? `${n} perubahan menunggu · ${ss.label}` + (ss.err ? ' — ' + ss.err : '') : 'semua perubahan sudah di server'); }
  const req = Rules.requiredStats(c.session, c.data), rc = document.getElementById('reqchip');
  if (rc) { rc.textContent = `Wajib ${req.done}/${req.total}`; rc.className = 'chip ' + (req.done === req.total ? 'ok' : 'muted'); }
  for (const sec of Rules.sectionsFor(c.session.flow)) {
    const b = document.querySelector(`.rail button[data-sec="${sec.id}"] .cnt`);
    if (!b || b.textContent === '🔒') continue;
    const s = Rules.sectionStats(sec, c.session, c.data);
    b.textContent = s.w ? `${s.wd}/${s.w}` : `${s.p} P`; b.className = 'cnt' + (s.wd === s.w ? ' done' : '');
  }
  for (const k of Object.keys(F)) {
    const el = document.querySelector(`.field[data-k="${k}"]`);
    if (el && el.classList.contains('missing') && Rules.filled(k, c.session, c.data)) el.classList.remove('missing');
  }
}

// ---------- field renderer ----------
function renderField(k, c, missing) {
  const f = F[k], ro = c.ro || f.type === 'auto' || f.type === 'u2' || f.type === 'ta';
  const data = c.data, val = Rules.value(k, c.session, data);
  const set = async (value, rerender) => {
    await c.t.setField(c.session.id, c.version.id, k, value);
    if (rerender) rerenderSection(); else refreshChrome();
  };
  const wrap = h('div', { class: `field ${f.req}${missing ? ' missing' : ''}`, 'data-k': k });
  let tipOpen = false;
  const tipBox = f.tip ? h('div', { class: 'tipbox', style: 'display:none' }, f.tip) : null;
  wrap.appendChild(h('div', { class: 'flabel' },
    h('span', { class: 'no' }, typeof f.n === 'number' ? '#' + f.n : f.n),
    h('span', { class: 'lb', title: f.tip || '' }, f.label),
    f.tip ? h('button', { class: 'tipbtn', title: f.tip, 'aria-label': f.tip, onclick: () => { tipOpen = !tipOpen; tipBox.style.display = tipOpen ? '' : 'none'; } }, 'i') : null,
    h('span', { class: 'tag ' + f.req }, f.req === 'W' ? 'Wajib' : f.req === 'P' ? 'Pelengkap' : 'Auto'),
    h('span', { class: 'cls' }, f.cls)));
  if (tipBox) wrap.appendChild(tipBox);
  let blurT; // tunda sembunyi helper agar tap berikutnya tidak meleset karena layout bergeser
  const onFocus = () => { clearTimeout(blurT); wrap.classList.add('focus'); }, onBlur = () => { blurT = setTimeout(() => wrap.classList.remove('focus'), 400); };
  const textIn = (multi, extra) => {
    const el = h(multi ? 'textarea' : 'input', Object.assign({ class: 'in', value: val == null ? '' : val, disabled: ro, onfocus: onFocus, onblur: onBlur, oninput: e => set(e.target.value) }, extra || {}));
    return el;
  };
  const chips = (opts, isSel, onTap, cls) => h('div', { class: cls || 'opts' }, opts.map(o => {
    const v = typeof o === 'object' ? o.v : o, t = typeof o === 'object' ? o.t : o;
    return h('button', { class: 'opt' + (isSel(v) ? ' sel' : ''), disabled: ro, onclick: () => onTap(v) }, t);
  }));
  let body;
  switch (f.type) {
    case 'auto': body = h('div', { class: 'ro mono' }, k === 'h_datetime' ? fmtDT(val) : val); break;
    case 'ta': body = h('div', { class: 'ro' }, userName(val)); break;
    case 'dealowner': body = h('div', { class: 'ro' }, userName(val)); break;
    case 'text': body = textIn(false); break;
    case 'textarea': body = textIn(true); break;
    case 'number': body = textIn(false, { type: 'number', inputmode: 'numeric', min: 1 }); break;
    case 'country': {
      const other = data[k + '__lainnya'];
      const selv = other ? 'Lainnya' : (val || '');
      const sel = h('select', { class: 'in', disabled: ro, onchange: async e => {
        const x = e.target.value;
        if (x === 'Lainnya') { await c.t.setFields(c.session.id, c.version.id, { [k]: 'Lainnya', [k + '__lainnya']: true }); }
        else await c.t.setFields(c.session.id, c.version.id, { [k]: x || undefined, [k + '__lainnya']: undefined });
        rerenderSection();
      } }, h('option', { value: '' }, '— Pilih —'), OPT.country.concat(['Lainnya']).map(o => h('option', { value: o, selected: o === selv }, o)));
      body = h('div', null, sel, other ? h('input', { class: 'in', style: 'margin-top:8px', placeholder: 'Ketik negara…', value: val === 'Lainnya' ? '' : val, disabled: ro,
        oninput: e => c.t.setFields(c.session.id, c.version.id, { [k]: e.target.value || 'Lainnya', [k + '__lainnya']: true }).then(refreshChrome) }) : null);
      break;
    }
    case 'seg': case 'select': case 'radio': case 'pillar':
      if (f.type === 'select' && f.opts.length > 13) {
        body = h('select', { class: 'in', disabled: ro, onchange: e => set(e.target.value || undefined, true) }, h('option', { value: '' }, '— Pilih —'), f.opts.map(o => h('option', { value: o, selected: o === val }, o)));
      } else body = chips(f.opts, x => x === val, x => f.type === 'pillar' ? setPillar(c, x) : set(x === val && f.type !== 'seg' ? undefined : x, true));
      if (f.type === 'seg' && k === 'h_payee' && val) body = h('div', null, body, h('div', { class: 'help' }, 'Flow yang direkomendasikan: ' + (val === 'B2B' ? 'Flow 1, 2, atau 3' : 'Flow 4')));
      if (f.type === 'pillar' && val) body = h('div', null, body, h('div', { class: 'help' }, `Preset Fun : Reflection = ${PILLAR_PRESET[val]} : ${100 - PILLAR_PRESET[val]}`));
      break;
    case 'multi': body = chips(f.opts, x => (val || []).includes(x), x => { const a = (val || []).slice(); const i = a.indexOf(x); i >= 0 ? a.splice(i, 1) : a.push(x); set(a.length ? a : undefined, true); }); break;
    case 'u1': {
      body = h('div', null, chips(f.opts, x => x === val, x => set(x === val ? undefined : x, true)),
        h('div', { class: 'u2' }, val ? `${val} Curated / ${100 - parseInt(val, 10)}% Personal` : h('span', { class: 'muted', style: 'font-weight:400;font-size:14px' }, 'Pilih Curated % — % Personal/Leisure dihitung otomatis.')));
      break;
    }
    case 'u2': body = h('div', { class: 'ro' }, val || '— (otomatis dari Curated %)'); break;
    case 'flow': body = renderFlowField(c, val, ro); break;
    case 'lib': {
      const items = LIBS[f.lib];
      body = h('div', null, h('div', { class: 'libgrid' }, items.map(it => h('button', { class: 'opt' + (val === it.id ? ' sel' : ''), disabled: ro, onclick: () => set(val === it.id ? undefined : it.id, true) },
        h('span', { class: 'id' }, it.id), it.name))), val ? libInfo(f.lib, val) : null);
      break;
    }
    case 'challenge': {
      const groups = [...new Set(LIBS.challenges.map(x => x.group))];
      body = h('div', null, groups.map(g => [h('div', { class: 'grp' }, g), h('div', { class: 'libgrid' }, LIBS.challenges.filter(x => x.group === g).map(it =>
        h('button', { class: 'opt' + (val === it.id ? ' sel' : ''), disabled: ro, onclick: () => set(val === it.id ? undefined : it.id, true) }, h('span', { class: 'id' }, it.id), it.name.replace(/ \(.+\)$/, ''))))]),
        val ? challengeInfo(val, data.f3_orgtype) : null,
        h('div', { style: 'margin-top:10px' }, h('div', { class: 'small', style: 'margin-bottom:4px;font-weight:600' }, 'Elaborasi (bebas)'),
          h('textarea', { class: 'in', disabled: ro, value: data.f3_challenge_elab || '', placeholder: 'Apa yang client ceritakan tentang challenge ini…',
            oninput: e => c.t.setFields(c.session.id, c.version.id, { f3_challenge_elab: e.target.value || undefined }).then(refreshChrome) })));
      break;
    }
    case 'slider': {
      const preset = data.f3_pillar ? PILLAR_PRESET[data.f3_pillar] : null;
      const lab = h('div', { class: 'ratio' }, h('span', null, 'Fun ' + (val != null ? val : '—')), h('span', null, (val != null ? 100 - val : '—') + ' Reflection'));
      body = h('div', null, lab,
        h('input', { type: 'range', class: 'slider', min: 0, max: 100, step: 5, value: val != null ? val : 50, disabled: ro,
          oninput: e => { const x = Number(e.target.value); lab.firstChild.textContent = 'Fun ' + x; lab.lastChild.textContent = (100 - x) + ' Reflection'; },
          onchange: e => c.t.setFields(c.session.id, c.version.id, { f3_funref: Number(e.target.value), f3_funref_manual: true }).then(rerenderSection) }),
        h('div', { class: 'help' }, preset != null ? `Preset pillar "${data.f3_pillar}": ${preset} : ${100 - preset}` + (data.f3_funref_manual ? ' · nilai sudah digeser manual' : '') : 'Pilih Program Pillar (#4) untuk mengisi preset otomatis.'));
      break;
    }
    case 'ordered': {
      const arr = val || [];
      body = h('div', null, h('div', { class: 'libgrid' }, LIBS.archetypes.map(it => {
        const i = arr.indexOf(it.id);
        return h('button', { class: 'opt' + (i >= 0 ? ' sel' : ''), disabled: ro, onclick: () => { const a = arr.slice(); i >= 0 ? a.splice(i, 1) : a.push(it.id); set(a.length ? a : undefined, true); } },
          i >= 0 ? h('span', { class: 'ord' }, i + 1) : h('span', { class: 'id' }, it.id), it.name);
      })), arr.length ? libInfo('archetypes', arr[arr.length - 1]) : null);
      break;
    }
    case 'who':
      body = h('div', { class: 'row', style: 'align-items:stretch' },
        h('input', { class: 'in', type: 'number', inputmode: 'numeric', min: 1, style: 'max-width:140px', placeholder: 'Jumlah', value: val || '', disabled: ro, onfocus: onFocus, onblur: onBlur,
          oninput: e => set(e.target.value ? Number(e.target.value) : undefined) }),
        h('input', { class: 'in grow', style: 'width:auto', placeholder: 'Komposisi & age range, mis. 2 dewasa + 2 anak (8, 11 th)', value: data.f4_who_text || '', disabled: ro, onfocus: onFocus, onblur: onBlur,
          oninput: e => c.t.setFields(c.session.id, c.version.id, { f4_who_text: e.target.value || undefined }).then(refreshChrome) }));
      break;
    default: body = h('div', null, '?');
  }
  wrap.appendChild(body);
  if (f.help) wrap.appendChild(h('div', { class: 'help' }, f.help));
  if (f.privacy) wrap.appendChild(h('div', { class: 'privhelp' }, '⚠ ' + (f.privText || PRIV_HELP)));
  return wrap;
}
function rerenderSection() {
  const body = document.getElementById('secbody');
  const y = body ? body.scrollTop : 0;
  render();
  const b2 = document.getElementById('secbody'); if (b2) b2.scrollTop = y;
}
function libInfo(lib, id) {
  const it = libItem(lib, id); if (!it) return null;
  return h('div', { class: 'infocard' },
    h('div', null, h('b', null, it.id + ' — ' + it.name)), h('div', null, it.desc),
    it.prompt ? h('div', { style: 'margin-top:6px' }, h('b', null, 'Discovery prompt: '), it.prompt) : null,
    it.leader ? h('div', { style: 'margin-top:6px' }, h('b', null, 'Profil leader khas: '), it.leader) : null,
    it.b1a && it.b1a.length ? h('div', { style: 'margin-top:6px' }, h('b', null, 'Challenge terkait (B1A): '), it.b1a.map(cid => cid + ' ' + ((libItem('challenges', cid) || {}).name || '').replace(/ \(.+\)$/, '')).join(' · ')) : null,
    it.signals && it.signals.length ? h('div', { class: 'sig' }, h('b', null, 'Sinyal:'), it.signals.map(s => h('span', null, s))) : null);
}
function challengeInfo(id, orgType) {
  const it = libItem('challenges', id); if (!it) return null;
  return h('div', { class: 'infocard' },
    h('div', null, h('b', null, it.id + ' — ' + it.name), ' · ', it.group),
    h('div', { style: 'margin-top:4px' }, h('b', null, 'Discovery prompt: '), it.prompt),
    h('div', null, h('b', null, 'Learning theme: '), it.theme),
    orgType && it.examples[orgType] ? h('div', { style: 'margin-top:4px' }, h('b', null, `Contoh (${orgType}): `), it.examples[orgType]) : null,
    h('div', { class: 'sig' }, h('b', null, 'Sinyal:'), it.signals.map(s => h('span', null, s))));
}
function renderFlowField(c, val, ro) {
  const locked = Rules.flowLocked(c.session, c.data), payee = c.data.h_payee;
  const rec = v => payee ? (payee === 'B2C' ? v === '4' : v !== '4') : false;
  const cards = h('div', { class: 'flowcards' }, OPT.flow.map(o => h('button', {
    class: 'opt' + (val === o.v ? ' sel' : ''), disabled: ro,
    onclick: async () => {
      if (o.v === val) return;
      if (locked) {
        const r = await modal('Flow tidak dapat diubah', h('div', { class: 'stack' },
          h('p', null, 'Flow tidak dapat diubah setelah isian pertama tersimpan, supaya integritas data per-flow terjaga (C1 §5 no. 5).'),
          h('p', null, 'Jika salah pilih Flow: batalkan sesi ini (soft delete), lalu buat sesi baru.')),
          [{ t: 'Tutup', v: null }, { t: 'Batalkan sesi ini…', cls: 'danger', v: 'cancel' }]);
        if (r === 'cancel') cancelSession(c.session.id);
        return;
      }
      await c.t.setField(c.session.id, c.version.id, 'h_flow', o.v); rerenderSection();
    }
  }, h('span', null, o.t), rec(o.v) ? h('span', { class: 'rec' }, 'disarankan untuk ' + payee) : null)));
  return h('div', null, cards,
    locked ? h('div', { class: 'help' }, '🔒 Flow terkunci karena isian sudah tersimpan. Salah pilih → batalkan sesi & buat sesi baru.') : null,
    val === '1' || val === '3' ? h('div', { class: 'banner info', style: 'margin-top:10px;margin-bottom:0' }, ROUTING_HELP) : null,
    payee && val && !rec(val) ? h('div', { class: 'banner warn', style: 'margin-top:10px;margin-bottom:0' }, `Payee ${payee} biasanya memakai ${payee === 'B2C' ? 'Flow 4' : 'Flow 1–3'}. Pastikan pilihan Flow sudah benar.`) : null);
}
async function setPillar(c, x) {
  const d = c.data;
  if (x === d.f3_pillar) return;
  const preset = PILLAR_PRESET[x];
  let upd = { f3_pillar: x };
  if (d.f3_funref_manual && typeof d.f3_funref === 'number' && d.f3_funref !== preset) {
    const r = await modal('Pakai preset pillar baru?', h('p', null, `Fun vs Reflection sudah digeser manual ke ${d.f3_funref} : ${100 - d.f3_funref}. Preset "${x}" adalah ${preset} : ${100 - preset}.`),
      [{ t: `Tetap ${d.f3_funref} : ${100 - d.f3_funref}`, v: 'keep' }, { t: `Pakai preset ${preset} : ${100 - preset}`, cls: 'primary', v: 'preset' }]);
    if (r === 'preset') Object.assign(upd, { f3_funref: preset, f3_funref_manual: undefined });
    else if (r !== 'keep') return;
  } else Object.assign(upd, { f3_funref: preset, f3_funref_manual: undefined });
  await c.t.setFields(c.session.id, c.version.id, upd); rerenderSection();
}
async function cancelSession(sid) {
  const reason = await askReason('Batalkan sesi (soft delete)', 'Sesi Draft/Final Candidate dibatalkan dan hilang dari daftar Anda. Tetap tersimpan di sistem dan tercatat di log.', false);
  if (reason == null) return;
  const r = await UI.tablet.softDelete(sid, reason);
  if (!r.ok) return toast(r.msg, 'bad');
  toast('Sesi dibatalkan (soft delete).', 'ok');
  UI.view = { name: 'home' }; render();
}

// ======================================================================
// VERSI & TANDA TANGAN
// ======================================================================
function viewVersions(c) {
  const t = c.t, u = t.userObj(), s = c.s, a = c.version, st = a.state;
  const miss = Rules.missingRequired(c.session, a.data);
  const pend = t.pendingFor(c.session.id), ss = t.syncState();
  const supN = s.versions.filter(v => v.state === 'SUPERSEDED').length;
  const visible = s.versions.filter(v => v.state !== 'SUPERSEDED' && !v.deleted).sort((x, y) => y.no - x.no);
  const btn = (label, action, cls, fn) => {
    const can = Rules.can(u, action, c.session, s.versions);
    return h('button', { class: 'btn ' + (cls || ''), disabled: !can.ok, title: can.ok ? '' : can.msg, onclick: fn }, label);
  };
  const promote = async () => {
    const r = await t.promote(c.session.id);
    if (r.missing) {
      UI.view = Object.assign({}, UI.view, { sec: r.missing[0].section, missing: r.missing.map(m => m.k) });
      toast(`Promote ditolak: ${r.missing.length} field Wajib kosong. Draft tetap tersimpan.`, 'bad');
      render(); return;
    }
    if (!r.ok) return toast(r.msg, 'bad');
    toast('v' + a.no + ' → Final Candidate.', 'ok'); render();
  };
  const revise = async () => {
    const r = await t.newVersion(c.session.id);
    if (!r.ok) return toast(r.msg, 'bad');
    toast(`Versi baru v${r.no} (Draft) dibuat. Versi lama tetap utuh.`, 'ok');
    UI.view = Object.assign({}, UI.view, { sec: 'hdr1' }); render();
  };
  const signed = Rules.currentSigned(s.versions);
  return h('div', null,
    h('div', { class: 'sechead' }, h('h2', null, 'Versi & Persetujuan client')),
    h('div', { class: 'card stack' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, `Versi aktif: v${a.no}`), stateChip(st)),
      st === 'DRAFT' ? (miss.length ? h('div', { class: 'banner warn' }, h('b', null, `${miss.length} field Wajib belum terisi. `), 'Auto-save tetap berjalan; promote ke Final Candidate butuh semua Wajib.',
        h('div', { class: 'opts', style: 'margin-top:8px' }, miss.map(m => h('button', { class: 'opt', onclick: () => { UI.view = Object.assign({}, UI.view, { sec: m.section, missing: miss.map(x => x.k) }); render(); } }, `${m.sectionTitle.replace('Common Header — ', '')}: ${m.label}`))))
        : h('div', { class: 'banner ok' }, 'Semua field Wajib terisi. Siap ditandai Final Candidate.')) : null,
      st === 'FC' ? h('div', { class: 'banner info' }, 'Final Candidate: isi dikunci. Tunjukkan ringkasan ke client lalu minta persetujuan client, atau buat revisi bila ada perubahan.') : null,
      st === 'SIGNED' ? h('div', { class: 'banner ok' }, `Disetujui client ${fmtDT(a.signedAt)}${a.consent ? ' (' + a.consent.version + ')' : ''}. Isi Signed immutable — revisi membuat versi baru yang perlu persetujuan ulang.`) : null,
      signed && signed.id !== a.id ? h('div', { class: 'banner info' }, `Versi Signed yang berlaku: v${signed.no}. Versi ini akan menjadi Superseded setelah v${a.no} disetujui client.`) : null,
      h('div', { class: 'row' },
        st === 'DRAFT' ? btn('Tandai Final Candidate', 'promote', 'primary', promote) : null,
        st === 'DRAFT' ? btn('Simpan sebagai versi baru', 'revise', '', revise) : null,
        st === 'FC' ? btn('Minta persetujuan client', 'sign', 'primary', () => openConsent(c.session.id)) : null,
        st === 'FC' ? btn('Revisi → versi baru (Draft)', 'revise', '', revise) : null,
        st === 'SIGNED' ? h('button', { class: 'btn primary', onclick: () => openPrint(c.session.id, a.id) }, 'Cetak / Kirim') : null,
        st === 'SIGNED' ? btn('Revisi → versi baru (perlu persetujuan ulang)', 'revise', '', revise) : null),
      h('div', { class: 'small', id: 'sesssync' }, 'Sync sesi ini: ', pend ? `${pend} perubahan menunggu · ${ss.label}` : 'semua perubahan sudah di server', ss.err && pend ? ' — ' + ss.err : '')),
    h('h3', { style: 'margin:18px 0 8px' }, 'Riwayat versi'),
    h('table', { class: 't' }, h('thead', null, h('tr', null, ['Versi', 'Status', 'Dibuat', 'Terakhir diubah', 'Catatan', ''].map(x => h('th', null, x)))),
      h('tbody', null, visible.map(v => h('tr', { class: 'click', onclick: () => showVersion(c.session.id, v.id) },
        h('td', null, h('b', null, 'v' + v.no), v.id === a.id ? h('span', { class: 'chip muted', style: 'margin-left:6px' }, 'aktif') : null),
        h('td', null, stateChip(v.state)), h('td', null, fmtDT(v.createdAt)), h('td', null, fmtDT(v.signedAt || v.updatedAt)),
        h('td', { class: 'small' }, v.note || (v.basedOn ? `dari v${v.basedOn}` : '')), h('td', null, h('span', { class: 'small' }, 'Lihat →')))))),
    supN ? h('p', { class: 'small' }, `${supN} versi Superseded disembunyikan dari tampilan TA (tetap tersimpan di DB, terlihat oleh Owner/Reviewer).`) : null,
    h('h3', { style: 'margin:22px 0 8px' }, 'Lainnya'),
    h('div', { class: 'row' },
      st === 'SIGNED' || Rules.hasSigned(s.versions) ? btn(c.session.flag ? 'Sudah di-flag' : 'Flag / request archive…', 'flag', '', async () => {
        const reason = await askReason('Flag / request archive', 'Record Signed tidak bisa dihapus TA. Flag diteruskan ke Owner/Eksekutor untuk diputuskan. Alasan wajib.');
        if (!reason) return; const r = await t.flag(c.session.id, reason); r.ok ? toast('Flag terkirim.', 'ok') : toast(r.msg, 'bad'); render();
      }) : null,
      h('button', { class: 'btn', onclick: async () => { const hid = (c.session.hiddenBy || []).includes(u.id); await t.hide(c.session.id, !hid); toast(hid ? 'Ditampilkan lagi di daftar.' : 'Disembunyikan dari daftar Anda. Status record tidak berubah.', 'ok'); UI.view = { name: 'home' }; render(); } },
        (c.session.hiddenBy || []).includes(u.id) ? 'Tampilkan lagi di daftar saya' : 'Hide from my list'),
      btn(Rules.hasSigned(s.versions) && (st === 'DRAFT' || st === 'FC') ? 'Batalkan revisi ini (soft delete)…' : 'Batalkan sesi (soft delete)…', 'softDelete', 'danger', () => cancelSession(c.session.id)),
      !Rules.can(u, 'softDelete', c.session, s.versions).ok ? h('span', { class: 'small' }, Rules.can(u, 'softDelete', c.session, s.versions).msg) : null),
    h('p', { class: 'small', style: 'margin-top:12px' }, 'Client minta datanya dihapus atau diubah? Teruskan ke Owner/Eksekutor (di luar app). TA App bukan kanal permintaan privasi (A4 §3.1).'),
    c.session.flag ? h('div', { class: 'banner warn', style: 'margin-top:12px' }, `Di-flag ${fmtDT(c.session.flag.at)}: ${c.session.flag.reason}`) : null);
}
function showVersion(sid, vid) {
  const s = UI.tablet.snap(sid), v = s.versions.find(x => x.id === vid);
  modal(`v${v.no} — ${STATE[v.state]}`, h('div', null,
    v.note ? h('div', { class: 'banner warn' }, v.note) : null,
    summaryView(s.session, v.data, { all: false }),
    v.state === 'SIGNED' || v.state === 'SUPERSEDED' ? h('div', null, h('h4', null, 'Persetujuan client'), consentInfo(v)) : null), null, true);
}

// ---------- persetujuan klik client (Review Owner 26 Nov 2026 §3a — menggantikan tanda tangan) ----------
function consentInfo(v) {
  const c = v.consent;
  if (!c) return h('p', { class: 'small' }, 'Data persetujuan belum diterima dari server.');
  return h('p', { class: 'small' }, `Disetujui ${fmtDT(c.acceptedAtDevice || c.acceptedAt)} · teks ${c.version} · TA ${userName(c.ta)} · perangkat ${c.device}`,
    v.contentHash ? [h('br'), h('span', { class: 'mono' }, 'Hash isi: ' + v.contentHash)] : null);
}
async function openConsent(sid) {
  const t = UI.tablet, s = t.snap(sid), a = Rules.activeVersion(s.versions);
  if (!t.st.consent) await t.loadConsent();
  const text = t.st.consent;
  if (!text) { toast('Teks persetujuan belum termuat dari server. Sambungkan WiFi lalu coba lagi.', 'bad'); return; }
  const checks = text.statements.map(() => false);
  const okBtn = h('button', { class: 'btn primary', disabled: true, onclick: submit }, 'OK');
  const err = h('div', { class: 'banner bad', style: 'display:none' });
  const close = () => ov.remove();
  const items = text.statements.map((st, i) => h('label', { class: 'cbx' },
    h('input', { type: 'checkbox', onchange: e => { checks[i] = e.target.checked; okBtn.disabled = !checks.every(Boolean); } }),
    h('span', null, st)));
  async function submit() {
    if (!checks.every(Boolean)) return;
    okBtn.disabled = true;
    const r = await t.sign(sid, { version: text.version, checks: checks.slice() });
    if (!r.ok) { err.textContent = r.msg; err.style.display = ''; okBtn.disabled = false; return; }
    close(); toast(`v${a.no} disetujui client. Tersimpan lokal, dikirim ke DB PBC via N8N…`, 'ok'); render();
  }
  const ov = h('div', { class: 'full' }, h('div', { class: 'signwrap stack' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Konfirmasi ringkasan discovery'), h('button', { class: 'btn', onclick: close }, 'Batal')),
    h('p', { class: 'small' }, `${s.session.id} · v${a.no} · ${a.data.h_dealname || ''} · TA: ${userName(s.session.createdBy)}`),
    h('div', { class: 'card' }, summaryView(s.session, a.data)),
    h('div', { class: 'consent stack' },
      h('div', { class: 'row' }, h('b', { class: 'grow' }, text.title), h('span', { class: 'small mono' }, text.version)),
      items,
      h('p', { class: 'small' }, 'Tombol OK aktif setelah semua pernyataan dicentang.'),
      text.footnote ? h('p', { class: 'small', style: 'margin:0' }, text.footnote) : null),
    err,
    h('div', { class: 'row' }, h('div', { class: 'grow' }), okBtn)));
  document.body.appendChild(ov);
}

// ---------- cetak / kirim ----------
function signedDoc(session, v) {
  const t = UI.tablet, c = v.consent, text = t && t.st.consent && c && t.st.consent.version === c.version ? t.st.consent : null;
  return h('div', { class: 'doc printable' },
    h('div', { class: 'hd' }, h('h2', null, 'Ringkasan Discovery — BaliConnect'),
      h('div', { class: 'small' }, `${session.id} · v${v.no} · ${STATE[v.state]} · Flow ${session.flow} ${FLOW_NAME[session.flow]}`)),
    summaryView(session, v.data),
    h('h4', { style: 'margin-top:16px' }, 'Persetujuan client'),
    text ? h('div', { class: 'consent' }, text.statements.map(x => h('div', null, '☑ ' + x)), text.footnote ? h('div', { class: 'small', style: 'margin-top:6px' }, text.footnote) : null) : null,
    consentInfo(v));
}
function openPrint(sid, vid) {
  const s = UI.tablet.snap(sid), v = s.versions.find(x => x.id === vid);
  const text = `Ringkasan Discovery BaliConnect\n${s.session.id} v${v.no} (Signed ${fmtDT(v.signedAt)})\nDeal: ${v.data.h_dealname || ''}\nFlow ${s.session.flow} ${FLOW_NAME[s.session.flow]}\n` +
    Rules.sectionsFor(s.session.flow).flatMap(sec => sec.fields.map(k => [F[k].label, fmtValue(k, s.session, v.data)]).filter(x => x[1])).map(([l, x]) => `- ${l}: ${x}`).join('\n') +
    `\nDisetujui client: ${v.consent ? v.consent.version : ''}\nHash isi: ${v.contentHash || ''}`;
  const ov = h('div', { class: 'full' },
    h('div', { class: 'signwrap noprint row' }, h('h2', { class: 'grow' }, 'Cetak / Kirim versi Signed'),
      h('button', { class: 'btn primary', onclick: () => { try { window.print(); } catch (e) { } toast('Bila dialog cetak tidak muncul (mis. di dalam viewer Claude), buka file HTML langsung di browser tablet.', 'info'); } }, 'Cetak / simpan PDF'),
      h('a', { class: 'btn', href: 'mailto:?subject=' + encodeURIComponent('Ringkasan Discovery ' + s.session.id) + '&body=' + encodeURIComponent(text), target: '_blank' }, 'Email'),
      h('a', { class: 'btn', href: 'https://wa.me/?text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener' }, 'WhatsApp'),
      h('button', { class: 'btn', onclick: () => ov.remove() }, 'Tutup')),
    h('p', { class: 'noprint small', style: 'max-width:980px;margin:0 auto;padding:0 20px' }, 'Email/WA mengirim teks ringkasan; untuk dokumen lengkap dengan persetujuan client, simpan sebagai PDF lalu lampirkan.'),
    signedDoc(s.session, v));
  document.body.appendChild(ov);
}
