"""Build labelled contact sheets from proof renders or the shipping WebPs."""
import argparse
from functools import lru_cache
from pathlib import Path
import sys

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from catalog import ADDITIONS, ALL, ORIGINAL, PUBLIC, WEAR, WORK, work_dir
from images import read, resize, write


def nameplates(folder):
    # Use Blender's bundled font, including on machines without Pillow.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.render.film_transparent = True
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    w,h = 128,24
    scene.render.resolution_x,scene.render.resolution_y = w,h*len(ALL)
    scene.render.resolution_percentage = 100
    cam = bpy.data.objects.new('Type',bpy.data.cameras.new('Labels'))
    scene.collection.objects.link(cam)
    cam.location.z = 10
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = h*len(ALL)
    scene.camera = cam
    for i,name in enumerate(ALL):
        text = bpy.data.curves.new(name,'FONT')
        text.size = 19
        text.body = name
        text.align_x = text.align_y = 'CENTER'
        label = bpy.data.objects.new(name,text)
        scene.collection.objects.link(label)
        label.location.y = h*((len(ALL)-1)/2-i)
    scene.render.filepath = str(folder/'labels.png')
    bpy.ops.render.render(write_still=True)
    mask = read(folder/'labels.png')[:,:,3:]
    return dict(zip(ALL,np.split(mask,len(ALL))))


@lru_cache(maxsize=2)
def wave_sheet(path):
    return read(path).reshape(4,224,5,224,4)


def load(name, suffix='', frame=None):
    stem = name + suffix
    if args.preview and (name not in ORIGINAL or suffix.startswith('-wear-')):
        if frame is not None:
            path = args.preview/'motion'/f'{stem}-{frame:02}.png'
        else:
            path = args.preview/('wear' if '-wear-' in suffix else 'hi')/(stem+'.png')
    else:
        path = args.source/(stem + ('-wave' if frame is not None else '') + '.webp')
        if not path.exists() and name in ORIGINAL:
            path = PUBLIC/path.name
        if frame is not None:
            row,col = divmod(frame-1,5)
            return wave_sheet(path)[row,:,col]
    return read(path)


def check_bounds(pixels, label):
    a = pixels[:,:,3]
    if a.max() < .99 or a[[0,-1]].any() or a[:,[0,-1]].any():
        raise ValueError(f'Empty or clipped image: {label}')


def check_looks(kind, silhouettes):
    base, royal = load(kind), load(kind, '-star')
    for label, pixels in ((kind,base), (kind+'-star',royal)):
        check_bounds(pixels, label)
        if pixels.shape != (512,512,4):
            raise ValueError(f'{label}: expected a 512px still')
    # Ignore the crown itself. A different colour should also be visible on
    # the solid parts of the toy shared by both poses.
    shared = (base[:,:,3] > .98) & (royal[:,:,3] > .98)
    if not shared.any() or np.abs(base[shared,:3] - royal[shared,:3]).mean() < .025:
        raise ValueError(f'{kind}: check the second coat colour')
    # Flag near copies even when their surface markings differ completely.
    mask = resize(base,128)[:,:,3] > .5
    for other, previous in silhouettes.items():
        if np.mean(mask != previous) < .01:
            raise ValueError(f'{kind} and {other}: check their 128px silhouettes')
    silhouettes[kind] = mask


def check_motion(name):
    kind = name.removesuffix('-star')
    suffix = name[len(kind):]
    still = resize(load(kind,suffix),224)
    still[:,:,:3] *= still[:,:,3:]
    change = 0
    previous = None
    for i in range(1,21):
        frame = load(kind,suffix,i).copy()
        check_bounds(frame, f'{name} frame {i}')
        alpha = frame[:,:,3]
        if previous is not None and np.abs(previous-alpha).mean() < .001:
            raise ValueError(f'{name} frame {i} repeats the preceding silhouette')
        previous = alpha
        frame[:,:,:3] *= frame[:,:,3:]
        error = np.abs(frame-still).mean(axis=(0,1))
        if i in (1,20) and (error[3] > .003 or error[:3].mean() > .015):
            raise ValueError(f'{name} frame {i} differs from still: {error}')
        change = max(change,error.mean())
    if change < .025:
        raise ValueError(f'No visible animation for {name}')


def verify():
    # Check decoded pixels in addition to the header and byte tests in Vitest.
    silhouettes = {}
    for kind in ALL:
        if 'looks' in args.only:
            check_looks(kind, silhouettes)
        if 'motion' in args.only:
            check_motion(kind)
            check_motion(kind+'-star')
        if 'wear' in args.only:
            solid = load(kind)[:,:,3] == 1
            for item in WEAR:
                layer = load(kind,'-wear-'+item)
                check_bounds(layer, f'{kind} {item}')
                if layer.shape != (512,512,4):
                    raise ValueError(f'{kind} {item}: expected a full-size costume layer')
                if item in ('cape','wings'):
                    a = layer[:,:,3]
                    # Leave a tolerance for separately sampled, antialiased edges.
                    if a[solid].sum() > a.sum()*.005 or min(a[:,:256].sum(),a[:,256:].sum()) < 2000:
                        raise ValueError(f'{kind} {item}: check holdout and visible span')
    print('Pixel checks passed:', ', '.join(args.only), flush=True)


def tile(name, side, suffix='', frame=None, silhouette=False, background='f4f3fc'):
    dark = background == '302d4a'
    out = np.ones((side+32,side+12,4),np.float32)
    out[:,:,:3] = np.frombuffer(bytes.fromhex(background),np.uint8)/255
    face = out[6:6+side,6:6+side,:3]
    base = '' if suffix.startswith('-wear-') else suffix
    for layer in (base,suffix) if base != suffix else (base,):
        p = resize(load(name,layer,frame),side)
        face *= 1-p[:,:,3:]
        face += (p[:,:,:3] if not silhouette else (.18,.15,.27))*p[:,:,3:]
    start = (side+12-128)//2
    text = out[side+6:side+30,start:start+128,:3]
    text[:] = text*(1-labels[name]) + labels[name]*(.94 if dark else .255)
    return out


def sheet(name, tiles, cols):
    rows = len(tiles)//cols
    w,h = tiles[0].shape[1],tiles[0].shape[0]
    result = np.ones((rows*(h+3)+3,cols*(w+3)+3,4),np.float32)
    for i, patch in enumerate(tiles):
        y,x = divmod(i,cols)
        y,x = y*(h+3)+3,x*(w+3)+3
        result[y:y+h,x:x+w] = patch
    write(args.out/f'contact-{name}.png', result)
    print(f'{name}: {len(tiles)} tiles', flush=True)


def contacts():
    if 'looks' in args.only:
        for suffix, label in [('', 'base'), ('-star', 'star')]:
            sheet(label,[tile(k,224,suffix) for k in ALL],6)
        sheet('silhouette',[tile(k,128,silhouette=True) for k in ALL],6)
        sheet('128',[tile(k,128) for k in ALL],6)
    if 'wear' in args.only:
        small = {}
        for piece in WEAR:
            suffix = '-wear-' + piece
            sheet('wear-'+piece, [tile(k,224,suffix) for k in ALL],6)
            small[piece] = [tile(k,128,suffix,background='302d4a') for k in ALL]
        sheet('wear', [small[piece][row+10*block] for row in range(10)
                       for block in range(3) for piece in WEAR],15)
    if 'motion' in args.only:
        for suffix, label in [('', 'base'), ('-star', 'star')]:
            sheet('wave-'+label, [tile(k,128,suffix,i) for row in range(12)
                                  for k in ADDITIONS[row::12] for i in (1,5,9,13,16,20)],12)


parser = argparse.ArgumentParser()
parser.add_argument('--out',type=Path,default=WORK)
parser.add_argument('--source',type=Path,default=PUBLIC)
parser.add_argument('--preview',type=Path,help='Low-sample PNG folder with hi, motion and wear subfolders')
parser.add_argument('--only',nargs='+',default=['looks','wear','motion'],choices=['looks','wear','motion'])
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
args.out = work_dir(args.out)
if not args.preview:
    verify()
labels = nameplates(args.out)
contacts()
