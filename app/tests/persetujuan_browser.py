"""Persetujuan klik client (TC-G1/G7/G8 versi baru) + layar login tanpa akun demo + akun reviewer.

Cara pakai (Python 3 + Playwright: pip install playwright && playwright install chromium):
  cd app && python3 build.py
  python3 tests/persetujuan_browser.py                          # versi simulasi (dist-vercel/index.html)
  python3 tests/persetujuan_browser.py http://127.0.0.1:8790/   # ke Postgres asli lewat server uji (database baru di-reset)
Tangkapan layar disimpan di folder kerja saat ini.
"""
import asyncio, sys, sys
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'file://' + __import__('os').path.abspath(__import__('os').path.join(__import__('os').path.dirname(__file__), '..', 'dist-vercel', 'index.html'))
res=[]
def ok(n,c,i=''): res.append(bool(c)); print(('LULUS ' if c else 'GAGAL ')+n, '' if c else i)
async def login(pg,u,p):
    await pg.fill('#login-id',u); await pg.fill('#login-pin',p); await pg.click('button:has-text("Masuk")'); await pg.wait_for_timeout(1000)
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1280,'height':900}); errs=[]
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(URL); await pg.wait_for_timeout(800)
    REMOTE = await pg.evaluate("!!Server.remote")
    if REMOTE:
        await pg.fill('.modal input[type=password]', 'kunci-uji'); await pg.click('.modal button:has-text("Simpan")'); await pg.wait_for_timeout(1500)
    body = await pg.inner_text('body')
    ok('Layar login tanpa akun demo/PIN', 'Akun demo' not in body and 'PIN 1111' not in body and 'Made Wirawan' not in body)
    await pg.screenshot(path='0-login.png')
    await login(pg,'ta1','1111')
    # buat satu sesi Final Candidate lewat tablet (data fiktif Flow 3)
    fc = await pg.evaluate('''async () => { const t = UI.tablet; const sid = t.newSession(); const vid = Rules.activeVersion(t.snap(sid).versions).id;
      await t.setField(sid, vid, 'h_flow', '3'); await t.setField(sid, vid, 'u1', '60%');
      await t.setFields(sid, vid, {"h_dealname":"Rina Bank Nusa Leadership","h_ta_coo":"Indonesia","h_cust_coo":"Indonesia","h_city":"Jakarta","h_payee":"B2B","h_flow":"3","h_lang":"Bahasa Indonesia",
        "f3_orgtype":"Corporate","f3_industry":"Perbankan & Keuangan","f3_buyer":"HR Director","f3_pillar":"Leadership Development",
        "f3_challenge":"C-07","f3_challenge_elab":"Kepala cabang baru","f3_outcome":"Berani mendelegasikan","f3_peserta":"30 kepala cabang",
        "f3_durasi":"3 hari 2 malam","f3_budget":"Rp 5–10 juta / pax","f3_funref":30,"u1":"60%","f3_sinopsis":"Program kepala cabang"});
      const r = await t.promote(sid); return r.ok ? sid : JSON.stringify(r); }''')
    await pg.wait_for_timeout(2500)
    ok('Ada sesi Final Candidate untuk diuji', fc and fc.startswith('DS-'), fc)
    print('state', await pg.evaluate(f"JSON.stringify(Rules.activeVersion(UI.tablet.snap('{fc}').versions).state)"), await pg.evaluate("JSON.stringify(UI.view)"))
    await pg.evaluate(f"UI.view = {{ name: 'session', sid: '{fc}', sec: 'versi' }}; render();"); await pg.wait_for_timeout(600)
    await pg.screenshot(path='1-versi-fc.png')
    await pg.click('button:has-text("Minta persetujuan client")'); await pg.wait_for_timeout(500)
    okbtn = pg.locator('.full button:has-text("OK")')
    ok('Layar persetujuan: 3 pernyataan + versi CONSENT-v1.0', await pg.locator('.full .cbx').count() == 3 and 'CONSENT-v1.0' in await pg.inner_text('.full'))
    ok('Catatan penyimpanan 2 tahun tampil', 'Data disimpan 2 tahun' in await pg.inner_text('.full'))
    ok('OK nonaktif sebelum dicentang', await okbtn.is_disabled())
    cbs = pg.locator('.full .cbx input')
    await cbs.nth(0).check(); await cbs.nth(1).check()
    ok('OK masih nonaktif dengan 2 dari 3 centang', await okbtn.is_disabled())
    await cbs.nth(2).check()
    await pg.screenshot(path='2-persetujuan.png', full_page=False)
    await pg.locator('.full .consent').scroll_into_view_if_needed(); await pg.screenshot(path='2b-persetujuan-centang.png')
    ok('OK aktif setelah semua dicentang', not await okbtn.is_disabled())
    await okbtn.click(); await pg.wait_for_timeout(2500)
    st = await pg.evaluate(f"Rules.activeVersion(UI.tablet.snap('{fc}').versions).state")
    ok('Setelah OK → Signed', st == 'SIGNED', st)
    await pg.screenshot(path='3-signed.png')
    outbox = await pg.evaluate("UI.tablet.part().outbox.length")
    ok('Terkirim ke server (antrean kosong)', outbox == 0, outbox)
    if not REMOTE:
        rec = await pg.evaluate(f"(() => {{ const d = SimServer.rawDb(); const v = Object.values(d.versions).find(v => v.sessionId === '{fc}' && v.state === 'SIGNED'); return d.consents[v.id]; }})()")
        ok('Tersimpan: waktu, versi teks, ID sesi, TA', rec and rec['version']=='CONSENT-v1.0' and rec['sessionId']==fc and rec['ta']=='ta1' and rec['acceptedAt'], rec)
    await pg.click('button:has-text("Cetak / Kirim")'); await pg.wait_for_timeout(500)
    doc = await pg.inner_text('.doc')
    ok('Cetak: blok Persetujuan client + 3 pernyataan', 'Persetujuan client' in doc and doc.count('☑') == 3 and 'CONSENT-v1.0' in doc)
    ok('Cetak: tidak ada sisa "tanda tangan"', 'tanda tangan' not in doc.lower() and 'ttd' not in doc.lower())
    await pg.screenshot(path='4-cetak.png')
    await pg.click('.full button:has-text("Tutup")'); await pg.wait_for_timeout(300)
    await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(600)
    await login(pg,'owner','9999'); await pg.wait_for_timeout(800)
    await pg.locator(f'tr:has-text("{fc}")').first.click(); await pg.wait_for_timeout(800)
    await pg.screenshot(path='5-konsol.png')
    ok('Konsol: kolom Persetujuan menampilkan versi teks + TA', 'CONSENT-v1.0 · Made' in await pg.inner_text('body'))
    await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(600)
    await login(pg,'reviewer','7777')
    ok('Akun Owner (Reviewer) bisa login', 'Owner (Reviewer)' in await pg.inner_text('body'))
    await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(600)
    await login(pg,'arruum','7777')
    ok('Akun arruum sudah tidak ada', 'User atau PIN salah' in await pg.inner_text('body'))
    ok('Tidak ada error JavaScript', not errs, errs)
    print(f"\n{sum(res)}/{len(res)} lulus"); await b.close()
asyncio.run(main())
