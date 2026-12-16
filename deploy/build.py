# 공개 배포용 묶음: static/spacepilot을 복사하면서 개발용 파일·안 쓰는 미디어를 빼고, 큰 사진·영상을 줄인다
import shutil, os, sys
from pathlib import Path
from PIL import Image
SRC = Path('/Users/test/rodo-merged/static/spacepilot')
D = Path(sys.argv[1]); ENC = Path(sys.argv[2])
keepv = D / '.vercel'  # Vercel 프로젝트 연결 정보는 다시 만들어도 남긴다
saved = {f.name: f.read_bytes() for f in keepv.glob('*')} if keepv.exists() else {}
if D.exists(): shutil.rmtree(D)
if saved: keepv.mkdir(parents=True); [(keepv / n).write_bytes(b) for n, b in saved.items()]
skip = lambda p: (p.name.startswith('_') and p.suffix == '.html') or p.name.startswith('p08_world') or p.name == '.DS_Store'
for p in SRC.rglob('*'):
    if p.is_dir() or skip(p): continue
    q = D / p.relative_to(SRC); q.parent.mkdir(parents=True, exist_ok=True)
    rel = str(p.relative_to(SRC))
    if rel == 'media/world/seongsu_world.mp4': shutil.copy(ENC / 'w960_c31_g24.mp4', q)
    elif rel in ('media/entry/p08_walk.mp4', 'media/entry/p08.mp4'): shutil.copy(ENC / p.name, q)
    elif rel.startswith('media/sky/orbit_') and p.suffix == '.mp4': shutil.copy(ENC / p.name, q)
    elif rel.startswith('media/sky/') and p.suffix == '.jpg':
        im = Image.open(p).convert('RGB'); w, h = im.size
        if w > 1920: im = im.resize((1920, round(h * 1920 / w)), Image.LANCZOS)
        im.save(q, quality=74, optimize=True, progressive=True)
    elif rel.split('/')[1:2] in (['street'], ['rooms'], ['popups']) and p.suffix == '.jpg' and p.stat().st_size > 250_000:
        im = Image.open(p); im = im.convert('RGB') if im.mode not in ('RGB', 'L') else im
        im.save(q, quality=76, optimize=True, progressive=True)
        if q.stat().st_size >= p.stat().st_size: shutil.copy2(p, q)  # 줄지 않으면 원본
    else: shutil.copy2(p, q)
(D / '.vercelignore').write_text('.env*\n.gitignore\n*.pem\n')  # 연결할 때 생기는 토큰 파일 등은 절대 올리지 않는다
(D / 'vercel.json').write_text('''{
  "headers": [
    { "source": "/media/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=86400" }] },
    { "source": "/sw.js", "headers": [{ "key": "Cache-Control", "value": "no-cache" }] }
  ]
}
''')
tot = sum(f.stat().st_size for f in D.rglob('*') if f.is_file() and '.vercel' not in f.parts)
print('files', sum(1 for f in D.rglob('*') if f.is_file()), 'MB', round(tot / 1e6, 1))
