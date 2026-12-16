"""Cycles light atlas and a pair of vertex paint layers on one skinned model."""
import bpy
import numpy as np

import images
import rig
import studio
from export import export, select, studio_scene
from mesh import combine, unwrap


def paint(nodes):
    alternate = {key: studio.rgb(value) for key, value in
                 [('38ceaf', '9367df'), ('13768b', '4a3793'), ('ffb231', 'ff85b0')]}
    for node in nodes:
        geo = node.data
        for layer in range(2):
            tint = geo.color_attributes.new(name='Color' + str(layer), type='FLOAT_COLOR', domain='CORNER')
            for poly in geo.polygons:
                mat = geo.materials[poly.material_index]
                color = tuple(mat.diffuse_color)
                if layer:
                    color = alternate.get(mat.name[-6:], color)
                if mat.name.startswith('light '):
                    color = (1., 1., 1., 1.)
                for i in poly.loop_indices:
                    tint.data[i].color = color
        geo.color_attributes.active_color_index = 0


def bake(nodes, size):
    scene = bpy.context.scene
    scene.cycles.use_denoising = False
    target = bpy.data.images.new('Light', width=size, height=size, alpha=True, float_buffer=True)
    target.colorspace_settings.name = 'Non-Color'
    for mat in {m for node in nodes for m in node.data.materials}:
        tree = mat.node_tree
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.image = target
        tree.nodes.active = tex
    layers = []
    for kind in ('DIRECT', 'INDIRECT', 'AO'):
        options = {'type': 'AO'} if kind == 'AO' else {'type': 'DIFFUSE', 'pass_filter': {kind}}
        for i, node in enumerate(nodes):
            for j, other in enumerate(nodes):
                contact = (node.name in ('body', 'top', 'wrap', 'arms') and j == 0)
                other.hide_render = j != i and not contact
            select(node)
            bpy.ops.object.bake(use_clear=i == 0, margin=0, **options)
        buffer = np.empty((size, size, 4), dtype=np.float32)
        target.pixels.foreach_get(buffer.ravel())
        layers.append(buffer[::-1].copy())
    for node in nodes:
        node.hide_render = False
    return layers


def lighting(layers):
    direct, bounce, ao = (layer[:, :, :3] for layer in layers)
    rgb = (.80*direct + bounce + .193) * (.96+.04*ao)
    # Fill unoccupied texels only. A per-piece Blender bleed would overwrite
    # islands painted by the previous object on the shared UV layout.
    mask = layers[0][:, :, 3:] > 0
    rgb = np.where(mask, rgb, 0)
    for _ in range(7):
        neighbors = lambda a: sum(np.roll(a, k, axis=i) for i in (0, 1) for k in (-1, 1))
        count = neighbors(mask.astype(np.float32))
        rgb = np.where(mask, rgb, neighbors(rgb) / np.maximum(1, count))
        mask |= count > 0
    rgb = np.where(mask, rgb, .65)
    for _ in range(2):
        rgb = (4*rgb + neighbors(rgb)) * .125
    # Store the studio irradiance as sRGB with headroom for the key and rim.
    encoded = np.clip(rgb/1.8, 0, 1)
    encoded = np.where(encoded <= .0031308, encoded*12.92, 1.055*encoded**(1/2.4)-.055)
    return np.dstack([encoded, np.ones_like(encoded[:, :, 0])])


def apply_material(nodes, path):
    material = bpy.data.materials.new('Paint')
    material.use_nodes = True
    tree = material.node_tree
    tex = tree.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(str(path))
    shader = tree.nodes['Principled BSDF']
    shader.inputs['Roughness'].default_value = .78
    tree.links.new(tex.outputs['Color'], shader.inputs['Base Color'])
    for node in nodes:
        node.data.materials.clear()
        node.data.materials.append(material)
        for poly in node.data.polygons:
            poly.material_index = 0


def build(args):
    studio_scene(args)
    arm, groups = rig.puppet()
    # A blink or a lifted forepaw must never uncover a painted hole.
    for name, prefixes in [('moving', ('Eye', 'Foot', 'Lid')), ('body', ('Body', 'Fan')),
                           ('arms', ('Paw',))]:
        groups[name] = [part for part in groups['base'] if part[1].startswith(prefixes)]
        groups['base'] = [part for part in groups['base'] if part not in groups[name]]
    layouts = {}
    nodes = [combine(label, parts, low=True, layouts=layouts) for label, parts in groups.items()]
    unwrap(nodes, layouts)
    paint(nodes)
    layers = bake(nodes, 512)
    path = args.work / 'light.png'
    images.write(path, lighting(layers))
    apply_material(nodes, path)
    select(nodes[0], *nodes[4:])
    bpy.ops.object.join()
    nodes = nodes[:4]
    for node in nodes:
        rig.skin(node, arm)
    rig.actions(arm)
    export(args, 'a0', [arm, *nodes], animated=True,
           flags=('-vpf', '-vp', '11', '-vt', '11', '-tw', '-tq', '5',
                  '-af', '12', '-at', '11', '-ar', '10', '-as', '10'))
