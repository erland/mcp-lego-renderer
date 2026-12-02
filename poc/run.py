"""DEV-001 only: fixed trusted fixtures, not a production MPD parser."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import time
from PIL import Image, ImageChops


def check_fixture(path, library):
    lines = path.read_text().splitlines()
    submodels = {line[7:].strip().lower() for line in lines if line.startswith('0 FILE ')}
    for line in lines:
        if line.startswith('1 '):
            name = line.split(maxsplit=14)[14].lower()
            if name in submodels:
                continue
            if '/' in name or '\\' in name or not (library / 'parts' / name).is_file():
                raise ValueError(f'MISSING_PART: {name}')


def inspect_png(path):
    assert path.read_bytes()[:8] == b'\x89PNG\r\n\x1a\n', 'not PNG'
    with Image.open(path) as im:
        im.load()
        assert im.size == (800, 600), im.size
        rgb = im.convert('RGB')
        assert ImageChops.difference(rgb, Image.new('RGB', rgb.size, rgb.getpixel((0, 0)))).getbbox(), 'blank image'
        counts = dict(red=0, blue=0, yellow=0)
        for r,g,b in rgb.getdata():
            if r > 1.4*g and r > 1.4*b and r > 60: counts['red'] += 1
            if b > 1.4*r and b > 1.15*g and b > 60: counts['blue'] += 1
            if r > 90 and g > 65 and min(r,g) > 1.5*b: counts['yellow'] += 1
        assert min(counts.values()) >= 50, counts
    return counts


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--library', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    args = p.parse_args()
    fixtures = Path(__file__).parent / 'fixtures'
    args.output.mkdir(parents=True, exist_ok=True)
    report = args.output / 'report.json'
    report.unlink(missing_ok=True)
    png = args.output / 'model.png'
    png.unlink(missing_ok=True)
    check_fixture(fixtures / 'model.mpd', args.library)
    try:
        check_fixture(fixtures / 'missing.mpd', args.library)
    except ValueError as exc:
        assert 'zz-dev001-missing.dat' in str(exc)
    else:
        raise AssertionError('missing part accepted')
    exe = shutil.which('ldview') or shutil.which('LDView')
    if not exe:
        raise RuntimeError('LDView executable missing')
    command = ['xvfb-run','-a',exe,str(fixtures/'model.mpd'),f'-LDrawDir={args.library}',f'-SaveSnapshot={png}','-SaveWidth=800','-SaveHeight=600','-SaveZoomToFit=1','-AutoCrop=0','-SaveAlpha=0']
    start = time.monotonic()
    result = subprocess.run(command, capture_output=True, text=True, timeout=120)
    elapsed = time.monotonic()-start
    (args.output/'ldview.log').write_text(result.stdout+'\n'+result.stderr)
    result.check_returncode()
    colors = inspect_png(png)
    report.write_text(json.dumps({'status':'AUTOMATED_PASS_VISUAL_REVIEW_PENDING','command':command,'seconds':elapsed,'colors':colors,'png_sha256':hashlib.sha256(png.read_bytes()).hexdigest(),'missing_part':'REJECTED'},indent=2)+'\n')

if __name__ == '__main__':
    main()
