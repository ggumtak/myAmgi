"""같은 카메라와 관절로 돌려 본 모습, 연기, 옷의 가림을 따로 그린다."""
import bpy
import numpy as np

from catalog import WEAR
from export import render, studio_scene
import images
from kit import clothes
import rig

TURNS = (-.56, -.28, .41, .82)
PEAK = {'bunny':.53, 'frog':.25, 'puppy':.43, 'chick':.53, 'otter':.39, 'owl':.24,
        'tiger':.24, 'sloth':.72, 'seal':.42, 'deer':.26, 'unicorn':.29}


def poses(kind):
    return [('p0', 0, yaw) for yaw in TURNS] + [
        ('p0', .5, 0), ('p1', .45, 0), ('p2', .25, 0), ('p2', .75, 0),
        ('p3', PEAK.get(kind,.53), 0),
    ]


def sheet(files, size):
    result = np.zeros((size*11, size*6, 4), dtype=np.float32)
    for i, path in enumerate(files):
        slot = (0,1,2,3,6,4,7,8,5)[i]
        if slot < 6:
            side = size*3
            x, y = (slot%2)*side, (slot//2)*side
        else:
            side = size*2
            x, y = (slot-6)*side, 9*size
        frame = images.resize(images.read(path), side)
        frame[:, :, 3] = np.rint(frame[:, :, 3]*15)/15
        result[y:y+side, x:x+side] = frame
    return result


def pictures(args, kind, folder, royal):
    studio_scene(args)
    arm, mapping, scale = rig.puppet(kind, royal)
    groups = {'crown' if royal else 'basic': list(rig.groups(mapping))}
    if not royal and kind != 'reader':
        for look in WEAR:
            groups[look] = list(rig.groups(mapping, clothes(kind, look)))
    for parts in groups.values():
        rig.bind_still(arm, parts)
    bpy.context.scene.camera.data.ortho_scale = scale * 1.12
    for look in groups:
        for group, parts in groups.items():
            for item, _ in parts:
                item.hide_render = group not in ('basic', look)
                item.is_holdout = group == 'basic' and look != group
        for i, (clip, t, yaw) in enumerate(poses(kind)):
            path = folder / f'{look}-{i}.png'
            if args.reuse and path.is_file():
                continue
            arm.rotation_euler.z = yaw
            rig.pose(arm, kind, clip, t)
            render(path, 320 if look not in WEAR else 240)


def build(args, kind):
    folder = args.work / kind
    folder.mkdir(exist_ok=True)
    looks = ['basic'] if kind == 'reader' else ['basic', 'crown', *WEAR]
    for royal in ([False] if kind == 'reader' else [False, True]):
        if not args.reuse or any(not (folder / f'{look}-{i}.png').is_file()
                                 for look in looks if (look == 'crown') == royal for i in range(9)):
            pictures(args, kind, folder, royal)
    for look in looks:
        files = [folder / f'{look}-{i}.png' for i in range(9)]
        unit = 40 if look in WEAR else 64
        images.write(args.out / f'{kind}-{look}.webp', sheet(files, unit), 68 if look in WEAR else 73)
