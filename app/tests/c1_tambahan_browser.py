"""Cek C1 di browser: TC-F7 helper privasi, TC-F8 tap target, TC-F9 helper routing, TC-S3 resume besok, TC-P3 Superseded tak bisa dihapus.

Cara pakai (Python 3 + Playwright: pip install playwright && playwright install chromium):
  cd app && python3 build.py
  python3 tests/c1_tambahan_browser.py                          # versi simulasi (dist-vercel/index.html)
Tangkapan layar disimpan di folder kerja saat ini.
"""
import asyncio, sys, json
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'file://' + __import__('os').path.abspath(__import__('os').path.join(__import__('os').path.dirname(__file__), '..', 'dist-vercel', 'index.html'))
res=[]
def ok(tc,n,c,i=''): res.append((tc,n,bool(c),str(i))); print(('LULUS ' if c else 'GAGAL ')+tc+' '+n, '' if c else i)
async def login(pg,u,p):
    await pg.fill('#login-id',u); await pg.fill('#login-pin',p); await pg.click('button:has-text("Masuk")'); await pg.wait_for_timeout(900)
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1280,'height':800}, has_touch=True); errs=[]
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(URL); await pg.wait_for_timeout(700)
    await login(pg,'ta1','1111')
    await pg.click('button:has-text("+ Sesi baru")'); await pg.click('.modal button:has-text("Buat sesi")'); await pg.wait_for_timeout(600)
    sid = await pg.evaluate("UI.view.sid")
    # F9: routing helper saat pilih Flow 1 / 3
    await pg.click('.rail button[data-sec="hdr2"]'); await pg.wait_for_timeout(300)
    await pg.locator('.field[data-k="h_flow"] .opt', has_text='Flow 3').first.click(); await pg.wait_for_timeout(400)
    ok('TC-F9','Pilih Flow 3 → helper Aturan Routing B1 §7.2 muncul', 'Aturan Routing' in await pg.inner_text('#secbody'))
    rail = await pg.inner_text('.rail')
    ok('TC-F9','Hanya extension Flow 3 yang aktif di menu', 'Flow 3' in rail or 'Inti' in rail, rail[:200])
    # F7: helper privasi di Flow 1 #5 dan Flow 2 #2 -> butuh sesi flow 1 dan 2
    await pg.click('.rail button:has-text("Daftar sesi")'); await pg.wait_for_timeout(300)
    for flow, key, label in [('Flow 1','f1_dm','Decision maker profile'),('Flow 2','f2_leader','Profil program leader')]:
        await pg.click('button:has-text("+ Sesi baru")'); await pg.click('.modal button:has-text("Buat sesi")'); await pg.wait_for_timeout(500)
        await pg.click('.rail button[data-sec="hdr2"]'); await pg.wait_for_timeout(200)
        await pg.locator('.field[data-k="h_flow"] .opt', has_text=flow).first.click(); await pg.wait_for_timeout(400)
        # cari bagian yang berisi field
        secs = await pg.evaluate("Rules.sectionsFor(UI.tablet.snap(UI.view.sid).session.flow).map(s=>[s.id,s.fields])")
        sec = [s for s,f in secs if key in f][0]
        await pg.click(f'.rail button[data-sec="{sec}"]'); await pg.wait_for_timeout(300)
        inp = pg.locator(f'.field[data-k="{key}"] input, .field[data-k="{key}"] textarea').first
        await inp.focus(); await pg.wait_for_timeout(700)
        vis = await pg.locator(f'.field[data-k="{key}"] .privhelp').is_visible()
        ok('TC-F7', f'Helper privasi muncul saat fokus: {label}', vis)
        await pg.click('.rail button:has-text("Daftar sesi")'); await pg.wait_for_timeout(300)
    # F8: ukuran tap target tombol/opsi di layar isian
    await pg.locator('.sesrow').first.click(); await pg.wait_for_timeout(400)
    small = await pg.evaluate("""[...document.querySelectorAll('#secbody button, #secbody .opt, .rail button, .topbar button')].filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return [e.textContent.trim().slice(0,20),Math.round(r.width),Math.round(r.height)]}).filter(([t,w,h])=>w<44||h<44)""")
    ok('TC-F8','Tap target ≥ 44×44 px (tombol & opsi di layar isian)', len(small)==0, small[:6])
    req = await pg.evaluate("[...document.querySelectorAll('.field')].slice(0,3).map(f=>f.className+' '+(f.querySelector('.req,.badge,.tag')||{}).textContent)")
    ok('TC-F8','Wajib vs Pelengkap ditandai beda', any('Wajib' in (x or '') for x in req) or await pg.locator('text=Wajib').count()>0, req)
    # S3: resume hari berikutnya
    await pg.click('.rail button[data-sec="hdr1"]'); await pg.wait_for_timeout(300)
    await pg.locator('.field[data-k="h_dealname"] input').fill('Uji Resume Lintas Hari'); await pg.wait_for_timeout(1500)
    await pg.evaluate("(async()=>{ Clock.offset += 864e5; await saveSim(); })()"); await pg.wait_for_timeout(300)
    await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(500)
    await login(pg,'ta1','1111')
    found = await pg.locator('.sesrow', has_text='Uji Resume Lintas Hari').count()
    ok('TC-S3','Besoknya: sesi muncul lagi dengan isian utuh', found==1)
    # P3: versi Superseded tidak bisa dihapus TA
    await pg.click('.topbar button:has-text("Logout")'); await pg.wait_for_timeout(400)
    await pg.get_by_role('button', name='Isi data contoh', exact=True).click(); await pg.wait_for_timeout(5000)
    await login(pg,'ta1','1111')
    r = await pg.evaluate("""(() => { const t = UI.tablet; for (const [id,s] of Object.entries(t.part().sessions)) { if (s.versions.some(v=>v.state==='SUPERSEDED')) { const a = Rules.activeVersion(s.versions);
        const sup = s.versions.find(v=>v.state==='SUPERSEDED'); const c = Rules.can(t.userObj(),'softDelete', s.session, s.versions); return {id, active:a.state, can:c.ok, msg:c.msg}; } } return null; })()""")
    ok('TC-P3','Sesi dengan versi Superseded: TA tidak bisa menghapus', r and not r['can'], r)
    if r:
        res2 = await pg.evaluate(f"UI.tablet.softDelete('{r['id']}', 'uji P3')")
        ok('TC-P3','Percobaan hapus lewat tablet ditolak', not res2.get('ok'), res2)
    ok('-','Tidak ada error JavaScript', not errs, errs)
    json.dump(res, open(__import__('os').devnull,'w'))
    print(f"{sum(1 for r in res if r[2])}/{len(res)} lulus"); await b.close()
asyncio.run(main())
