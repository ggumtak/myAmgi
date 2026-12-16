"""The studio and asset tests share this list, independently of the app release."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parents[1] / 'public' / 'friends'
WORK = HERE.parents[2] / '.render'
CATALOG = json.loads((HERE / 'friends.json').read_text(encoding='utf-8'))
ORIGINAL = list(CATALOG['original'])
ADDITIONS = [name for tier in CATALOG['additions'].values() for name in tier]
ALL = ORIGINAL + ADDITIONS
WEAR = CATALOG['wear']
LOOKS = [name + suffix for name in ADDITIONS for suffix in ('', '-star')]
FRONT = ('ribbon', 'scarf', 'hat')


def work_dir(path):
    path = path.resolve()
    path.mkdir(parents=True, exist_ok=True)
    if path == WORK or WORK in path.parents:
        ignore = WORK / '.gitignore'
        if not ignore.exists():
            ignore.write_text('*\n', encoding='ascii')
    return path
