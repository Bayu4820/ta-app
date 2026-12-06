"""Uji ringan — Dokumen 1 Perbaikan TA App v1.0, perbaikan 5 (10 langkah, satu sesi Flow 3 sampai OK).

Cara pakai (Python 3 + Playwright: pip install playwright && python -m playwright install chromium):
  cd app && python3 build.py
  python3 tests/uji_ringan_perbaikan5.py                      # jalur A: build review/simulasi (dist-vercel/index.html)
  python3 tests/uji_ringan_perbaikan5.py https://<alamat-vercel>/
  # jalur B (build tablet ke server sungguhan): PIN dari Eksekutor lewat variabel lingkungan, TIDAK ditulis di file
  TA_PIN=... OWNER_PIN=... TA_NEW_PIN=... OWNER_NEW_PIN=... API_KEY=... python3 tests/uji_ringan_perbaikan5.py http://127.0.0.1:8790/
Tangkapan layar (layar consent + status Signed) disimpan di folder kerja saat ini.
"""
import asyncio, os, re, sys
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'file://' + os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'dist-vercel', 'index.html'))
# Teks final Consent v1.0 (Owner, 26 Nov 2026) — layar harus menampilkannya persis.
CONSENT_V10 = [
    'Saya sudah membaca ringkasan hasil diskusi ini, dan isinya sesuai dengan yang saya sampaikan.',
    'Saya setuju BaliConnect menggunakan ringkasan ini, beserta nama, jabatan, dan kontak saya, untuk merancang journey dan menyusun proposal.',
    'Saya mengerti bahwa ini bukan dan tidak dapat diartikan sebagai kontrak dan/atau konfirmasi pembelian.',
]
RETENSI = 'Data disimpan 2 tahun sejak kontak terakhir dan bisa dihapus atas permintaan Client'
res = []
def ok(step, name, cond, info=''):
    res.append(bool(cond)); print(('LULUS ' if cond else 'GAGAL ') + f'langkah {step}: {name}', '' if cond else f'— {info}')

async def login(pg, uid, pin, new_pin):
    await pg.fill('#login-id', uid); await pg.fill('#login-pin', pin); await pg.click('button:has-text("Masuk")'); await pg.wait_for_timeout(1200)
    if await pg.locator('text=Buat PIN pribadi').count():
        await pg.fill('#pin-new', new_pin); await pg.fill('#pin-rep', new_pin); await pg.click('button:has-text("Simpan PIN baru")'); await pg.wait_for_timeout(1500)
        return 'buat PIN pribadi'
    return ''

async def main():
    sim = URL.startswith('file:') or 'vercel' in URL
    ta_pin = os.environ.get('TA_PIN', '1111' if sim else ''); owner_pin = os.environ.get('OWNER_PIN', '9999' if sim else '')
    if not ta_pin or not owner_pin: sys.exit('Isi TA_PIN dan OWNER_PIN (PIN dari Eksekutor) untuk jalur B.')
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1280, 'height': 900}, has_touch=True); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        # 1. Buka alamat
        await pg.goto(URL); await pg.wait_for_timeout(900)
        if await pg.evaluate('!!Server.remote'):
            await pg.fill('.modal input[type=password]', os.environ.get('API_KEY', 'kunci-uji')); await pg.click('.modal button:has-text("Simpan")'); await pg.wait_for_timeout(1500)
        ver = await pg.inner_text('#app-version')
        ok(1, f'alamat terbuka, {ver}', 'prototipe-0.6' in ver, ver)
        # 2. Login TA
        extra = await login(pg, 'ta1', ta_pin, os.environ.get('TA_NEW_PIN', '583920'))
        ok(2, 'login TA' + (f' ({extra})' if extra else ''), await pg.locator('button:has-text("+ Sesi baru")').count() == 1)
        # 3. Sesi baru, Flow 3
        await pg.click('button:has-text("+ Sesi baru")'); await pg.click('.modal button:has-text("Buat sesi")'); await pg.wait_for_timeout(700)
        await pg.click('.rail button[data-sec="hdr2"]'); await pg.wait_for_timeout(300)
        await pg.locator('.field[data-k="h_flow"] .opt', has_text='Flow 3').first.click(); await pg.wait_for_timeout(600)
        sid = await pg.evaluate('UI.view.sid')
        ok(3, f'sesi {sid} dibuat, Flow 3', await pg.evaluate(f"UI.tablet.snap('{sid}').session.flow") == '3')
        # 4. Isi semua field Wajib (satu sengaja dikosongkan dulu untuk langkah 5)
        await pg.evaluate(f'''async () => {{ const t = UI.tablet, sid = '{sid}', vid = Rules.activeVersion(t.snap(sid).versions).id;
          await t.setField(sid, vid, 'u1', '60%');
          await t.setFields(sid, vid, {{"h_dealname":"Uji Ringan Perbaikan 5","h_ta_coo":"Indonesia","h_cust_coo":"Indonesia","h_city":"Jakarta","h_payee":"B2B","h_lang":"Bahasa Indonesia",
            "f3_orgtype":"Corporate","f3_industry":"Perbankan & Keuangan","f3_buyer":"HR Director","f3_pillar":"Leadership Development",
            "f3_challenge":"C-07","f3_challenge_elab":"Kepala cabang baru","f3_outcome":"Berani mendelegasikan","f3_peserta":"30 kepala cabang",
            "f3_durasi":"3 hari 2 malam","f3_budget":"Rp 5–10 juta / pax","f3_funref":30}}); render(); }}''')
        await pg.wait_for_timeout(800)
        chip1 = await pg.inner_text('#reqchip')
        # 5. Final Candidate dengan satu Wajib kosong → ditolak + ditunjukkan
        await pg.click('.rail button[data-sec="versi"]'); await pg.wait_for_timeout(400)
        await pg.click('button:has-text("Tandai Final Candidate")'); await pg.wait_for_timeout(700)
        toast = await pg.inner_text('body')
        shown = await pg.evaluate('UI.view.missing || []')
        ok(5, f'FC ditolak saat Wajib kosong ({chip1}) dan field ditunjukkan: {shown}', 'Promote ditolak' in toast and shown == ['f3_sinopsis'], shown)
        await pg.locator('.field[data-k="f3_sinopsis"] textarea, .field[data-k="f3_sinopsis"] input').first.fill('Program 3 hari untuk kepala cabang'); await pg.wait_for_timeout(1500)
        chip2 = await pg.inner_text('#reqchip')
        ok(4, f'semua field Wajib terisi: {chip2}', chip2.strip() == 'Wajib 24/24', chip2)
        await pg.click('.rail button[data-sec="versi"]'); await pg.wait_for_timeout(400)
        await pg.click('button:has-text("Tandai Final Candidate")'); await pg.wait_for_timeout(1200)
        ok(5, 'setelah lengkap → Final Candidate', await pg.evaluate(f"Rules.activeVersion(UI.tablet.snap('{sid}').versions).state") == 'FC')
        # 6–8. Persetujuan client
        await pg.click('button:has-text("Minta persetujuan client")'); await pg.wait_for_timeout(600)
        texts = [(await x.inner_text()).strip() for x in await pg.query_selector_all('.full .cbx span')]
        full = await pg.inner_text('.full')
        okbtn = pg.locator('.full button', has_text='OK')
        ok(7, 'tiga pernyataan persis CONSENT-v1.0 + baris retensi 2 tahun, OK belum aktif',
           texts == CONSENT_V10 and RETENSI in full and 'CONSENT-v1.0' in full and await okbtn.is_disabled(), texts)
        await pg.locator('.full .consent').scroll_into_view_if_needed(); await pg.screenshot(path='perbaikan5-1-layar-consent.png')
        cb = pg.locator('.full .cbx input'); states = []
        for i in range(3):
            await cb.nth(i).check(); await pg.wait_for_timeout(150); states.append(not await okbtn.is_disabled())
        ok(8, f'OK aktif hanya setelah ketiganya dicentang {states}', states == [False, False, True], states)
        # 9. OK → Signed
        await okbtn.click(); await pg.wait_for_timeout(2500)
        st = await pg.evaluate(f"Rules.activeVersion(UI.tablet.snap('{sid}').versions).state")
        ok(9, 'status Signed', st == 'SIGNED', st)
        await pg.screenshot(path='perbaikan5-2-status-signed.png')
        # 10. Owner melihat sesi dengan versi consent + waktu persetujuan
        await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(700)
        await login(pg, 'owner', owner_pin, os.environ.get('OWNER_NEW_PIN', '640218'))
        await pg.locator(f'tr:has-text("{sid}")').first.click(); await pg.wait_for_timeout(900)
        body = await pg.inner_text('body')
        ok(10, 'konsol Owner: versi consent + waktu persetujuan', 'CONSENT-v1.0 · Made Wirawan' in body and re.search(r'Signed\s+\S.*\d{2}\.\d{2}', body) is not None)
        ok('-', 'tidak ada error JavaScript', not errs, errs)
        print(f"\n{'LULUS' if all(res) else 'GAGAL'}: {sum(res)}/{len(res)} cek · {URL}")
        await b.close()

asyncio.run(main())
