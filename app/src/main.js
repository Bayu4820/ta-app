/* main.js — boot, panel simulasi, data contoh, halaman "Tentang prototipe" */
'use strict';

const SimStore = new KV('tapp_sim_v1');
const SettingsStore = new KV('tapp_settings_v1');
let Settings = { mode: 'sim', endpoint: '', apiKey: '' };
const Tablets = {};

async function saveSim() { await SimStore.set('sim', { offset: Clock.offset, wifi: Sim.wifi, mode: Server.n8n.mode, cur: UI.tablet.id }); }
function attach(t) {
  t.on(ev => {
    if (t !== UI.tablet) return;
    if (ev && ev.toast) return toast(ev.toast, ev.kind);
    if (ev === 'auth') { UI.view = { name: 'home' }; render(); return; }
    refreshChrome();
    if (ev === 'data' && UI.view.name === 'home' && !document.querySelector('.overlay,.full')) render();
  });
}
async function openTablet(id) {
  if (Tablets[id]) Tablets[id].stop();
  Tablets[id] = await new Tablet(id).load(); attach(Tablets[id]);
  return Tablets[id];
}

// ---------------- PWA: pasang di tablet ----------------
let installPrompt = null;
function setupPwa() {
  if (!DEPLOY.production) return;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (!UI.tablet || !UI.tablet.st.auth) render(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; toast('TA App terpasang di tablet ini.', 'ok'); render(); });
  if ('serviceWorker' in navigator && window.isSecureContext)
    navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker gagal didaftarkan', e));
}
function isInstalled() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
async function installApp() {
  if (!installPrompt) return;
  installPrompt.prompt();
  try { await installPrompt.userChoice; } catch (e) { }
  installPrompt = null; render();
}

async function boot() {
  setupPwa();
  Settings = Object.assign(Settings, (await SettingsStore.get('s')) || {});
  if (DEPLOY.production) { Settings.mode = 'api'; Settings.endpoint = Settings.endpoint || DEPLOY.endpoint; }
  if (DEPLOY.review) Settings.mode = 'sim';
  const sim = (await SimStore.get('sim')) || {};
  if (Settings.mode === 'api') {
    RemoteServer.configure({ endpoint: Settings.endpoint, apiKey: Settings.apiKey });
    Server = RemoteServer; Clock.offset = 0;
  } else {
    await Server.init();
    Clock.offset = sim.offset || 0; Server.n8n.mode = sim.mode || 'normal';
  }
  Sim.wifi = DEPLOY.production ? { A: true, B: true } : sim.wifi || { A: true, B: true };
  const single = DEPLOY.production || DEPLOY.review;   // review: satu orang = satu tablet
  await openTablet('A'); if (!single) await openTablet('B');
  UI.tablet = Tablets[single ? 'A' : sim.cur || 'A'];
  if (Server.remote && UI.tablet.st.auth) Server.loadUsers(UI.tablet.st.auth.token).then(() => render());
  render();
  if (Server.remote && !Settings.apiKey) showSettings(true);
  setInterval(() => { const c = document.getElementById('simclock'); if (c) c.textContent = fmtDT(Clock.iso()); }, 15000);
}

function render() {
  const root = document.getElementById('app');
  const t = UI.tablet, a = t.st.auth;
  let screen;
  if (!a) screen = viewLogin();
  else if (a.mustChangePin || UI.view.name === 'changePin') screen = viewChangePin();
  else if (a.role === 'TA') screen = UI.view.name === 'session' ? viewSession() : viewHome();
  else screen = viewAdmin();
  if (DEPLOY.production) { root.replaceChildren(h('div', { class: 'device prod' }, screen)); return; }
  root.replaceChildren(simBar(), h('div', { class: 'simnote' }, Server.remote
      ? `Mode API: terhubung ke ${Settings.endpoint}. Data tersimpan di DB PBC sungguhan — pakai data contoh fiktif di staging.`
      : DEPLOY.review
        ? `Versi REVIEW ${APP_VERSION} — semua data fiktif dan hanya tersimpan di browser Anda (tidak dikirim ke server mana pun). Panel gelap di atas untuk simulasi; mulai dengan "Isi data contoh", panduan di "Tentang prototipe".`
        : 'Prototipe dengan data contoh fiktif. N8N dan DB PBC disimulasikan di browser ini; panel gelap di atas hanya untuk uji, bukan bagian dari app TA.'),
    h('div', { class: 'device' }, screen));
}

// ---------------- panel simulasi ----------------
let simAdvanced = false;   // versi review: tombol simulasi lanjutan disembunyikan dulu
function simBar() {
  const t = UI.tablet, a = t.st.auth;
  const b = (label, fn, cls, title) => h('button', { class: cls || '', title: title || '', onclick: fn }, label);
  const modes = [['normal', 'N8N normal'], ['fail2', 'Timeout/5xx 2× lalu pulih'], ['failAlways', 'Timeout/5xx terus'], ['partial', 'N8N sukses, DB gagal (1×)'], ['duplicate', 'Request terkirim ganda']];
  const inSession = a && a.role === 'TA' && UI.view.name === 'session' && UI.view.sid;
  const sep = () => h('span', { class: 'sep' });

  const advanced = [
    DEPLOY.review ? null : ['A', 'B'].map(id => b(`Tablet ${id}${Tablets[id].st.auth ? ' · ' + Tablets[id].st.auth.name.split(' ')[0] : Tablets[id].st.locked ? ' · terkunci' : ''}`,
      async () => { UI.tablet = Tablets[id]; await saveSim(); render(); }, UI.tablet.id === id ? 'on' : '')),
    b(t.online ? 'WiFi: nyala' : 'WiFi: mati', async () => { Sim.wifi[t.id] = !Sim.wifi[t.id]; await saveSim(); if (Sim.wifi[t.id]) t.kick(0); render(); }, t.online ? 'on' : 'off', 'Putus/sambung WiFi tablet ini (TC-S2)'),
    Server.remote ? null : h('select', { title: 'Mode kegagalan N8N (TC-G5a/b/c)', onchange: async e => { Server.n8n.mode = e.target.value; await saveSim(); toast('Mode N8N: ' + e.target.selectedOptions[0].text); render(); } },
      modes.map(([v, l]) => h('option', { value: v, selected: Server.n8n.mode === v }, l))),
    sep(),
    b('Tutup & buka app', async () => { const id = t.id; UI.tablet = await openTablet(id); UI.views[id] = { name: 'home' }; render(); toast('App ditutup lalu dibuka lagi — data dimuat ulang dari IndexedDB tablet.'); }, '', 'TC-S1'),
    Server.remote ? null : b('+1 hari', async () => { Clock.offset += 864e5; await saveSim(); render(); toast('Waktu dimajukan 1 hari: ' + fmtDT(Clock.iso())); }, '', 'Resume lintas pertemuan (TC-S3), retensi backup'),
    a && !Server.remote ? b('Kedaluwarsakan login', async () => { await Server.expireUser(a.userId); toast('Token login dikedaluwarsakan; tablet akan terkunci pada pengecekan berikutnya (≤4 dtk).'); }, '', 'Logout yang tidak dimulai TA (TC-X4)') : null,
    b('Tablet hilang', async () => {
      const ok = await modal(DEPLOY.review ? 'Simulasikan tablet hilang?' : `Simulasikan Tablet ${t.id} hilang?`, h('p', null, 'Seluruh data lokal tablet ini dihapus (seperti tablet hilang/diganti). Draft yang belum sync ikut hilang — ini perilaku yang diterima (C1 §5 no. 8). Data yang sudah sync tetap ada di server.'), [{ t: 'Batal', v: false }, { t: 'Hapus data tablet', cls: 'danger', v: true }]);
      if (ok) { await t.wipe(); UI.views[t.id] = { name: 'home' }; render(); }
    }, '', 'TC-X4'),
    inSession ? [sep(), h('span', { class: 'lbl' }, 'Uji TA'),
      b('Hapus Signed', () => taTest('softDelete'), '', 'TC-P2/P3'), b('Ubah state', () => taTest('stateChange'), '', 'TC-P10'),
      b('Hard delete', () => taTest('hardDelete'), '', 'TC-P7'), b('Ubah Deal Owner', () => taTest('dealOwner'), '', 'TC-P11')] : null,
  ];
  const basic = [
    Server.remote ? null : b('Isi data contoh', seedDemo, '', 'Data contoh fiktif untuk staging'),
    DEPLOY.review ? null : b(Server.remote ? 'Server: API' : 'Server: simulasi', () => showSettings(), Server.remote ? 'on' : '', 'Pilih backend: simulasi di browser atau API sungguhan'),
    b('Reset semua', resetAll),
    b('Tentang prototipe', showAbout),
  ];
  const clock = h('span', { class: 'clock', id: 'simclock' }, fmtDT(Clock.iso()));

  if (!DEPLOY.review) // prototipe lengkap: semua tombol tampil
    return h('div', { class: 'simbar noprint' }, h('span', { class: 'lbl' }, 'Simulasi'), advanced, sep(), basic, h('span', { class: 'grow' }), clock);

  // versi review: sederhana, simulasi lanjutan bisa dibuka
  const notes = [];
  if (!t.online) notes.push('WiFi mati');
  if (!Server.remote && Server.n8n.mode !== 'normal') notes.push('N8N bermasalah');
  if (Clock.offset) notes.push('jam dimajukan');
  return h('div', { class: 'simbar noprint' },
    h('span', { class: 'lbl' }, 'Review'),
    basic,
    sep(),
    b(simAdvanced ? '◂ Sembunyikan simulasi' : 'Simulasi lanjutan ▸', () => { simAdvanced = !simAdvanced; render(); }, simAdvanced ? 'on' : '',
      'WiFi putus, server bermasalah, tablet hilang, dan uji aturan — untuk menguji test case C1'),
    !simAdvanced && notes.length ? h('span', { class: 'chip warn' }, 'Aktif: ' + notes.join(', ')) : null,
    simAdvanced ? [sep(), advanced, h('span', { class: 'grow' }), clock] : null);
}

async function taTest(kind) {
  const t = UI.tablet, sid = UI.view.sid, tokn = t.st.auth.token;
  if (!t.online) return toast('Nyalakan WiFi untuk uji langsung ke server.', 'warn');
  const sn = t.snap(sid), act = sn && Rules.activeVersion(sn.versions);
  if (kind === 'softDelete' && act && act.state !== 'SIGNED')
    return toast(`Uji ini butuh versi aktif Signed (sekarang v${act.no} ${STATE[act.state]}). Draft/FC memang boleh dibatalkan TA.`, 'warn');
  let r;
  if (kind === 'dealOwner') r = await Server.setDealOwner(tokn, sid, 'ta2');
  else r = await Server.webhook({ key: uid('t_'), type: kind, sessionId: sid, to: 'DRAFT', reason: 'uji' }, tokn, t.deviceId);
  toast((r.ok ? 'DITERIMA ✗: ' : 'DITOLAK ✓: ') + (r.msg || ''), r.ok ? 'bad' : 'ok');
}

async function resetAll() {
  const ok = await modal('Reset semua data demo?', h('p', null, Server.remote ? 'Data lokal kedua tablet dihapus. Database server TIDAK ikut direset (gunakan tools/reset_db.sh di staging).' : 'Server simulasi, kedua tablet, dan jam simulasi dikembalikan ke kosong.'), [{ t: 'Batal', v: false }, { t: 'Reset', cls: 'danger', v: true }]);
  if (!ok) return;
  await Server.reset();   // mode API: server sungguhan TIDAK direset, hanya data tablet
  for (const id of Object.keys(Tablets)) { await Tablets[id].wipe(); }
  Clock.offset = 0; Sim.wifi = { A: true, B: true }; Server.n8n.mode = Server.remote ? 'remote' : 'normal'; Server.n8n.attempts = {}; Server.n8n.dupBlocked = 0;
  UI.views = {}; await saveSim(); render(); toast('Data demo direset.', 'ok');
}

// ---------------- data contoh fiktif ----------------
async function seedSign(user, sid, vno, vid, data) {   // persetujuan klik client (data contoh)
  return Server.seedApply(user, { key: `sign:${sid}:v${vno}`, type: 'sign', sessionId: sid, versionId: vid, signedData: data,
    consentVersion: CONSENT.version, checks: CONSENT.statements.map(() => true), acceptedAt: Clock.iso() });
}
async function seedDemo() {
  const base = Clock.offset, day = 864e5;
  const at = d => { Clock.offset = base - d * day; };
  const mk = async (user, d, flow, data, dealOwner) => {
    at(d);
    const dd = new Date(Clock.now());
    const sid = `DS-${dd.getFullYear()}${String(dd.getMonth() + 1).padStart(2, '0')}${String(dd.getDate()).padStart(2, '0')}-${shortCode()}`, vid = uid('v_');
    await Server.seedApply(user, { key: uid('s_'), type: 'createSession', session: { id: sid, flow: null, createdAt: Clock.iso(), dealOwner: dealOwner || user }, version: { id: vid, data: {} } });
    await Server.seedApply(user, { key: uid('s_'), type: 'saveDraft', sessionId: sid, versionId: vid, data, baseRev: 1 });
    return { sid, vid };
  };
  const H = (deal, flow, extra) => Object.assign({ h_dealname: deal, h_ta_coo: 'Indonesia', h_cust_coo: 'Indonesia', h_city: 'Jakarta', h_payee: flow === '4' ? 'B2C' : 'B2B', h_flow: flow, h_lang: 'Bahasa Indonesia' }, extra);
  try {
    // 1) TA-1 · Flow 3 · v1 Signed → revisi v2 Signed (v1 Superseded)
    const f3 = H('Rina Bank Nusa Leadership', '3', { f3_orgtype: 'Corporate', f3_industry: 'Perbankan & Keuangan', f3_buyer: 'HR Director', f3_pillar: 'Leadership Development', f3_challenge: 'C-07', f3_challenge_elab: 'Kepala cabang baru dipromosikan dari sales, belum terbiasa memimpin tim.', f3_outcome: 'Kepala cabang berani mendelegasikan dan rapat cabang lebih singkat.', f3_peserta: '30 kepala cabang, level manajer menengah', f3_durasi: '3 hari 2 malam', f3_budget: 'Rp 5–10 juta / pax', f3_funref: 30, u1: '60%', u2: '40%', f3_sigmod: ['Impact'], f3_sinopsis: 'Program pengembangan kepala cabang dengan refleksi harian dan satu sesi Impact di desa.' });
    const s1 = await mk('ta1', 3, '3', f3);
    at(2.8); await Server.seedApply('ta1', { key: uid('s_'), type: 'promote', sessionId: s1.sid, versionId: s1.vid });
    at(2.7); await seedSign('ta1', s1.sid, 1, s1.vid, f3);
    at(1); const v2 = uid('v_'); const f3b = Object.assign({}, f3, { f3_budget: 'Rp 10–20 juta / pax', f3_durasi: '4 hari 3 malam' });
    await Server.seedApply('ta1', { key: uid('s_'), type: 'newVersion', sessionId: s1.sid, fromVersionId: s1.vid, newVersionId: v2, data: f3b });
    await Server.seedApply('ta1', { key: uid('s_'), type: 'promote', sessionId: s1.sid, versionId: v2 });
    at(0.9); await seedSign('ta1', s1.sid, 2, v2, f3b);
    // 2) TA-1 · Flow 1 · Draft sebagian, lintas dua hari
    const s2 = await mk('ta1', 1, '1', H('Joko Paguyuban Solo Raya', '1', { h_city: 'Surakarta', f1_kategori: 'Business & Corporate', f1_event: 'E-10', f1_profil: 'Paguyuban pengusaha asal Solo di Jakarta', f1_pengikat: ['Bisnis', 'Geografis'], f1_jumlah: 45 }));
    at(0); await Server.seedApply('ta1', { key: uid('s_'), type: 'saveDraft', sessionId: s2.sid, versionId: s2.vid, data: H('Joko Paguyuban Solo Raya', '1', { h_city: 'Surakarta', f1_kategori: 'Business & Corporate', f1_event: 'E-10', f1_profil: 'Paguyuban pengusaha asal Solo di Jakarta', f1_pengikat: ['Bisnis', 'Geografis'], f1_jumlah: 45, f1_durasi: '3 hari 2 malam' }), baseRev: 2 });
    // 3) TA-1 · Flow 4 · Final Candidate
    const f4 = H('Sarah Honeymoon Mei', '4', { h_cust_coo: 'Australia', h_city: 'Melbourne', h_lang: 'English', f4_who: 2, f4_who_text: '2 dewasa (29, 31)', f4_return: 'Pernah 1–2 kali', f4_draws: ['RE', 'WJ'], f4_specific: 'Ingin melukat dan makan malam privat di sawah', u1: '50%', u2: '50%', f4_occasion: 'Honeymoon', f4_month: 'Mei' });
    const s3 = await mk('ta1', 0.5, '4', f4);
    await Server.seedApply('ta1', { key: uid('s_'), type: 'promote', sessionId: s3.sid, versionId: s3.vid });
    // 4) TA-2 · Flow 2 · Draft
    await mk('ta2', 0.3, '2', H('Dewi Coach Leadership Camp', '2', { h_city: 'Bandung', f2_program: 'P-01', f2_leader: 'Executive coach, 15 tahun di industri FMCG', f2_peran: 'Co-design', f2_jumlah: 25 }), 'owner');
  } finally { Clock.offset = base; }
  for (const id of Object.keys(Tablets)) if (Tablets[id].st.auth && Tablets[id].st.auth.role === 'TA') await Tablets[id].pull();
  render(); toast('Data contoh fiktif dibuat: 3 sesi TA-1, 1 sesi TA-2.', 'ok');
}

// ---------------- tentang prototipe ----------------
const ABOUT_HTML = `
<div class="prose">
<p><b>Untuk apa.</b> Prototipe kerja TA App yang dibangun langsung dari B1 v0.8, B1A v0.4, B1B v0.3, B1C v0.3, A1/A2/A4, dan keputusan Konsep C1 §5. Bisa dipakai sebagai <b>referensi perilaku</b> untuk Bayu dan untuk latihan uji C1 oleh Owner (Reviewer). Ini <b>bukan</b> app produksi.</p>
<p><b>Yang nyata:</b> form 4 flow + Common Header + Field Universal persis sesuai jumlah B1 §9.2; library B1A/B1B/B1C lengkap; validasi Wajib; auto-save ke IndexedDB tablet; outbox + sync dengan retry, idempotency key, dan verifikasi pasca-sukses; state Draft → Final Candidate → Signed → Superseded; tanda tangan layar sentuh (pointer events: jari & stylus) dengan hash SHA-256; audit log append-only dengan rantai hash; permission A1 §3 ditegakkan di server, bukan hanya di UI; operasi privasi A4; metrik A2 §5.1.</p>
<p><b>Yang disimulasikan:</b> N8N webhook dan Postgres DB PBC berjalan di browser (IndexedDB terpisah). ${DEPLOY.review ? 'WiFi' : 'Dua tablet (A/B), WiFi'}, mode kegagalan N8N, jam, dan tablet hilang diatur dari panel gelap. Backup harian dicatat, bukan pg_dump sungguhan. HTTPS (TC-X2) dan cetak/kirim sungguhan baru bisa diuji di deployment.</p>
<h4>Keputusan yang saya ambil (perlu dicek Owner/Bayu)</h4>
<ul>
<li><b>Login kedua menonaktifkan sesi pertama</b> (C1 §5 no. 6). Alasan: TA yang ganti/kehilangan tablet tetap bisa langsung bekerja. Tablet lama terkunci, draft lokalnya tetap tersimpan.</li>
<li><b>Tidak ada last-write-wins:</b> bila tablet yang baru kembali membawa isian untuk versi yang sudah diubah di tablet lain, isian itu disimpan sebagai <b>versi Draft terpisah</b> bertanda konflik; tidak ada yang tertimpa.</li>
<li><b>Draft juga disimpan di server</b> (Titik Tanya Owner #3), supaya draft yang sudah sync muncul di tablet baru (TC-X4).</li>
<li><b>Final Candidate dikunci</b> (read-only). Perubahan setelah FC = versi baru (Draft).</li>
<li><b>Superseded terjadi saat versi baru ditandatangani</b>, bukan saat revisi dimulai. Sebelum itu, versi Signed lama tetap berlaku.</li>
<li><b>Deal Owner dipilih saat "Sesi baru"</b>; setelah itu hanya Owner/Eksekutor.</li>
<li><b>Flow terkunci</b> begitu ada isian lain selain Payee/Flow yang tersimpan.</li>
<li><b>Persetujuan klik</b> menggantikan tanda tangan (Review Owner 26 Nov 2026): client mencentang semua pernyataan <code>${CONSENT.version}</code> lalu OK. Tersimpan: waktu, versi teks, ID sesi, TA yang bertugas. Tidak ada nama/gambar client. Di staging/produksi teks diambil dari database dan bisa diganti tanpa ubah kode.</li>
<li><b>Revisi per final</b> = nomor versi Signed pertama − 1. <b>Resume berhasil</b> = sesi aktif ≥2 hari tanpa konflik versi. Sesi yang dibatalkan TA tidak masuk penyebut metrik.</li>
<li>Field "Who's coming" dianggap terisi bila jumlah orang terisi; teks komposisi opsional.</li>
</ul>
<h4>Nilai dropdown sementara (Titik Wajib Tanya Owner #4)</h4>
<p>B1 tidak menetapkan nilai untuk daftar berikut; saya isi nilai sementara di <code>config.js</code>:</p>
<ul>${PLACEHOLDER_LISTS.map(([l, k]) => `<li><b>${l}:</b> ${OPT[k].join(' · ')}</li>`).join('')}</ul>
<h4>Cara menguji dengan C1 (ringkas)</h4>
<ul>
<li><b>TC-F1–F14:</b> login TA-1 (PIN 1111) → Sesi baru → isi tiap flow. Hitungan Wajib/Pelengkap ada di setiap layar. Helper text privasi muncul saat field difokuskan.</li>
<li><b>TC-S1–S4:</b> isi field → "Tutup &amp; buka app"; matikan WiFi, isi, nyalakan lagi; "+1 hari" untuk resume.</li>
<li><b>TC-V1–V5:</b> tab "Versi &amp; Persetujuan": simpan versi baru, tandai FC, revisi, persetujuan client (centang semua pernyataan → OK). Log di konsol Owner/Reviewer → Audit log.</li>
<li><b>TC-P*:</b> tombol "Uji TA" (saat sesi terbuka) dan tab "Uji aturan" di konsol.</li>
<li><b>TC-G5a/b/c:</b> pilih mode N8N lalu minta persetujuan client di satu sesi; cek tab DB staging → <code>discovery_final</code> dan <code>processed</code>.</li>
${DEPLOY.review ? '' : '<li><b>TC-X3:</b> login TA-1 di Tablet A, lalu di Tablet B → Tablet A terkunci.</li>'}
<li><b>Kelola akun:</b> login Owner (9999) → tab <i>Kelola akun</i> → <i>+ Tambah TA</i> atau <i>Impor CSV</i> → catat PIN awal → logout → login dengan akun baru → wajib membuat PIN pribadi. Coba PIN salah 5× → terkunci; Owner → <i>Buka kunci / reset PIN</i>.</li>
<li><b>TC-A*:</b> login Owner (9999) / Eksekutor (5555) → Sesi → Catat permintaan privasi → approve → eksekusi. Reviewer (7777) melihat semuanya tanpa tombol aksi.</li>
</ul>
<h4>Belum ada / langkah berikut untuk build produksi</h4>
<ul>
<li>Schema Postgres (B2) dan workflow N8N (B5) sungguhan; model data di tab DB staging bisa jadi titik awal.</li>
<li>Enkripsi data lokal di tablet (B7) dan hosting HTTPS.</li>
<li>PDF ringkasan yang dikirim otomatis via email/WA.</li>
</ul>
</div>`;
function showAbout() {
  modal('Tentang prototipe TA App', h('div', { html: ABOUT_HTML }), null, true);
}

// ---------------- pengaturan server ----------------
async function showSettings(first) {
  let mode = DEPLOY.production ? 'api' : Settings.mode;
  const ep = h('input', { class: 'in', placeholder: 'https://staging.domain-anda/webhook/ta-app', value: Settings.endpoint || DEPLOY.endpoint || '' });
  const key = h('input', { class: 'in', type: 'password', placeholder: 'API key (header X-TA-App-Key)', value: Settings.apiKey || '' });
  const msg = h('div', { class: 'small' });
  const modeBox = DEPLOY.production ? null : h('div', { class: 'opts' }, [['sim', 'Simulasi di browser'], ['api', 'API sungguhan (N8N → DB PBC)']].map(([v, l]) => {
    const b = h('button', { class: 'opt' + (mode === v ? ' sel' : ''), onclick: () => { mode = v; modeBox.querySelectorAll('.opt').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); } }, l);
    return b;
  }));
  const test = h('button', { class: 'btn sm', onclick: async () => {
    msg.textContent = 'Menguji…';
    RemoteServer.configure({ endpoint: ep.value.trim(), apiKey: key.value.trim() });
    const r = await RemoteServer.probe(); msg.textContent = (r.ok ? '✓ ' : '✗ ') + r.msg;
  } }, 'Uji koneksi');
  const r = await modal(first ? 'Atur koneksi server' : 'Pengaturan server', h('div', { class: 'stack' },
    modeBox,
    h('div', null, h('div', { class: 'small' }, 'Endpoint webhook N8N'), ep),
    h('div', null, h('div', { class: 'small' }, 'API key tablet (diberikan Eksekutor)'), key),
    h('div', { class: 'row' }, test, msg),
    h('p', { class: 'small' }, 'Disimpan di tablet ini saja. Login tetap per TA dengan ID + PIN. Ganti mode akan memuat ulang app; draft lokal yang belum sync tetap tersimpan.')),
    [{ t: 'Batal', v: null }, { t: 'Simpan', cls: 'primary', v: true }]);
  if (!r) return;
  const pendingTotal = Object.values(Tablets).reduce((n, t) => n + Object.values(t.st.part).reduce((m, p) => m + p.outbox.length, 0), 0);
  if (mode !== Settings.mode && pendingTotal) {
    toast(`Masih ada ${pendingTotal} perubahan belum sync di mode sekarang. Sync atau logout dulu sebelum ganti mode.`, 'bad'); return;
  }
  if (mode !== Settings.mode) for (const t of Object.values(Tablets)) await t.wipe(); // data simulasi & API tidak dicampur
  Settings = { mode, endpoint: ep.value.trim(), apiKey: key.value.trim() };
  await SettingsStore.set('s', Settings);
  location.reload();
}

boot();
