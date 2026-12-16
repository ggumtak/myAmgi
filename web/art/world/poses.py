"""Cycles holdouts for the turn stops and short illustrated performances."""
import bpy
import numpy as np

import images
import rig
from export import render, studio_scene

TURNS = [('p0', 0, -.5), ('p0', 0, .88)]
KEYS = [('p0', .48, 0), ('p1', .205, 0), ('p1', .45, 0), ('p1', .45, -.44),
        ('p3', .24, -.337), ('p3', .52, -.337)]
CARRY = [('p2', t, angle) for angle in (.26, -.31) for t in (0, .25, .75)]
POSES = TURNS + KEYS + CARRY


def sheet(files, columns, size):
    rows = len(files)//columns
    result = np.zeros((rows*size, columns*size, 4), dtype=np.float32)
    for i, path in enumerate(files):
        y, x = divmod(i, columns)
        frame = images.resize(images.read(path), size)
        frame[:, :, 3] = np.rint(frame[:, :, 3]*51)/51
        result[y*size:(y+1)*size, x*size:(x+1)*size] = frame
    return result


def build(args):
    for variant in (False, True):
        studio_scene(args)
        arm, groups = rig.puppet(variant)
        bpy.context.view_layer.update()
        lens = bpy.context.scene.camera.data
        scale = lens.ortho_scale
        for parts in groups.values():
            for item, name in parts:
                original = item.matrix_world.copy()
                item.parent = arm
                item.parent_type = 'BONE'
                item.parent_bone = name
                item.matrix_world = original
        for style in (1,) if variant else (0, 2, 3):
            for i, parts in enumerate(groups.values()):
                for item, _ in parts:
                    item.hide_render = i not in (0, style)
                    item.is_holdout = not i and style in (2, 3)
            for frame, (clip, time, yaw) in enumerate(POSES):
                # Allow the outer feather to pass the portrait edge in profile.
                lens.ortho_scale = scale * (1.18 if frame < len(TURNS) else 1.08)
                arm.rotation_euler.z = yaw
                rig.pose(arm, clip, time)
                render(args.work / f'v{style}-{frame}.png', 480)
    for style in range(4):
        files = [args.work / f'v{style}-{frame}.png' for frame in range(len(POSES))]
        images.write(args.out / f'v{style}.webp', sheet(files[:2], 2, 416), 90)
        images.write(args.out / f'm{style}.webp', sheet(files[2:8], 3, 320), 87)
        images.write(args.out / f'c{style}.webp', sheet(files[8:], 3, 320), 87)
