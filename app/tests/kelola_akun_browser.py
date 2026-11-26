"""Kelola akun: tambah TA, impor CSV, wajib buat PIN pribadi, kunci 5x salah, reset PIN, Reviewer hanya melihat.

Cara pakai (Python 3 + Playwright: pip install playwright && playwright install chromium):
  cd app && python3 build.py
  python3 tests/kelola_akun_browser.py                          # versi simulasi (dist-vercel/index.html)
  python3 tests/kelola_akun_browser.py http://127.0.0.1:8790/   # ke Postgres asli lewat server uji (database baru di-reset)
Tangkapan layar disimpan di folder kerja saat ini.
"""
import asyncio, sys, re, sys
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'file://' + __import__('os').path.abspath(__import__('os').path.join(__import__('os').path.dirname(__file__), '..', 'dist-vercel', 'index.html'))
res = []
def ok(name, cond, info=''):
    res.append((name, bool(cond))); print(('LULUS ' if cond else 'GAGAL ') + name, info if not cond else '')
async def login(pg, uid, pin):
    await pg.fill('#login-id', uid); await pg.fill('#login-pin', pin); await pg.click('button:has-text("Masuk")'); await pg.wait_for_timeout(900)
async def logout(pg):
    await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(600)
async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(); pg = await b.new_page(viewport={'width':1280,'height':860}, accept_downloads=True)
    errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(URL); await pg.wait_for_timeout(800)
    REMOTE = await pg.evaluate("!!Server.remote")
    if REMOTE:
        await pg.fill('.modal input[type=password]', 'kunci-uji'); await pg.click('.modal button:has-text("Simpan")'); await pg.wait_for_timeout(1500)
    await login(pg, 'owner', '9999')
    await pg.get_by_role('button', name='Kelola akun', exact=True).click(); await pg.wait_for_timeout(700)
    await pg.screenshot(path='1-kelola.png')
    # tambah satu TA
    await pg.click('button:has-text("+ Tambah TA")'); await pg.wait_for_timeout(300)
    await pg.fill('#nu-id', 'TA-Putu'); await pg.fill('#nu-name', 'Putu Ardana')
    await pg.click('.modal button:has-text("Buat akun")'); await pg.wait_for_timeout(700)
    await pg.screenshot(path='2-pin-awal.png')
    pin = (await pg.inner_text('.modal tbody tr td:nth-child(3)')).strip()
    ok('Tambah TA: PIN awal 6 angka tampil', re.fullmatch(r'\d{6}', pin), pin)
    ok('ID disimpan huruf kecil', (await pg.inner_text('.modal tbody tr td:nth-child(2)')).strip() == 'ta-putu')
    await pg.click('.modal button:has-text("Sudah dicatat")'); await pg.wait_for_timeout(500)
    ok('Akun baru tampil dengan status belum buat PIN pribadi', await pg.locator('#acc-tbl tr:has-text("ta-putu") .chip.warn').count() == 1)
    # ID ganda ditolak
    await pg.click('button:has-text("+ Tambah TA")'); await pg.fill('#nu-id', 'ta-putu'); await pg.fill('#nu-name', 'Putu Lain')
    await pg.click('.modal button:has-text("Buat akun")'); await pg.wait_for_timeout(500)
    ok('ID ganda ditolak di form', 'sudah dipakai' in (await pg.inner_text('body')))
    await pg.click('.modal button:has-text("Batal")'); await pg.wait_for_timeout(300)
    # impor CSV dengan baris salah
    await pg.click('button:has-text("Impor CSV")'); await pg.wait_for_timeout(300)
    await pg.fill('.modal textarea', 'ID;Nama\nta-kadek;Kadek Wira\nta-kadek;Kadek Dobel\nnyoman sari;Nyoman\nta-putu;Putu lagi\nta-gede;"Gede Arta, S.Par"')
    await pg.wait_for_timeout(300)
    await pg.screenshot(path='3-impor-salah.png')
    bad = await pg.locator('.modal .chip.bad').count()
    ok('Pratinjau impor menandai 4 baris bermasalah (ID ganda 2, spasi, sudah dipakai)', bad == 4, bad)
    await pg.click('.modal button:has-text("Buat akun")'); await pg.wait_for_timeout(500)
    await pg.wait_for_timeout(300)
    ok('Impor dengan baris salah tidak membuat akun', await pg.evaluate("Server.users().filter(u=>u.id.startsWith('ta-kadek')||u.id==='ta-gede').length") == 0)
    await pg.fill('.modal textarea', 'ID,Nama\nta-kadek,Kadek Wira\nta-nyoman,Nyoman Sari\nta-gede,"Gede Arta, S.Par"'); await pg.wait_for_timeout(300)
    await pg.click('.modal button:has-text("Buat akun")'); await pg.wait_for_timeout(800)
    await pg.screenshot(path='4-impor-pin.png')
    pins = [ (await x.inner_text()).strip() for x in await pg.query_selector_all('.modal tbody tr td:nth-child(3)') ]
    names = [ (await x.inner_text()).strip() for x in await pg.query_selector_all('.modal tbody tr td:nth-child(1)') ]
    ok('Impor 3 akun: 3 PIN awal unik', len(pins)==3 and len(set(pins))==3 and all(re.fullmatch(r'\d{6}',x) for x in pins), pins)
    ok('Nama dengan koma (dalam tanda kutip) terbaca utuh', 'Gede Arta, S.Par' in names, names)
    async with pg.expect_download() as d: await pg.click('.modal button:has-text("Unduh daftar PIN")')
    dl = await d.value; path = await dl.path(); txt = open(path, encoding='utf-8-sig').read()
    ok('Daftar PIN bisa diunduh (CSV)', all(x in txt for x in pins) and txt.startswith('ID,Nama,PIN awal'))
    await pg.click('.modal button:has-text("Sudah dicatat")'); await pg.wait_for_timeout(400)
    kadek = pins[0]
    # cari
    await pg.fill('#admin input.in', 'nyoman'); await pg.wait_for_timeout(200)
    vis = await pg.locator('#acc-tbl tbody tr:visible').count()
    ok('Pencarian akun menyaring daftar', vis == 1, vis)
    await pg.fill('#admin input.in', '')
    audit = await pg.evaluate("JSON.stringify(SimServer.rawDb().audit)") if not REMOTE else __import__('subprocess').run(['psql','-d','pbc_staging','-At','-c',"SELECT string_agg(action||' '||coalesce(detail,''),' | ') FROM ta.audit_log"],capture_output=True,text=True).stdout
    ok('Audit log mencatat AKUN_DIBUAT tanpa PIN', 'AKUN_DIBUAT' in audit and not any(x in audit for x in pins + [pin]))
    await logout(pg)
    # login pertama TA → wajib ganti PIN
    await login(pg, 'ta-putu', pin)
    await pg.screenshot(path='5-buat-pin.png')
    ok('Login pertama: layar Buat PIN pribadi', 'Buat PIN pribadi' in await pg.inner_text('body'))
    ok('Belum ada daftar sesi sebelum PIN diganti', await pg.locator('button:has-text("+ Sesi baru")').count() == 0)
    await pg.fill('#pin-new', '123456'); await pg.fill('#pin-rep', '123456'); await pg.click('button:has-text("Simpan PIN baru")'); await pg.wait_for_timeout(300)
    ok('PIN berurutan ditolak', 'berurutan' in await pg.inner_text('body'))
    await pg.fill('#pin-new', '583920'); await pg.fill('#pin-rep', '583921'); await pg.click('button:has-text("Simpan PIN baru")'); await pg.wait_for_timeout(300)
    ok('Ulangi PIN tidak sama ditolak', 'tidak sama' in await pg.inner_text('body'))
    await pg.fill('#pin-rep', '583920'); await pg.click('button:has-text("Simpan PIN baru")'); await pg.wait_for_timeout(900)
    ok('PIN pribadi tersimpan → masuk daftar sesi', await pg.locator('button:has-text("+ Sesi baru")').count() == 1)
    await logout(pg)
    await login(pg, 'ta-putu', pin)
    ok('PIN awal tidak berlaku lagi', 'User atau PIN salah' in await pg.inner_text('body'))
    await login(pg, 'ta-putu', '583920')
    ok('PIN pribadi berlaku', await pg.locator('button:has-text("+ Sesi baru")').count() == 1)
    # ganti PIN sendiri (sukarela)
    await pg.click('.topbar button:has-text("Ganti PIN")'); await pg.wait_for_timeout(300)
    await pg.fill('#pin-old', '583920'); await pg.fill('#pin-new', '640218'); await pg.fill('#pin-rep', '640218'); await pg.click('button:has-text("Simpan PIN baru")'); await pg.wait_for_timeout(800)
    if REMOTE:
        await logout(pg); await login(pg, 'ta-putu', '640218')
        ok('Ganti PIN sukarela berhasil', await pg.locator('button:has-text("+ Sesi baru")').count() == 1)
    else:
        ok('Ganti PIN sukarela berhasil', await pg.evaluate("SimServer.rawDb().users['ta-putu'].pin") == '640218')
    await logout(pg)
    # kunci 5x salah
    for i in range(5): await login(pg, 'ta-kadek', '000001')
    await pg.screenshot(path='6-terkunci.png')
    ok('PIN salah 5× → terkunci', 'terkunci' in (await pg.inner_text('body')).lower())
    await login(pg, 'ta-kadek', kadek)
    ok('Saat terkunci, PIN benar pun ditolak', 'terkunci' in (await pg.inner_text('body')).lower())
    # owner buka kunci / reset
    await login(pg, 'owner', '9999')
    await pg.get_by_role('button', name='Kelola akun', exact=True).click(); await pg.wait_for_timeout(700)
    await pg.screenshot(path='7-terkunci-di-konsol.png')
    ok('Konsol menandai akun terkunci', await pg.locator('#acc-tbl tr:has-text("ta-kadek") .chip.bad').count() >= 1)
    await pg.click('#acc-tbl tr:has-text("ta-kadek") button:has-text("reset PIN")'); await pg.wait_for_timeout(300)
    await pg.click('.modal button:has-text("Reset PIN")'); await pg.wait_for_timeout(700)
    newpin = (await pg.inner_text('.modal tbody tr td:nth-child(3)')).strip()
    ok('Reset PIN: PIN awal baru tampil', re.fullmatch(r'\d{6}', newpin) and newpin != kadek, newpin)
    await pg.click('.modal button:has-text("Sudah dicatat")'); await pg.wait_for_timeout(300)
    await logout(pg)
    await login(pg, 'ta-kadek', newpin)
    ok('Setelah reset: login PIN baru → wajib buat PIN pribadi', 'Buat PIN pribadi' in await pg.inner_text('body'))
    await logout(pg)
    # reviewer lihat saja
    await login(pg, 'reviewer', '7777')
    await pg.get_by_role('button', name='Kelola akun', exact=True).click(); await pg.wait_for_timeout(700)
    ok('Reviewer: tanpa tombol Tambah/Impor/Reset', await pg.locator('button:has-text("+ Tambah TA"), button:has-text("Impor CSV"), button:has-text("Reset PIN")').count() == 0)
    await logout(pg)
    # TA lama tidak terdampak
    await login(pg, 'ta1', '1111')
    ok('Akun staging lama (ta1) tetap login normal', await pg.locator('button:has-text("+ Sesi baru")').count() == 1)
    ok('Tidak ada error JavaScript', not errs, errs)
    await b.close()
    print(f"\n{sum(r for _,r in res)}/{len(res)} lulus")
asyncio.run(main())
