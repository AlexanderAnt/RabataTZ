"""«Допреальность»: src-<имя>-q.* (картинка с закрытым куском) и src-<имя>-a.* (ответ, с подписью).
Вопрос обрезается от цветной рамки -> <имя>-q.jpg; ответ сохраняется целиком -> <имя>-a.jpg.
Запуск: python3 tools/addreal/crop.py"""
import glob, os
from PIL import Image

D = os.path.dirname(os.path.abspath(__file__))

def trim(im):
    w, h = im.size
    px = im.load()
    bg = px[1, h // 2]
    far = lambda p: sum(abs(a - b) for a, b in zip(p, bg)) > 90
    rows = [y for y in range(h) if sum(far(px[x, y]) for x in range(0, w, 2)) > w / 2 * 0.6]
    cols = [x for x in range(w) if sum(far(px[x, y]) for y in range(rows[0], rows[-1] + 1, 2)) > (rows[-1] - rows[0]) / 2 * 0.6]
    return im.crop((cols[0] + 2, rows[0] + 2, cols[-1] - 1, rows[-1] - 1))

for src in sorted(glob.glob(os.path.join(D, 'src-*'))):
    base = os.path.splitext(os.path.basename(src))[0][4:]
    im = Image.open(src).convert('RGB')
    if base.endswith('-q'): im = trim(im)
    im.save(os.path.join(D, base + '.jpg'), quality=92)
    print(base, im.size)
