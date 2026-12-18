"""«Допреальность»: src-<имя>-q.* (картинка с закрытым куском) и src-<имя>-a.* (ответ, с подписью).
Вопрос обрезается от цветной рамки -> <имя>-q.jpg; ответ сохраняется целиком -> <имя>-a.jpg.
Запуск: python3 tools/addreal/crop.py"""
import glob, os
from PIL import Image

D = os.path.dirname(os.path.abspath(__file__))

def purple(p):
    r, g, b = p
    return b > 140 and g < 120 and 50 < r < 170 and b - g > 60

def trim(im):
    """срезаем только фиолетовую рамку: идём от каждого края внутрь, пока линия в основном фиолетовая"""
    w, h = im.size
    px = im.load()
    line = lambda pts: sum(purple(px[x, y]) for x, y in pts) > len(pts) * 0.3
    x0, y0, x1, y1 = 0, 0, w - 1, h - 1
    while x0 < w // 3 and line([(x0, y) for y in range(y0, y1, 3)]): x0 += 1
    while x1 > w * 2 // 3 and line([(x1, y) for y in range(y0, y1, 3)]): x1 -= 1
    while y0 < h // 3 and line([(x, y0) for x in range(x0, x1, 3)]): y0 += 1
    while y1 > h * 2 // 3 and line([(x, y1) for x in range(x0, x1, 3)]): y1 -= 1
    m = 2  # пара пикселей на размытый край рамки
    return im.crop((x0 + m if x0 else 0, y0 + m if y0 else 0, x1 - m + 1 if x1 < w - 1 else w, y1 - m + 1 if y1 < h - 1 else h))

if __name__ == '__main__':
    for src in sorted(glob.glob(os.path.join(D, 'src-*'))):
        base = os.path.splitext(os.path.basename(src))[0][4:]
        im = Image.open(src).convert('RGB')
        if base.endswith('-q'): im = trim(im)
        im.save(os.path.join(D, base + '.jpg'), quality=92)
        print(base, im.size)
