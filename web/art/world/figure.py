"""Cycles light atlas and a pair of vertex paint layers on one skinned model."""
import bpy
import numpy as np

import images
import rig
import studio
from export import export, select, studio_scene
from mesh import combine, unwrap


def paint(nodes):
    for node in nodes:
        geo = node.data
        for layer in range(2):
            tint = geo.color_attributes.new(name='Color' + str(layer), type='FLOAT_COLOR', domain='CORNER')
            for poly in geo.polygons:
                mat = geo.materials[poly.material_index]
                color = tuple(mat.diffuse_color)
                if layer:
                    color = mat.get('other', color)
                if mat.name.startswith('light '):
                    color = (1., 1., 1., 1.)
                elif mat.name.startswith('metal '):
                    color = (*color[:3], .5)
                elif mat.name.startswith('glass '):
                    color = (*color[:3], .75)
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
                contact = (node.name in ('body', 'charm', 'arms', 'moving') and j == 0)
                contact |= node.name == 'arms' and other.name in ('body', 'moving')
                contact |= node.name == 'body' and other.name in ('arms', 'moving')
                contact |= node.name == 'moving' and other.name in ('arms', 'body')
                other.hide_render = j != i and not contact
            select(node)
            bpy.ops.object.bake(use_clear=i == 0, margin=0, **options)
        buffer = np.empty((size, size, 4), dtype=np.float32)
        target.pixels.foreach_get(buffer.ravel())
        layers.append(buffer[::-1].copy())
    for node in nodes:
        node.hide_render = False
    return layers


def irradiance(layers):
    direct, bounce, ao = (layer[:, :, :3] for layer in layers)
    neutral = bounce @ np.array([.24, .65, .11], np.float32)
    rgb = (.86*direct + .8*bounce + .2*neutral[:,:,None] + .145) * (.965+.035*ao)
    # Fill unoccupied texels only. A per-piece Blender bleed would overwrite
    # islands painted by the previous object on the shared UV layout.
    mask = (layers[0][:, :, 3:] > 0) & (np.max(ao, axis=2, keepdims=True) > .018)
    rgb = np.where(mask, rgb, 0)
    for _ in range(7):
        neighbors = lambda a: sum(np.roll(a, k, axis=i) for i in (0, 1) for k in (-1, 1))
        count = neighbors(mask.astype(np.float32))
        rgb = np.where(mask, rgb, neighbors(rgb) / np.maximum(1, count))
        mask |= count > 0
    rgb = np.where(mask, rgb, .65)
    for _ in range(2):
        rgb = (4*rgb + neighbors(rgb)) * .125
    return rgb


def lighting(layers, shared=None):
    rgb = irradiance(layers) if shared is None else shared
    # Store the studio irradiance as sRGB with headroom for the key and rim.
    encoded = np.clip(rgb/1.8, 0, 1)
    encoded = np.where(encoded <= .0031308, encoded*12.92, 1.055*encoded**(1/2.4)-.055)
    return np.dstack([encoded, np.ones_like(encoded[:, :, 0])])


def alternate(nodes, layers, attachment):
    """그늘과 반사광의 변화는 두 팔레트에 나누어 굽고, 공통 조명은 한 장으로 묶는다."""
    studio.crown(None, (0, 0, 0))
    studio.RIG['Tiara'].matrix_world = attachment
    other = [node for node in nodes if node.name != 'charm']
    for node in nodes:
        node.hide_render = node not in other
        for mat in node.data.materials:
            if 'other' in mat:
                mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = mat['other']
    size = layers[0].shape[0]
    second = bake(other, size)
    a, b = irradiance(layers), irradiance(second)
    combined = np.maximum(a,b)
    if any(node.name == 'charm' for node in nodes):
        combined[second[0][:,:,3]<.5]=a[second[0][:,:,3]<.5]
    for node in other:
        geo = node.data
        uv = np.empty((len(geo.loops), 2), np.float32)
        geo.uv_layers.active.data.foreach_get('uv', uv.ravel())
        coords = np.clip((uv*size-.5).round().astype(int),0,size-1)
        for index, color in enumerate([a,b]):
            ratio = np.clip((color+.005)/(combined+.005),.37,1)
            light = ratio[-1-coords[:,1], coords[:,0]]
            light = np.where(light>.941,1,np.round(light*16)/16)
            tint = geo.color_attributes['Color'+str(index)].data
            rgba = np.empty((len(tint),4),np.float32)
            tint.foreach_get('color',rgba.ravel())
            mask = np.minimum.reduce(rgba[:,:3],axis=1)<.99
            rgba[mask,:3] *= light[mask]
            tint.foreach_set('color',np.clip(rgba,0,1).ravel())
    for node in nodes:
        node.hide_render = False
    return combined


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


def build(args, kind):
    palette = {}
    if kind != 'reader':
        studio_scene(args)
        rig.sculpt(kind, True)
        attachment = studio.RIG['Tiara'].matrix_world.copy()
        for item, _ in rig.groups({}):
            palette[item.name] = [tuple(m.diffuse_color) for m in item.data.materials]

    studio_scene(args)
    arm, mapping, _ = rig.puppet(kind)
    sections = {name: [] for name in ('base', 'charm', 'body', 'arms', 'moving')}
    for item, name in rig.groups(mapping):
        # 왕관을 쓰면 작은 꽃이나 감귤을 잠시 내려놓는다.
        if palette and item.name not in palette:
            label = 'charm'
        elif name.startswith(('Eye', 'Foot', 'Lid')):
            label = 'moving'
        elif name.startswith(('Body', 'Fan', 'Tail')):
            label = 'body'
        elif name.startswith('Paw'):
            label = 'arms'
        else:
            label = 'base'
        sections[label].append((item, name))
    layouts = {}
    nodes = [combine(label, parts, low=True, layouts=layouts, palette=palette)
             for label, parts in sections.items() if parts]
    unwrap(nodes, layouts)
    paint(nodes)
    layers = bake(nodes, 384 if kind != 'reader' else 256)
    shared = alternate(nodes, layers, attachment) if palette else None
    path = args.work / (kind + '.png')
    images.write(path, lighting(layers, shared))
    apply_material(nodes, path)
    select(*(n for n in nodes if n.name != 'charm'))
    bpy.ops.object.join()
    nodes = [bpy.data.objects[name] for name in ('base', 'charm') if name in bpy.data.objects]
    for node in nodes:
        rig.skin(node, arm)
    rig.actions(arm, kind)
    export(args, kind, [arm, *nodes], animated=True,
           flags=('-vpf', '-vp', '11', '-vt', '16' if kind in ('tiger','unicorn') else '13', '-tw', '-tq', '5',
                  '-af', '12', '-at', '11', '-ar', '10', '-as', '10'))
