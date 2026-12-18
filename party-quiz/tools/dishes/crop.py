"""«Назовите блюдо»: из скриншота (фото в цветной рамке + заголовок) вырезает только фото -> <имя>.jpg.
Запуск: python3 tools/dishes/crop.py  (обрабатывает все src-*.* в этой папке)"""
import glob, os
from PIL import Image

D = os.path.dirname(os.path.abspath(__file__))

for src in sorted(glob.glob(os.path.join(D, 'src-*'))):
    name = os.path.splitext(os.path.basename(src))[0][4:]
    im = Image.open(src).convert('RGB')
    w, h = im.size
    px = im.load()
    bg = px[1, h // 2]
    far = lambda p: sum(abs(a - b) for a, b in zip(p, bg)) > 90
    rows = [y for y in range(h) if sum(far(px[x, y]) for x in range(0, w, 2)) > w / 2 * 0.6]
    cols = [x for x in range(w) if sum(far(px[x, y]) for y in range(rows[0], rows[-1] + 1, 2)) > (rows[-1] - rows[0]) / 2 * 0.6]
    x0, y0, x1, y1 = cols[0], rows[0], cols[-1], rows[-1]
    # срезаем края, где ещё видна рамка/пунктир (много «фоновых» пикселей)
    near = lambda p: sum(abs(a - b) for a, b in zip(p, bg)) < 140
    edge = lambda pts: sum(near(px[x, y]) for x, y in pts) > len(pts) * 0.15
    for _ in range(12):
        if edge([(x1, y) for y in range(y0, y1)]): x1 -= 1
        if edge([(x0, y) for y in range(y0, y1)]): x0 += 1
        if edge([(x, y1) for x in range(x0, x1)]): y1 -= 1
        if edge([(x, y0) for x in range(x0, x1)]): y0 += 1
    box = (x0 + 2, y0 + 2, x1 - 1, y1 - 5)
    im.crop(box).save(os.path.join(D, name + '.jpg'), quality=92)
    print(name, box, im.size)
