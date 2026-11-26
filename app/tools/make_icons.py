"""Membuat ikon PWA TA App (placeholder netral — ganti dengan logo resmi BaliConnect bila ada).
python3 tools/make_icons.py <folder_output>"""
import sys, os
from PIL import Image, ImageDraw, ImageFont

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
BRAND, LIGHT = (15, 110, 102), (227, 241, 239)
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

def icon(size, maskable):
    img = Image.new('RGB', (size, size), BRAND)
    d = ImageDraw.Draw(img)
    # maskable: isi harus di dalam "safe zone" 80% tengah
    scale = 0.62 if maskable else 0.8
    box = size * scale
    x0 = (size - box) / 2
    if not maskable:  # sudut membulat untuk ikon biasa
        img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size * 0.22, fill=BRAND)
    # garis "tanda tangan" sederhana
    w = max(2, int(size * 0.035))
    y = x0 + box * 0.80
    d.line([(x0 + box * 0.12, y), (x0 + box * 0.88, y)], fill=LIGHT, width=w)
    f = ImageFont.truetype(FONT, int(box * 0.46))
    t = 'TA'
    l, tt, r, b = d.textbbox((0, 0), t, font=f)
    d.text(((size - (r - l)) / 2 - l, x0 + box * 0.12 - tt), t, font=f, fill=(255, 255, 255))
    return img

for s in (192, 512):
    icon(s, False).save(os.path.join(out, f'icon-{s}.png'))
    icon(s, True).save(os.path.join(out, f'icon-maskable-{s}.png'))
icon(180, True).save(os.path.join(out, 'apple-touch-icon.png'))
print('ikon dibuat di', out)
