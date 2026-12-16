"""Small product views, under the same studio lights as the fitted pieces."""
import bpy
from mathutils import Vector

import images
import rig
import studio
from export import render, studio_scene
from poses import sheet


def build(args):
    studio_scene(args)
    _, groups = rig.puppet()
    paths = []
    for index, group in enumerate(groups):
        for name, parts in groups.items():
            for part, _ in parts:
                part.hide_render = name != group
        corners = [item.matrix_world @ Vector(p) for item, _ in groups[group] for p in item.bound_box]
        low = Vector([min(p[i] for p in corners) for i in range(3)])
        high = Vector([max(p[i] for p in corners) for i in range(3)])
        mid = (high+low)/2
        studio.camera(mid.z, max(high.x-low.x, high.z-low.z)*1.067, .268)
        camera = bpy.context.scene.camera
        camera.location.x += mid.x
        camera.location.y += mid.y
        path = args.work / f'i{index}.png'
        render(path, 288)
        paths.append(path)
    images.write(args.out / 'icons.webp', sheet(paths,4,128),92)
