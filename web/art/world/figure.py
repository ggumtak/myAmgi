"""Cycles light atlas and a pair of vertex paint layers on one skinned model."""
import bpy
import numpy as np

import images
import rig
import studio
from export import export, select, studio_scene
from mesh import combine, unwrap
from parts import rebuild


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


def bake(nodes, size, *, figure=False, tail=None, limbs=()):
    scene = bpy.context.scene
    scene.cycles.use_denoising = False
    if figure:
        size *= 2
    target = bpy.data.images.new('Light', width=size, height=size, alpha=True, float_buffer=True)
    target.colorspace_settings.name = 'Non-Color'
    for mat in {m for node in nodes for m in node.data.materials}:
        tree = mat.node_tree
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.image = target
        tree.nodes.active = tex

    def pixels():
        buffer = np.empty((size, size, 4), dtype=np.float32)
        target.pixels.foreach_get(buffer.ravel())
        return buffer[::-1].copy()

    # 팔과 발이 몸 안에 겹친 채로 구우면 동작 중에 그늘이 얼룩처럼 따라간다.
    # 움직이는 손발의 그림자를 줄이고 볼, 귀 밑, 팔은 부드러운 그늘만 남긴다. 옷은 각자 따로 굽는다.
    contact = {'body', 'tail', 'arms'}
    if any(node.name in ('ears', 'blush') for node in nodes):
        contact.add('base')
    paired = [node for node in nodes if node.name in contact] if figure else []
    if tail is None and any(node.name == 'tail' for node in paired):
        tail = np.zeros((size, size), dtype=bool)
    arms = np.zeros((size, size), dtype=bool)
    free = [node for node in nodes if node not in paired]
    layers, shaded, bare = [], [], []
    for kind in ('DIRECT', 'INDIRECT', 'AO'):
        options = {'type': 'AO'} if kind == 'AO' else {'type': 'DIFFUSE', 'pass_filter': {kind}}
        if paired:
            for output in (shaded, bare):
                for i, node in enumerate(paired):
                    for other in nodes:
                        shadow = other.name in ('ears', 'blush')
                        if node.name == 'body':
                            # 목도리와 긴 팔, 날개가 가슴을 가리는 인형은 앞쪽의 넓은 그늘을 살린다.
                            shadow = other.name not in ('arms', 'moving') or other.name in limbs
                        if node.name == 'arms':
                            shadow = other.name == 'base'
                        if node.name == 'tail':
                            shadow = other.name in ('base', 'body', 'arms', 'moving')
                        other.hide_render = node != other and (output is bare or not shadow)
                    select(node)
                    isolate = kind == 'DIRECT' and output is bare and node.name in ('tail', 'arms')
                    if isolate:
                        previous = pixels()[:, :, 3]
                    bpy.ops.object.bake(use_clear=i == 0, margin=0, **options)
                    if isolate:
                        mask = tail if node.name == 'tail' else arms
                        mask[:] = pixels()[:, :, 3] > previous
                output.append(pixels())
        for i, node in enumerate(free):
            for other in nodes:
                shadow = other.name == 'base' and node.name not in ('ears', 'blush')
                other.hide_render = node != other and not (figure and shadow)
            select(node)
            bpy.ops.object.bake(use_clear=not paired and i == 0, margin=0, **options)
        layers.append(pixels())
    for node in nodes:
        node.hide_render = False
    if paired:
        occupied = bare[0][:, :, 3] > 0
        if tail is not None and tail.any():
            soften(layers, shaded, bare, tail, 6, .11, .005)
            occupied &= ~tail
        if arms.any():
            soften(layers, shaded, bare, arms, 5, .37, .03)
            occupied &= ~arms
        soften(layers, shaded, bare, occupied, 6, .36, .04)
    return layers


def soften(layers, shaded, bare, occupied, radius, minimum, bias):

    def soft(data):
        light = .86*data[0][:, :, :3] + data[1][:, :, :3]
        return np.stack([images._blur(images._blur(np.where(occupied, channel, 0), radius), radius)
                         for channel in light.transpose(2, 0, 1)], axis=2)

    attenuation = np.clip((soft(shaded)+bias)/(soft(bare)+bias), minimum, 1.06)
    for layer in layers[:2]:
        layer[occupied, :3] *= attenuation[occupied]


def irradiance(layers, *, figure=True):
    direct, bounce, ao = (layer[:, :, :3] for layer in layers)
    neutral = bounce @ np.array([.24, .65, .11], np.float32)
    rgb = (.86*direct + .8*bounce + .2*neutral[:, :, None] + .145) * (.965+.035*ao)
    # 앞에서 구운 부분을 덮어쓰지 않도록 아직 비어 있는 곳만 이웃한 색으로 채운다.
    mask = (layers[0][:, :, 3:] > 0) & (np.max(ao, axis=2, keepdims=True) > (.17 if figure else .018))
    rgb = np.where(mask, rgb, 0)

    def neighbors(a):
        return sum(np.roll(a, k, axis=i) for i in (0, 1) for k in (-1, 1))

    for _ in range(7):
        count = neighbors(mask.astype(np.float32))
        rgb = np.where(mask, rgb, neighbors(rgb) / np.maximum(1, count))
        mask |= count > 0
    rgb = np.where(mask, rgb, .65)
    for _ in range(2):
        rgb = (4*rgb + neighbors(rgb)) * .125
    if not figure:
        return rgb
    side = rgb.shape[0]//2
    return rgb.reshape(side, 2, side, 2, 3).mean(axis=(1, 3))


def padding(layers, encoded):
    """조명이 없는 빈 곳에서 생기는 압축 경계를 줄인다. UV 안과 바로 옆의 값은 보존한다."""
    side = len(encoded)
    keep = layers[0][:, :, 3].reshape(side, 2, side, 2).max(axis=(1, 3)) > 0
    keep |= np.roll(keep, 1, axis=0) | np.roll(keep, -1, axis=0)
    keep |= np.roll(keep, 1, axis=1) | np.roll(keep, -1, axis=1)
    y, x = np.where(~keep)
    for _ in range(15):
        edge = np.pad(encoded, ((1, 1), (1, 1), (0, 0)), mode='edge')
        encoded[y, x] = .25*(edge[y, x+1]+edge[y+2, x+1]+edge[y+1, x]+edge[y+1, x+2])
    return encoded


def lighting(layers, shared=None):
    rgb = irradiance(layers, figure=False) if shared is None else shared
    # 밝은 주광과 윤곽광을 담을 여유를 두고 sRGB로 저장한다.
    encoded = np.clip(rgb/1.8, 0, 1)
    encoded = np.where(encoded <= .0031308, encoded*12.92, 1.055*encoded**(1/2.4)-.055)
    if shared is not None:
        encoded = padding(layers, encoded)
    return np.dstack([encoded, np.ones_like(encoded[:, :, 0])])


def seam_pairs(nodes, size):
    """같은 모서리를 공유하지만 UV가 갈라진 곳을 찾아 반 화소 간격으로 짝을 짓는다."""
    samples = []
    for node in nodes:
        mesh = node.data
        starts = np.empty(len(mesh.polygons), np.int32)
        edges = np.empty(len(mesh.loops), np.int32)
        uv = np.empty((len(edges), 2), np.float32)
        mesh.polygons.foreach_get('loop_start', starts)
        mesh.loops.foreach_get('edge_index', edges)
        mesh.uv_layers.active.data.foreach_get('uv', uv.ravel())
        uv[:, 1] = 1-uv[:, 1]
        successor = np.arange(len(edges))+1
        successor[starts-1] = np.roll(starts, 1)
        order = edges.argsort()
        i = np.flatnonzero(np.diff(edges[order]) == 0)
        a, b = order[i], order[i+1]
        x, y = np.stack([uv[a], uv[successor[b]]], axis=1), np.stack([uv[successor[a]], uv[b]], axis=1)
        keep = np.any(np.abs(x[:, 0]-x[:, 1]) > .00001, axis=1)
        keep |= np.any(np.abs(y[:, 0]-y[:, 1]) > .00001, axis=1)
        x, y = x[keep]*size-.5, y[keep]*size-.5
        steps = np.maximum(1, np.ceil(2*np.linalg.norm(x-y, axis=2).max(axis=1)).astype(int))
        index = np.repeat(np.arange(len(x)), steps)
        t = (np.arange(len(index))-np.repeat(steps.cumsum()-steps, steps))/steps[index]
        samples.append(x[index]+(y[index]-x[index])*t[:, None, None])
    points = np.clip(np.concatenate(samples), 0, size-1.001)
    low = np.floor(points).astype(int)
    u, v = (points-low).transpose(2, 0, 1)
    weights = np.stack([(1-u)*(1-v), u*(1-v), (1-u)*v, u*v], axis=2)
    pixels = (low[:, :, 0]+size*low[:, :, 1])[:, :, None]+[0, 1, size, size+1]
    return pixels, weights


def stitch(image, pairs):
    """두 섬에서 같은 모서리를 쌍선형 보간한 값이 일치하도록 양쪽에 차이를 나눈다."""
    pixels, weight = pairs
    rgb = image.reshape(-1, 3)
    index, inverse = np.unique(pixels.ravel(), return_inverse=True)
    total = np.bincount(inverse, weights=weight.ravel())[:, None]
    for _ in range(5):
        values = np.sum(rgb[pixels]*weight[:, :, :, None], axis=2)
        change = (values.mean(axis=1, keepdims=True)-values)[:, :, None, :]*weight[:, :, :, None]
        amount = np.stack([np.bincount(inverse, weights=layer.ravel())
                           for layer in change.transpose(3, 0, 1, 2)], axis=1)
        rgb[index] += amount / np.maximum(.15, total)


def alternate(nodes, layers, attachment, limbs):
    """기본 조명을 한 장으로 저장하고 왕관을 썼을 때의 차이만 정점에 기록한다."""
    studio.crown(None, (0, 0, 0))
    studio.RIG['Tiara'].matrix_world = attachment
    other = [node for node in nodes if node.name != 'charm']
    for node in nodes:
        node.hide_render = node not in other
        for mat in node.data.materials:
            if 'other' in mat:
                mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = mat['other']
    size = layers[0].shape[0]//2
    tail = np.zeros((size*2, size*2), dtype=bool)
    second = bake(other, size, figure=True, tail=tail, limbs=limbs)
    a, b = irradiance(layers), irradiance(second)
    pairs = seam_pairs(other, size)
    stitch(a, pairs)
    stitch(b, pairs)
    # 왕관의 좁고 강한 반사광은 전용 색층에 두고, 기본 얼굴에는 그 위치의 흔적을 남기지 않는다.
    # 꼬리 안쪽에 비친 털빛은 색상 차이가 커서 두 조명 중 더 밝은 쪽을 담아야 한다.
    selected = tail.reshape(size, 2, size, 2).any(axis=(1, 3))
    selected = images._blur(selected.astype(np.float32), 2) > .01
    combined = np.where(selected[:, :, None], np.maximum(a, b), a)
    gains = [np.clip((layer+.005)/(combined+.005), .37, 1.35) for layer in (a, b)]
    for node in other:
        geo = node.data
        uv = np.empty((len(geo.loops), 2), np.float32)
        geo.uv_layers.active.data.foreach_get('uv', uv.ravel())
        coords = np.clip((uv*size-.5).round().astype(int), 0, size-1)
        vertex = np.empty(len(geo.loops), np.int32)
        geo.loops.foreach_get('vertex_index', vertex)
        counts = np.bincount(vertex)[vertex, None]
        for index, ratio in enumerate(gains):
            if index == 0 and node.name != 'tail':
                continue
            light = ratio[-1-coords[:, 1], coords[:, 0]]
            light = np.stack([np.bincount(vertex, weights=c)[vertex] for c in light.T], axis=1)/counts
            light = np.where(np.abs(1-light) < .059, 1, np.round(light*16)/16)
            tint = geo.color_attributes['Color'+str(index)].data
            rgba = np.empty((len(tint), 4), np.float32)
            tint.foreach_get('color', rgba.ravel())
            mask = np.minimum.reduce(rgba[:, :3], axis=1) < .99
            rgba[mask, :3] *= light[mask]
            # 눈의 반사점에만 쓰는 순백은 남겨 두되, 밝은 털이 그 값에 닿지 않게 한다.
            pale = mask & (rgba[:, :3].min(axis=1) > .98)
            rgba[pale, :3] = .98
            tint.foreach_set('color', np.clip(rgba, 0, 1).ravel())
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
    sections = {name: [] for name in ('base', 'charm', 'body', 'arms', 'moving', 'tail', 'ears', 'blush')}
    for item, name in rig.groups(mapping):
        # 짧은 팔은 어깨까지 한 곡면으로 이어 움직일 때 접합선이 드러나지 않게 한다.
        if item.name.startswith('Shoulder') and kind in ('hamster', 'mouse', 'otter', 'alpaca'):
            arm_joint = studio.RIG['Paw'+('1' if item.location.x > 0 else '-1')]
            relative = arm_joint.matrix_world.inverted() @ item.matrix_world
            item.parent = arm_joint
            item.matrix_basis = relative
            name = mapping[arm_joint]
        # 왕관을 쓰면 작은 꽃이나 감귤을 잠시 내려놓는다.
        if palette and item.name not in palette:
            label = 'charm'
        elif item.name.startswith('Rosy cheeks') and 'inlay' in item:
            label = 'blush'
        elif name.startswith(('Eye', 'Foot', 'Lid')):
            label = 'moving'
        elif name.startswith('Ear'):
            label = 'ears'
        elif name.startswith('Tail'):
            label = 'tail'
        elif name.startswith(('Body', 'Fan')):
            label = 'body'
        elif name.startswith('Paw'):
            label = 'arms'
        else:
            label = 'base'
        sections[label].append((item, name))
    padded = any(item.name == 'Pad' for item, _ in sections['moving'])
    layouts = {}
    nodes = [combine(label, parts, low=True, layouts=layouts, palette=palette,
                     surfaces=rebuild(kind, parts, palette))
             for label, parts in sections.items() if parts]
    rig.fit_joints(nodes, kind)
    unwrap(nodes, layouts)
    paint(nodes)
    limbs = ('arms',) if kind in ('fox', 'frog', 'sloth', 'penguin', 'turtle', 'chick') else ()
    if kind == 'chick':
        limbs += ('moving',)
    layers = bake(nodes, 384 if kind != 'reader' else 256, figure=True, limbs=limbs)
    if palette:
        shared = alternate(nodes, layers, attachment, limbs)
    else:
        shared = irradiance(layers)
        stitch(shared, seam_pairs(nodes, len(shared)))
    path = args.work / (kind + '.png')
    images.write(path, lighting(layers, shared))
    apply_material(nodes, path)
    select(*(n for n in nodes if n.name != 'charm'))
    bpy.ops.object.join()
    nodes = [bpy.data.objects[name] for name in ('base', 'charm') if name in bpy.data.objects]
    for node in nodes:
        rig.skin(node, arm)
    rig.actions(arm, kind, padded)
    # 가늘게 끝나는 꼬리와 발톱의 UV가 압축할 때 접히지 않도록 필요한 정밀도만 쓴다.
    uv_bits = {'otter': 13, 'dragon': 13, 'tiger': 14, 'sloth': 14, 'redpanda': 15,
               'squirrel': 15, 'cat': 16, 'raccoon': 16, 'unicorn': 16}.get(kind, 12)
    export(args, kind, [arm, *nodes], animated=True,
           flags=('-vpf', '-vp', '11', '-vt', str(uv_bits), '-tw', '-tq', '7',
                  '-af', '12', '-at', '11', '-ar', '10', '-as', '10'))
