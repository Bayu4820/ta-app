"""Draft yang belum tersinkron tetap aman setelah PIN TA direset Owner/Eksekutor.

Cara pakai (Python 3 + Playwright: pip install playwright && playwright install chromium):
  cd app && python3 build.py
  python3 tests/reset_pin_draft_aman_browser.py                          # versi simulasi (dist-vercel/index.html)
Tangkapan layar disimpan di folder kerja saat ini.
"""
import asyncio, sys
from playwright.async_api import async_playwright
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1280,'height':860}); errs=[]
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto('file://' + __import__('os').path.abspath(__import__('os').path.join(__import__('os').path.dirname(__file__), '..', 'dist-vercel', 'index.html'))); await pg.wait_for_timeout(700)
    await pg.fill('#login-id','ta1'); await pg.fill('#login-pin','1111'); await pg.click('button:has-text("Masuk")'); await pg.wait_for_timeout(900)
    n = await pg.evaluate("""async () => { const t = UI.tablet; Sim.wifi[t.id] = false; const sid = t.newSession(); await t.persist(); window._sid = sid; return t.part().outbox.length; }""")
    print('outbox saat WiFi mati:', n)
    pin = await pg.evaluate("""async () => { const o = await SimServer.login('owner','9999','Laptop-O'); const r = await SimServer.resetPin(o.token, 'ta1'); return r.pin; }""")
    await pg.evaluate("async () => { Sim.wifi[UI.tablet.id] = true; UI.tablet.kick(0); }"); await pg.wait_for_timeout(2500)
    body = await pg.inner_text('body')
    print('tablet terkunci setelah reset:', 'PIN direset' in body)
    print('outbox masih ada:', await pg.evaluate("UI.tablet.st.part['ta1'].outbox.length"))
    await pg.fill('#login-id','ta1'); await pg.fill('#login-pin',pin); await pg.click('button:has-text("Masuk")'); await pg.wait_for_timeout(1200)
    print('layar buat PIN:', 'Buat PIN pribadi' in await pg.inner_text('body'), '· outbox:', await pg.evaluate("UI.tablet.part().outbox.length"))
    await pg.fill('#pin-new','583920'); await pg.fill('#pin-rep','583920'); await pg.click('button:has-text("Simpan PIN baru")'); await pg.wait_for_timeout(3000)
    print('setelah PIN baru → outbox:', await pg.evaluate("UI.tablet.part().outbox.length"), '· sesi ada di server:', await pg.evaluate("!!SimServer.rawDb().sessions[window._sid]"))
    await pg.screenshot(path='8-setelah-reset.png')
    print('errors', errs); await b.close()
asyncio.run(main())
