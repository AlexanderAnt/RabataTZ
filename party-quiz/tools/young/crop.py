"""«В молодости»: из скриншота (два фото на цветном фоне + подпись) делает
<имя>-q.jpg — только левое (молодое) фото и <имя>-a.jpg — полный кадр.
Если молодое фото справа, файл называется src-<имя>@right.*; @b370 — обрезать вопрос снизу по y=370 (убрать мусор)
Запуск: python3 tools/young/crop.py  (обрабатывает все src-*.* в этой папке)"""
import glob, os
from PIL import Image

D = os.path.dirname(os.path.abspath(__file__))

def far(p, bg):
    return sum(abs(a - b) for a, b in zip(p, bg)) > 90

for src in sorted(glob.glob(os.path.join(D, 'src-*'))):
    name = os.path.splitext(os.path.basename(src))[0][4:]
    opts = name.split('@')[1:]
    name = name.split('@')[0]
    right = 'right' in opts
    bottom = next((int(o[1:]) for o in opts if o.startswith('b')), None)
    im = Image.open(src).convert('RGB')
    w, h = im.size
    px = im.load()
    bg = px[w // 2, 2] if not far(px[w // 2, 2], px[1, 1]) else px[1, 1]
    half = w // 2
    xs = range(half, w) if right else range(half)
    # строки/столбцы нужной половины, где «не фон» занимает больше половины — это фото, а не текст
    rows = [y for y in range(h) if sum(far(px[x, y], bg) for x in xs) > half * 0.35]
    y0, y1 = rows[0], rows[0]
    for y in rows:  # первый сплошной блок строк
        if y - y1 > 3: break
        y1 = y
    cols = [x for x in xs if sum(far(px[x, y], bg) for y in range(y0, y1 + 1)) > (y1 - y0) * 0.5]
    x0, x1 = cols[0], cols[-1] + 1
    # фото часто стоят вплотную: ищем шов — самый резкий перепад между соседними столбцами в середине кадра
    def jump(x):
        return sum(sum(abs(a - b) for a, b in zip(px[x - 1, y], px[x, y])) for y in range(y0, y1 + 1, 2))
    lo, hi = (int(w * 0.4), int(w * 0.67)) if right else (int(w * 0.33), int(w * 0.6))
    seam = max(range(lo, hi), key=jump)
    if jump(seam) > (y1 - y0) * 20:
        if right: x0 = max(x0, seam)
        else: x1 = min(x1, seam)
    box = (x0, y0, x1, min(y1 + 1, bottom or h))
    im.crop(box).save(os.path.join(D, name + '-q.jpg'), quality=92)
    im.save(os.path.join(D, name + '-a.jpg'), quality=92)
    print(name, box, im.size)
