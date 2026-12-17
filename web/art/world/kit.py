"""옷은 한 번만 저장하고 원본 조형에서 잰 부착 위치를 함께 내보낸다."""
import json
from math import pi

import bpy
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

from catalog import ALL, WEAR
from export import export, studio_scene
from figure import apply_material, bake, lighting, paint
import images
from mesh import combine, unwrap
import rig
import studio
import wardrobe


def clothes(kind, style, small=False):
    before = set(bpy.context.scene.objects)
    if style == 'cape' and small:
        wardrobe.cape(kind, 40, 9)
    elif style == 'wings' and kind != 'dragon':
        wardrobe.wings(kind, fitted=True)
    else:
        wardrobe.PIECES[style](kind)
    pieces = [part for part in bpy.context.scene.objects if part not in before]
    if style == 'wings' and kind == 'dragon':
        for slot in pieces:
            if not slot.name.startswith('Angel wing'):
                continue
            side = 1 if slot.scale.x > 0 else -1
            slot.parent = studio.RIG['Body']
            slot.location = (side*.008-.19, .97, .598)
            slot.rotation_euler.z = .103
            slot.scale.x *= .968
            for feather in slot.children:
                if feather.name.startswith('Feather'):
                    for vertex in feather.children[0].data.vertices:
                        weight = max(0, 1 - vertex.index//32 / 13)**2
                        vertex.co.y -= (.56+feather.location.y)*weight
                        vertex.co.x += side*.15*weight
    bpy.context.view_layer.update()
    return pieces


def fit_pins(pieces):
    # 주름의 기울기에 맞춰 별 장식이 안감 쪽으로 뚫고 나오지 않게 붙인다.
    cloth = next(p for p in pieces if p.name.startswith('Royal cape')).data
    front = Vector((0, -1, 0))
    tree = BVHTree.FromPolygons([v.co for v in cloth.vertices],
                                [list(f.vertices) for f in cloth.polygons])
    for pin in pieces:
        if not pin.name.startswith('Wishing star'):
            continue
        at, normal, _, _ = tree.ray_cast(pin.location + front, -front)
        if normal.dot(front) < 0:
            normal.negate()
        pin.location = at + normal*.014
        spin = Quaternion((0, 1, 0), pin.rotation_euler.y)
        pin.rotation_euler = (front.rotation_difference(normal) @ spin).to_euler()
    bpy.context.view_layer.update()


def socket(style, parts):
    if style == 'cape':
        panel = next(p for p in parts if p.name.startswith('Royal cape'))
        return Matrix.Diagonal((*panel.dimensions, 1))
    if style == 'wings':
        return next(p for p in parts if p.name.startswith('Angel wing') and p.scale.x > 0).matrix_world.copy()
    if style == 'scarf':
        return next(p for p in parts if p.name.startswith('Scarf') and p.type == 'EMPTY').matrix_world.copy()
    return next(p for p in parts if p.name.startswith('Pin') and p.type == 'EMPTY').matrix_world.copy()


def library_key(kind, style):
    if style == 'scarf' and kind in ('fox', 'penguin', 'frog'):
        return 'wrap'
    if style == 'wings':
        if kind in ('squirrel', 'turtle', 'fox'):
            return 'high'
        if kind == 'dragon':
            return 'back'
    return style


def measurements(args, kind):
    studio_scene(args)
    other = rig.sculpt(kind, True)
    sockets = {'crown': studio.RIG['Tiara'].matrix_world.copy()}
    studio_scene(args)
    scale = rig.sculpt(kind)
    minimum = min((item.matrix_world @ v.co).z
                  for item, _ in rig.groups({}) if item.type == 'MESH'
                  for v in item.data.vertices)
    for style in WEAR:
        pieces = clothes(kind, style, small=True)
        sockets[style] = socket(style, pieces)
    return [round(v, 5) for v in (scale, other, minimum)], sockets


def transform(current, master):
    axes = Matrix.Rotation(-pi/2, 4, 'X')
    correction = axes @ current @ master.inverted() @ axes.inverted()
    p, q, s = correction.decompose()
    return [round(v, 5) for v in (*p, q.x, q.y, q.z, q.w, *s)]


def build(args):
    studio_scene(args)
    studio.lights()
    studio.camera(1.45, 3.1)
    root = studio.joint('Body', None, (0,0,.12), (0,0,-.26))
    head = studio.joint('Head', root, (0,-.05,1.485), (.07,-.07,.046))
    studio.crown(head, (0,-.37,.704))
    bpy.context.view_layer.update()
    masters = {'crown': studio.RIG['Tiara'].matrix_world.copy()}
    objects = {'crown': list(rig.groups({}))}
    for style, example in [(name, 'bear') for name in WEAR] + [
            ('scarf','fox'), ('wings','turtle'), ('wings','dragon')]:
        label = library_key(example, style)
        if example == 'dragon':
            bpy.context.scene.camera.data.ortho_scale = 3.321 * 1.055
        pieces = clothes(example, style, small=True)
        if style == 'cape':
            fit_pins(pieces)
        masters[label] = socket(style, pieces)
        objects[label] = list(rig.groups({}, pieces))
    layouts = {}
    nodes = [combine(label, parts, low=True, layouts=layouts) for label, parts in objects.items()]
    unwrap(nodes, layouts)
    paint(nodes)
    layers = bake(nodes, 512)
    path = args.work / 'kit.png'
    images.write(path, lighting(layers))
    apply_material(nodes, path)
    export(args, 'kit', nodes, flags=('-vt', '16', '-tw', '-tq', '5'))
    data = {}
    for kind in ALL:
        size, sockets = measurements(args, kind)
        fits = {}
        for style, target in sockets.items():
            name = library_key(kind, style)
            fits[style] = [name, *transform(target, masters[name])]
        data[kind] = {'size': size, 'fits': fits}
    studio_scene(args)
    scale = rig.sculpt('reader')
    data['reader'] = {'size': [scale, scale, .033], 'fits': {}}
    (args.out / 'fit.json').write_text(json.dumps(data, separators=(',', ':')) + '\n', encoding='utf-8')
