"""«Лапы убрал»: src-<имя>.* -> <имя>.jpg (срезается только фиолетовая рамка). Запуск: python3 tools/paws/crop.py"""
import glob, os, sys
from PIL import Image
D = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(D, '..', 'addreal'))
from crop import trim

for src in sorted(glob.glob(os.path.join(D, 'src-*'))):
    name = os.path.splitext(os.path.basename(src))[0][4:]
    im = trim(Image.open(src).convert('RGB'))
    im.thumbnail((1200, 1200))  # большие фото ужимаем
    im.save(os.path.join(D, name + '.jpg'), quality=92)
    print(name, im.size)
