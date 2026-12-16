"""Independent verification of the compressed byte counts used by the browser run."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

WEB = Path(__file__).resolve().parents[1]
OUT = WEB.parent / '.proof'


def contents(root):
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob('*')) if p.is_file()}


def production(suffix):
    path = WEB.parent / 'dist' / f'ui-bundle{suffix}.zip'
    files = contents(WEB / ('dist' + suffix))
    with ZipFile(path) as archive:
        if sorted(archive.namelist()) != sorted(files) or any(archive.read(n) != b for n, b in files.items()):
            raise ValueError(f'Outdated package: {path.name}')
    baseline = OUT / ('baseline' + suffix)
    unchanged = contents(baseline) == files if baseline.is_dir() else None
    return dict(zip=path.stat().st_size, expanded=sum(map(len, files.values())), unchanged=unchanged)


def incremental():
    # Include even the development HTML, React runtime and shell CSS.
    # Drop an asset only when the baseline already has the identical bytes.
    files = contents(OUT / 'web')
    included = {}
    path = OUT / 'incremental.zip'
    with ZipFile(path, 'w', ZIP_DEFLATED, compresslevel=6) as archive:
        for name, data in files.items():
            other = WEB / 'dist' / name
            if other.is_file() and other.read_bytes() == data:
                continue
            archive.writestr(name, data)
            included[name] = len(data)
    return dict(zip=path.stat().st_size, expanded=sum(included.values()), files=included)


if __name__ == '__main__':
    print(json.dumps(dict(pro=production(''), comet=production('-comet'), proof=incremental())))
