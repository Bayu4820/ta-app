"""Gabungkan sumber prototipe TA App menjadi satu file HTML mandiri."""
import json, pathlib
root = pathlib.Path(__file__).parent
src = root / 'src'
libs = json.loads((root / 'libs.json').read_text())
# sim_data.js (akun & PIN uji) hanya untuk build simulasi; build tablet memakai sim_data_prod.js (Dokumen 1, perbaikan 1).
def bundle(sim_data):
    order = ['config.js', sim_data, 'util.js', 'rules.js', 'server.js', 'remote.js', 'tablet.js', 'ui.js', 'admin.js', 'main.js']
    out = "'use strict';\nconst LIBS = " + json.dumps(libs, ensure_ascii=False) + ";\n"
    for f in order:
        out += f"\n/* ===== {f} ===== */\n" + (src / f).read_text().replace("'use strict';\n", '', 1)
    return out
import sys
PWA_HEAD = """<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0f6e66">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="TA App">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
"""
def page(deploy, title):
    js = bundle('sim_data_prod.js' if deploy and deploy.get('production') else 'sim_data.js')
    pre = "const TA_DEPLOY = " + json.dumps(deploy) + ";\n" if deploy else ""
    head = PWA_HEAD if deploy else ""
    return f"""<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>{title}</title>
{head}
<style>
{(src / 'style.css').read_text()}
</style>
</head>
<body>
<div id="app"></div>
<script>
{pre}{js}
</script>
</body>
</html>
"""
outdir = root / 'dist'
outdir.mkdir(exist_ok=True)
(outdir / 'index.html').write_text(page(None, 'TA App — Prototipe Discovery BaliConnect'))
# ---- build produksi + PWA ----
# offlineShell: False = app tidak bisa dibuka tanpa internet (sesuai A2 §2.2 saat ini).
#               True  = halaman app disimpan di tablet sehingga tetap bisa dibuka offline. Keputusan Owner.
OFFLINE_SHELL = '--offline-shell' in sys.argv
DEPLOY = {'production': True, 'endpoint': '/webhook/ta-app', 'offlineShell': OFFLINE_SHELL}
(outdir / 'ta-app.html').write_text(page(DEPLOY, 'TA App — BaliConnect'))
version = json.loads('"' + __import__('re').search(r"APP_VERSION = '([^']+)'", (src / 'config.js').read_text()).group(1) + '"')
(outdir / 'sw.js').write_text((src / 'sw.js').read_text()
    .replace('__CACHE__', 'ta-app-' + __import__('re').sub(r'[^0-9a-z.]+', '-', version.lower()))
    .replace('__OFFLINE__', 'true' if OFFLINE_SHELL else 'false'))
manifest = {
    'name': 'TA App — BaliConnect', 'short_name': 'TA App',
    'description': 'Alat discovery Travel Advisor BaliConnect',
    'id': '/', 'start_url': '/', 'scope': '/', 'display': 'standalone', 'orientation': 'any',
    'background_color': '#f3f1ec', 'theme_color': '#0f6e66', 'lang': 'id',
    'icons': [
        {'src': '/icons/icon-192.png', 'sizes': '192x192', 'type': 'image/png', 'purpose': 'any'},
        {'src': '/icons/icon-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'any'},
        {'src': '/icons/icon-maskable-192.png', 'sizes': '192x192', 'type': 'image/png', 'purpose': 'maskable'},
        {'src': '/icons/icon-maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'},
    ],
}
(outdir / 'manifest.webmanifest').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
import subprocess
subprocess.run([sys.executable, str(root / 'tools' / 'make_icons.py'), str(outdir / 'icons')], check=True)
print('PWA: offlineShell =', OFFLINE_SHELL)
_tablet = (outdir / 'ta-app.html').read_text()
_bocor = [p for p in ('1111', '2222', '5555', '7777', '9999') if p in _tablet] + (['USERS_SEED berisi akun'] if "pin: '" in _tablet else [])
if _bocor:
    sys.exit('GAGAL: build tablet memuat PIN uji: ' + ', '.join(_bocor))
print('Cek PIN uji di build tablet: bersih')
for f in ('index.html', 'ta-app.html'):
    print(outdir / f, (outdir / f).stat().st_size // 1024, 'KB')
# ---- paket review untuk Vercel Drop (simulasi saja, tanpa backend) ----
rv = root / 'dist-vercel'
rv.mkdir(exist_ok=True)
(rv / 'index.html').write_text(page({'production': False, 'review': True}, 'TA App — Review (simulasi)').replace('<title>', '<meta name="robots" content="noindex, nofollow">\n<title>', 1))
(rv / 'vercel.json').write_text(json.dumps({
    'cleanUrls': True,
    'headers': [{'source': '/(.*)', 'headers': [
        {'key': 'X-Robots-Tag', 'value': 'noindex, nofollow'},   # jangan muncul di mesin pencari
        {'key': 'Cache-Control', 'value': 'no-cache'},            # reviewer selalu dapat versi terbaru
        {'key': 'X-Content-Type-Options', 'value': 'nosniff'},
        {'key': 'Referrer-Policy', 'value': 'no-referrer'}]}]}, indent=2))
print(rv / 'index.html', 'siap untuk Vercel Drop')
