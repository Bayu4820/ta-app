// Uji ujung-ke-ujung: build produksi (ta-app.html) → gateway (perilaku N8N) → Postgres sungguhan.
// Dua browser context = dua tablet fisik terpisah (IndexedDB masing-masing).
//   node tests/e2e_api.mjs http://127.0.0.1:8790 kunci-uji
import { execFileSync } from 'child_process';
const { chromium } = await import('playwright');   // npm i -D playwright && npx playwright install chromium

const BASE = process.argv[2] || 'http://127.0.0.1:8790', KEY = process.argv[3] || 'kunci-uji';
const SHOTS = process.env.SHOTS || '/tmp/';
const results = [];
const ok = (tc, name, cond, info) => { results.push({ tc, name, pass: !!cond, info }); console.log(cond ? 'LULUS' : '*** GAGAL ***', tc, name, info ? '— ' + String(info).slice(0, 140) : ''); };
const q = s => execFileSync('psql', ['-X', '-At', '-c', s], { env: process.env }).toString().trim();
const gwMode = m => fetch(BASE + '/__gateway/mode', { method: 'POST', body: JSON.stringify({ mode: m }) });

const browser = await chromium.launch();
const errors = [];
async function tablet(name) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(name + ': ' + e.message));
  await page.goto(BASE + '/');
  const T = {
    ctx, page,
    btn: async t => { await page.getByRole('button', { name: t }).first().click(); await page.waitForTimeout(250); },
    mbtn: async t => { await page.locator('.modal .actions button', { hasText: t }).first().click(); await page.waitForTimeout(250); },
    click: async (sel, opt) => { await page.locator(sel, opt).first().click(); await page.waitForTimeout(200); },
    fill: async (k, v, tag = 'input') => { await page.locator(`.field[data-k="${k}"] ${tag}`).first().fill(v); await page.waitForTimeout(80); },
    opt: async (k, text) => { await page.locator(`.field[data-k="${k}"] .opt`, { hasText: text }).first().click(); await page.waitForTimeout(150); },
    chip: async () => (await page.locator('#syncchip').textContent()).trim(),
    login: async (id, pin) => { await page.locator('.login input.in').fill(id); await page.fill('.pin', pin); await page.getByRole('button', { name: 'Masuk' }).click(); await page.waitForTimeout(1200); },
    waitSynced: async (ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await T.chip()) === 'Tersinkron') return true; await page.waitForTimeout(400); } return false; },
    shot: n => page.screenshot({ path: SHOTS + n + '.png' }),
  };
  return T;
}

// ---------- Tablet 1 ----------
const A = await tablet('A');
ok('Setup', 'Tanpa API key: dialog pengaturan muncul', await A.page.locator('.modal h3', { hasText: 'Atur koneksi server' }).waitFor({ timeout: 5000 }).then(() => true, () => false));
await A.page.locator('.modal input[type=password]').fill('kunci-salah');
await A.btn('Uji koneksi'); await A.page.waitForTimeout(800);
ok('Setup', 'Uji koneksi dengan key salah ditolak', (await A.page.locator('.modal .row .small').textContent()).startsWith('✗'));
await A.page.locator('.modal input[type=password]').fill(KEY);
await A.btn('Uji koneksi'); await A.page.waitForTimeout(800);
ok('Setup', 'Uji koneksi dengan key benar', (await A.page.locator('.modal .row .small').textContent()).startsWith('✓'));
await A.mbtn('Simpan'); await A.page.waitForLoadState('load'); await A.page.waitForTimeout(800);
ok('Prod', 'Build produksi tanpa panel simulasi', (await A.page.locator('.simbar').count()) === 0);
await A.login('ta1', '0000');
ok('TC-X1', 'PIN salah ditolak di layar', await A.page.locator('.banner.bad', { hasText: 'PIN salah' }).count());
await A.login('ta1', '1111');
ok('TC-X1', 'Login TA-1 lewat API', await A.page.locator('h2', { hasText: 'Sesi discovery saya' }).count());
const devA = q(`SELECT device_id FROM ta.auth_tokens WHERE user_id='ta1' AND active`);
ok('TC-X3', 'ID perangkat unik per tablet tercatat di server', /^TAB-[0-9A-F]{8}$/.test(devA), devA);

// sesi baru Flow 3
await A.btn('+ Sesi baru'); await A.mbtn('Buat sesi');
const sid = (await A.page.locator('.topbar .mono').textContent()).trim();
await A.fill('h_dealname', 'Uji E2E Bank Nusa');
await A.click('.rail button[data-sec="hdr2"]');
await A.page.locator('.field[data-k="h_cust_coo"] select').selectOption('Indonesia');
await A.fill('h_city', 'Jakarta');
await A.opt('h_payee', 'B2B'); await A.opt('h_flow', 'Flow 3'); await A.opt('h_lang', 'Bahasa Indonesia');
await A.click('.rail button[data-sec="f3a"]');
await A.opt('f3_orgtype', 'Corporate'); await A.opt('f3_industry', 'Asuransi'); await A.opt('f3_buyer', 'L&D');
await A.click('.rail button[data-sec="f3b"]');
await A.opt('f3_pillar', 'Team & Culture'); await A.opt('f3_challenge', 'Silo');
await A.fill('f3_outcome', 'Divisi berbagi target bersama', 'textarea');
await A.click('.rail button[data-sec="f3c"]');
await A.fill('f3_peserta', '40 manajer lintas divisi');
await A.opt('f3_durasi', '2 hari 1 malam'); await A.opt('f3_budget', 'Rp 3–5');
await A.click('.rail button[data-sec="f3d"]');
await A.opt('u1', '70%');
await A.click('.rail button[data-sec="f3e"]');
await A.fill('f3_sinopsis', 'Team building untuk memecah silo', 'textarea');
ok('TC-S1', 'Auto-save tersinkron ke server', await A.waitSynced(), await A.chip());
const dbData = JSON.parse(q(`SELECT data FROM ta.versions WHERE session_id='${sid}' AND no=1`));
ok('TC-F4', 'Isi di DB: ID library & U-2 dihitung server', dbData.f3_challenge === 'C-02' && dbData.u2 === '30%' && dbData.f3_funref === 60, JSON.stringify({ c: dbData.f3_challenge, u2: dbData.u2, fr: dbData.f3_funref }));

// TC-S2: offline
await A.ctx.setOffline(true);
await A.click('.rail button[data-sec="f3e"]');
await A.fill('f3_budaya', 'Ditulis saat WiFi putus', 'textarea');
await A.page.waitForTimeout(2500);
const offChip = await A.chip();
ok('TC-S2', 'WiFi putus: data tersimpan lokal, status terlihat', /mencoba|Gagal|menunggu|Menyinkronkan/i.test(offChip), offChip);
await A.btn('Logout');
ok('TC-X5', 'Logout diblokir selama ada draft belum sync', await A.page.locator('.modal h3', { hasText: 'Logout diblokir' }).count());
await A.mbtn('Tetap di app');
await A.ctx.setOffline(false);
await A.page.reload(); await A.page.waitForTimeout(1200);   // tutup & buka app: outbox dimuat ulang dari IndexedDB
await A.page.evaluate(() => { UI.tablet.part().outbox.forEach(o => o.nextAt = 0); UI.tablet.kick(0); });
ok('TC-S2', 'Online lagi: tersinkron tanpa kehilangan', await A.waitSynced(20000), await A.chip());
ok('TC-S2', 'Isian offline sampai di DB, tanpa duplikat versi', q(`SELECT data->>'f3_budaya' FROM ta.versions WHERE session_id='${sid}' AND no=1`) === 'Ditulis saat WiFi putus'
  && q(`SELECT count(*) FROM ta.versions WHERE session_id='${sid}'`) === '1');

// promote + sign
await A.page.locator('.sesrow').first().click(); await A.page.waitForTimeout(300);
await A.click('.rail button[data-sec="versi"]');
await A.btn('Tandai Final Candidate'); await A.waitSynced();
ok('TC-V1', 'Final Candidate di DB', q(`SELECT state FROM ta.versions WHERE session_id='${sid}' AND no=1`) === 'FC');
await gwMode('partial');
await A.btn('Minta persetujuan client');
const cbx = A.page.locator('.full .cbx input');
ok('TC-G8', 'Layar persetujuan: OK nonaktif sebelum semua dicentang', (await cbx.count()) === 3 && await A.page.locator('.full button', { hasText: 'OK' }).isDisabled());
for (let i = 0; i < 3; i++) await cbx.nth(i).check();
await A.page.locator('.full button', { hasText: 'OK' }).click();
await A.page.waitForTimeout(1500);
const toasts = (await A.page.locator('.toast').allTextContents()).join(' | ');
ok('TC-G5b', 'N8N sukses tapi DB tidak tertulis → terdeteksi "sync incomplete"', /incomplete/i.test(toasts) || /belum lengkap/i.test(await A.chip()), toasts);
await A.page.evaluate(() => { UI.tablet.part().outbox.forEach(o => o.nextAt = 0); UI.tablet.kick(0); });
ok('TC-G5b', 'Dikirim ulang → tersinkron', await A.waitSynced(20000));
await gwMode('normal');
ok('TC-G1', 'Signed di DB + persetujuan (versi teks, ID sesi, TA) tercatat', q(`SELECT v.state || '|' || c.consent_version || '|' || c.session_id || '|' || c.ta_id FROM ta.versions v JOIN ta.consents c ON c.version_id=v.id WHERE v.session_id='${sid}' AND v.no=1`) === `SIGNED|CONSENT-v1.0|${sid}|ta1`);
ok('TC-G4', 'discovery_final = isi Signed, satu record', q(`SELECT count(*) || '|' || bool_and(f.data = v.data) FROM ta.discovery_final f JOIN ta.versions v ON v.session_id=f.session_id AND v.no=f.version_no WHERE f.session_id='${sid}'`) === '1|true');
ok('TC-G7', 'Waktu + perangkat persetujuan tercatat', q(`SELECT device_id || '|' || (accepted_at IS NOT NULL AND accepted_at_device IS NOT NULL) FROM ta.consents WHERE session_id='${sid}'`) === `${devA}|true`);
await A.shot('e2e-signed');

// revisi saat N8N gagal 2x → retry
await gwMode('fail2');
await A.click('.rail button[data-sec="versi"]');
await A.btn('Revisi → versi baru (perlu persetujuan ulang)');
await A.page.waitForTimeout(2000);
const retryChip = await A.chip();
await A.page.evaluate(() => { UI.tablet.part().outbox.forEach(o => o.nextAt = 0); UI.tablet.kick(0); });
await A.page.waitForTimeout(1500);
await A.page.evaluate(() => { UI.tablet.part().outbox.forEach(o => o.nextAt = 0); UI.tablet.kick(0); });
ok('TC-G5a', '503 berulang → retry otomatis, lalu tersinkron', await A.waitSynced(20000), retryChip);
await gwMode('normal');
ok('TC-V2', 'Versi v2 Draft dibuat, v1 tetap Signed', q(`SELECT string_agg(no || ':' || state, ',' ORDER BY no) FROM ta.versions WHERE session_id='${sid}'`) === '1:SIGNED,2:DRAFT');

// ---------- Tablet 2: login akun yang sama → tablet 1 terkunci ----------
const B = await tablet('B');
await B.page.locator('.modal input[type=password]').waitFor();
await B.page.locator('.modal input[type=password]').fill(KEY); await B.mbtn('Simpan'); await B.page.waitForTimeout(800);
await B.login('ta1', '1111');
ok('TC-X4', 'Tablet baru menampilkan sesi yang sudah sync', (await B.page.locator('.sesrow').count()) === 1);
await A.page.waitForTimeout(5000);
ok('TC-X3', 'Tablet 1 terkunci karena login di tablet lain', (await A.page.locator('.lockbox').textContent().catch(() => '')).includes('perangkat lain'));
await A.shot('e2e-locked');
await B.btn('Logout'); await B.page.waitForTimeout(500);

// ---------- Konsol Owner & Eksekutor lewat API ----------
await B.login('owner', '9999'); await B.page.waitForTimeout(1500);
ok('Konsol', 'Owner melihat sesi dari DB', await B.page.locator('table.t tbody tr', { hasText: 'Uji E2E Bank Nusa' }).count());
await B.page.locator('table.t tbody tr', { hasText: 'Uji E2E Bank Nusa' }).click(); await B.page.waitForTimeout(500);
await B.btn('Catat permintaan privasi');
await B.page.locator('.modal .opt', { hasText: 'Hard delete data pribadi' }).click();
await B.page.locator('.modal textarea').fill('Client minta data pribadinya dihapus (uji staging)');
await B.mbtn('Catat permintaan'); await B.page.waitForTimeout(1500);
await B.btn('Approve (Owner)'); await B.page.waitForTimeout(1500);
await B.btn('Metrik'); await B.page.waitForTimeout(1500);
ok('TC-M1', 'Metrik dari DB tampil', (await B.page.locator('.kpi').count()) === 6, (await B.page.locator('.kpi .v').allTextContents()).join(' · '));
await B.shot('e2e-metrics');
await B.btn('Logout'); await B.page.waitForTimeout(500);
await B.login('bayu', '5555'); await B.page.waitForTimeout(1500);
await B.btn('Privasi (A4)'); await B.page.waitForTimeout(1500);
await B.btn('Eksekusi'); await B.page.locator('.modal .btn.danger').click(); await B.page.waitForTimeout(1800);
ok('TC-A5', 'Eksekusi hapus data pribadi lewat konsol → tercatat + hash, record & persetujuan tetap',
  q(`SELECT (s.personal_deleted_at IS NOT NULL) || '|' || (SELECT count(*) FROM ta.consents c WHERE c.session_id=s.id) || '|' || (SELECT count(*) FROM ta.audit_log l WHERE l.entity=s.id AND l.action='PRIVASI_HARD_DELETE_DATA_PRIBADI' AND l.detail ~ '[0-9a-f]{64}') FROM ta.sessions s WHERE s.id='${sid}'`) === 'true|1|1');
await B.btn('Audit log'); await B.page.waitForTimeout(1500);
await B.btn('Verifikasi rantai hash'); await B.page.waitForTimeout(1200);
ok('TC-A2', 'Verifikasi rantai hash dari konsol', (await B.page.locator('.content .row .small').last().textContent()).startsWith('✓'));
// Tab "Uji aturan" tidak ada di build produksi → aksi terlarang dikirim langsung lewat API dari tablet konsol yang sama.
ok('Produksi', 'Tab DB staging & Uji aturan tidak ada di build produksi', (await B.page.getByRole('button', { name: 'Uji aturan' }).count()) === 0
  && (await B.page.getByRole('button', { name: 'DB staging' }).count()) === 0);
const tests = await B.page.evaluate(async () => {
  const tok = UI.tablet.st.auth.token, all = (await Server.all(tok)).sessions;
  const signed = all.find(r => r.versions.some(v => v.state === 'SIGNED')), any = all[0];
  return [
    await Server.webhook({ key: uid('t_'), type: 'saveDraft', sessionId: signed.session.id, versionId: signed.versions.find(v => v.state === 'SIGNED').id, data: { h_dealname: 'DIUBAH' } }, tok, 'Konsol'),
    await Server.tamperAudit(tok, 1, 'delete'),
    await Server.hardDeleteDirect(tok, any.session.id),
  ].map(r => r.ok ? 'BERHASIL' : 'DITOLAK ' + r.msg);
});
ok('TC-V3/A2/P8', 'Aksi terlarang lewat API semua DITOLAK', tests.length === 3 && tests.every(t => t.startsWith('DITOLAK')), tests.join(' || '));
await B.shot('e2e-console');
ok('Audit', 'Rantai hash di DB utuh', JSON.parse(q('SELECT ta.verify_audit_chain()')).ok);

console.log('\nERRORS:', errors.length ? errors : 'none');
const fail = results.filter(r => !r.pass).length;
console.log(`HASIL: ${results.length - fail} lulus, ${fail} gagal dari ${results.length}`);
await browser.close();
process.exit(fail ? 1 : 0);
