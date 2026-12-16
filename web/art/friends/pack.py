"""Assemble the game's WebP stills and 5×4 atlases in Blender, without ImageMagick."""
import argparse
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from catalog import ADDITIONS, ALL, FRONT, ORIGINAL, PUBLIC, WEAR, WORK, work_dir
from images import atlas, contact_shadow, read, write


def save(name, image, dimensions, quality):
    if image.shape[:2] != dimensions[::-1]:
        raise ValueError(f'{name}: expected {dimensions}, got {image.shape[:2][::-1]}')
    path = args.out/(name+'.webp')
    write(path, image, quality)
    print(name, path.stat().st_size, flush=True)


def still(name, size=(512,512), quality=91):
    image = read(args.work/'hi'/(name+'.png'))
    save(name, image, size, quality)


def costumes(kind):
    lit = read(args.work/'shadow'/(kind+'.png'))
    for item in WEAR:
        name = f'{kind}-wear-{item}'
        layer = read(args.work/'wear'/(name+'.png'))
        if item in FRONT:
            shaded = read(args.work/'shadow'/(name+'.png'))
            layer = contact_shadow(layer,lit,shaded)
        save(name,layer,(512,512),91)


def wave(name, side=224):
    frames = (read(args.work/'motion'/f'{name}-{i:02}.png') for i in range(1,21))
    sheet = atlas(frames, side)
    if not args.legacy:
        # WebP stores alpha losslessly. Quantize only the subpixel coverage of
        # the downsampled animation, retaining full alpha precision on stills.
        sheet[:,:,3] = np.rint(sheet[:,:,3]*51)/51
    save(name+'-wave', sheet, (5*side,4*side), 81)


def archive():
    # Rebuild the historic set for comparison in a separate folder only.
    for kind in ORIGINAL:
        for name in (kind,kind+'-star'):
            still(name)
            wave(name)
    for name in ('reader','cheer'):
        still(name)
        wave(name,192)
    for name in ('egg','cracked'):
        still(name,size=(480,480))
    wave('split',288)
    for name in ('garden','night'):
        still(name,size=(1100,440),quality=80)


def pack():
    for kind in args.names or ALL:
        if kind in ADDITIONS:
            for name in (kind,kind+'-star'):
                if 'hi' in args.only:
                    still(name)
                if 'motion' in args.only:
                    wave(name)
        if 'wear' in args.only:
            costumes(kind)


parser = argparse.ArgumentParser()
parser.add_argument('--work',type=Path,default=WORK/'final')
parser.add_argument('--out',type=Path,default=PUBLIC)
parser.add_argument('--only',nargs='+',choices=['hi','motion','wear'],default=['hi','motion','wear'])
parser.add_argument('--names',nargs='+',choices=ALL,help='Restrict to selected base names, including their alternate looks')
parser.add_argument('--legacy',action='store_true',help='Compare a rebuild of the first 33 files outside the app')
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
if args.legacy and (args.out.resolve() == PUBLIC.resolve() or PUBLIC.resolve() in args.out.resolve().parents):
    parser.error('Keep the original 33 WebPs. Choose an --out folder outside public/friends.')
args.out = work_dir(args.out)
if args.legacy:
    archive()
else:
    pack()
