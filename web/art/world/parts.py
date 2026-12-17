"""원본 조각을 같은 관절 안에서 조립하고 색 경계와 움직이는 부위를 다듬는다."""
from math import pi

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from sculpt import sweep
from surfaces import brush, cap, fleece, lobes, mane, mask, panel, rounded, sleeve, unfold


def striped_tail(parts, palette):
    objects = bpy.data.objects
    # 원본 곡선과 끝 장식의 중심을 따라가며 띠마다 고리를 한 줄씩 넣는다.
    curve = objects['Curled tail']
    stripe = objects['Tail stripe']
    tip = objects['Tip']
    points = curve.data.splines[0].bezier_points
    width = curve.data.bevel_depth
    knots = [(-.15, -.055, .025, .009), (-.095, -.025, .011, .108), *[(*p.co, width) for p in points]]
    x, y, z = tip.location
    h = tip['profile'][2]
    knots[-1] = (x, y, z-.102, width)
    knots += [(x, y, z, width)]
    for a in np.linspace(0, pi/2, 6)[1:]:
        knots.append((x, y, z+h*np.sin(a), max(.002, width*np.cos(a))))
    order = [curve, stripe, curve, tip]
    coat, line, _, white = [o.data.materials[0] for o in order]
    tube = sweep('Curl', curve.parent, knots, coat, [(4.2, line), (4.5, coat), (5.1, white)])
    palette[tube.name] = [palette[o.name][0] for o in order]
    joint = next(name for item, name in parts if item == curve)
    for item, name in parts[:]:
        if item in order:
            parts.remove((item, name))
            objects.remove(item, do_unlink=True)
    parts.append((tube, joint))


def face(kind, by_name, result, join):
    head = by_name['Cheeks'][0]
    if kind == 'frog':
        join(['Cheeks', 'Eye hill'], lambda items: lobes(items, (0, -.1, .1), .092, 68, 36))
    elif kind == 'fox':
        join(['White bib', 'Cream cheek'], lambda items: cap(head, items, (0, -.38, -.32), .084, 88, 14))
    elif kind == 'penguin':
        join(['Chin', 'Snow mask'], lambda items: cap(head, items, (0, -.36, -.18), .051, 92, 15))
    elif kind == 'sloth':
        join(['Mask', 'Chin'], lambda items: mask(head, items, -.09, .04))
    elif kind == 'owl':
        join(['Facial disc'], lambda items: mask(head, items, -.019, .052))
    elif kind == 'raccoon':
        join(['Bandit mask', 'Eye mask'], lambda items: mask(head, items, -.054, .036, 92, 8, rim=.032))
    elif kind == 'hamster':
        join(['Blaze', 'Muzzle'], lambda items: cap(head, items, (0, -.50, -.22), .042, 92, 16))
    elif kind == 'squirrel':
        for blush in by_name['Blush']:
            blush.location.y -= .013
        join(['Muzzle', 'Cheek pouch'], lambda items: lobes(items, (0, -.713, -.308), .111, 70, 34, smooth=2))
    elif kind == 'deer':
        join(['Bib', 'Muzzle'], lambda items: cap(head, items, (0, -.50, -.26), .053, 82, 16))
    elif kind == 'otter':
        join(['Cream chin', 'Whisker pad'], lambda items: cap(head, items, (0, -.56, -.23), .045, 88, 16))
    elif len(by_name.get('Muzzle', [])) == 1:
        muzzle = by_name['Muzzle'][0]
        origin = (0, -.84*head['profile'][1], muzzle.location.z)
        result[muzzle] = cap(head, [muzzle], origin, .025, 48, 10)

    if kind == 'alpaca':
        join(['Wool curl', 'Topknot'], lambda items: lobes(items, (0, -.15, .564), .018, 48, 26, smooth=1))
        join(['Cheeks', 'Side curl'], lambda items: lobes(items, (0, -.113, -.113), .038, 70, 40, smooth=0))

    if kind == 'redpanda':
        for brow in by_name['Eyebrow']:
            x, z = brow['inlay'][:2]
            result[brow] = mask(head, [brow], z, .024, 28, 4, x=x)
        for patch in by_name['White streak']:
            s = np.sign(patch['inlay'][0])
            tufts = [v for v in by_name['Tuft'] if v.location.x*s > 0 and v.parent == head.parent]
            result[patch] = cap(head, [patch, *tufts], (.64*s, -.30, -.23), .035, 56, 14,
                                Vector((float(s), -.81, -.08)))
            for v in tufts:
                result[v] = None

    for name in ('Blaze', 'Dapple', 'Panda patch', 'White streak',
                 'Tear mark', 'Cheek stripe', 'Bengal stripe', 'Chipmunk stripe', 'Eye stripe'):
        for item in by_name.get(name, []):
            if item in result:
                continue
            x, z, w, h, _, lift, depth, _ = item['inlay']
            n, m = (64, 8) if w > .5 else (48, 8) if h > .4 else (32, 5) if h > .25 else (24, 5)
            if name in ('Bengal stripe', 'Chipmunk stripe', 'Blaze'):
                n, m = 36, 4
            if name == 'Eye stripe':
                n, m = 44, 6
            rim = .006 if name == 'Tear mark' else .014
            result[item] = mask(head, [item], z, depth+lift, n, m, x=x, rim=lift+rim)
    for name in ('Jowl', 'Whisker pad', 'Muzzle'):
        if len(by_name.get(name, [])) == 2 and by_name[name][0] not in result:
            origin = (0, -.80*head['profile'][1], by_name[name][0].location.z)
            join([name], lambda items: cap(head, items, origin, .045, 62, 12))


def panels(kind, by_name, result, palette):
    for outer in by_name.get('Fuzzy ear', []):
        ruff = [v for v in by_name['Ruff'] if v.parent == outer.parent]
        lining, pink = [next(v for v in by_name[name] if v.parent == outer.parent)
                        for name in ('Ear lining', 'Ear blush')]
        for layer in (lining, pink):
            outer.data.materials.append(layer.data.materials[0])
            palette[outer.name].extend(palette[layer.name])
        result[outer] = panel(outer, lining, 44, 26, ruff=ruff, pink=pink)
        for item in [lining, pink, *ruff]:
            result[item] = None

    for shell, inset, n, m in [
            ('Bill', 'Bill lower', 26, 16), ('Beak', 'Beak lower', 26, 16),
            ('Iris', 'Chestnut rim', 32, 16), ('Eye rim', 'Chocolate eye', 30, 15),
            ('Body', 'Belly', 30, 16), ('Ear', 'Inner ear', 26, 14),
            ('Teddy ear', 'Inner ear', 28, 14), ('Woolly ear', 'Inner ear', 30, 16),
            ('Velvet ear', 'Inner ear', 30, 16), ('Muff', 'Muff button', 26, 16),
            ('Foreleg', 'Palm', 24, 14), ('Paw', 'Hoof', 26, 16), ('Leg', 'Hoof', 30, 16),
            ('Short arm', 'Mitten', 26, 16), ('Arm', 'Clasp', 26, 16)]:
        for a in by_name.get(shell, []):
            candidates = [b for b in by_name.get(inset, []) if b.parent == a.parent and b not in result]
            if not candidates:
                continue
            b = min(candidates, key=lambda item: (item.location-a.location).length)
            a.data.materials.append(b.data.materials[0])
            if palette:
                palette[a.name].extend(palette[b.name])
            shoulder = next((part for part in by_name.get('Shoulder', []) if part.parent == a.parent), None)
            if shoulder:
                result[shoulder] = None
            neck = by_name['Neck'][0] if shell == 'Body' and 'Neck' in by_name else None
            if neck:
                result[neck] = None
            curls = by_name['Fleece'] if neck else []
            for curl in curls:
                result[curl] = None
            cuff = [item for item in by_name.get('Cuff', []) if item.parent == a.parent]
            for item in cuff:
                result[item] = None
            result[a] = panel(a, b, n, m, shoulder=shoulder, neck=neck, curls=curls, cuff=cuff,
                              diagonal=kind == 'hamster' and shell == 'Short arm')
            result[b] = None


def embroider(skin, strokes, *, nose=None, teeth=()):
    """옆에서 보아도 입과 배의 가는 선 아래로 틈이 생기지 않게 맞춘다."""
    points, polygons, _ = skin
    tree = BVHTree.FromPolygons([p for p, _ in points], [f for f, _ in polygons])

    def front(point):
        return tree.ray_cast((point.x, -2, point.z), (0, 1, 0))[0].y

    for stroke in strokes:
        if stroke.type != 'CURVE':
            continue
        for point in stroke.data.splines[0].bezier_points:
            point.co.y = front(point.co) - stroke.data.bevel_depth*(.7 if teeth else .42)
    if nose:
        nose.location.y = max(nose.location.y, front(nose.location)-.021)
    for tooth in teeth:
        # 앞니 윗부분은 입술 아래에 걸고 볼에 묻히지 않을 만큼만 안으로 넣는다.
        tip = tooth.location + Vector((0, 0, .044))
        tooth.location.y = min(front(tooth.location), front(tip))+.016


def details(kind, by_name, result, palette):
    if 'Mouth' in by_name and kind in ('fox', 'hamster', 'squirrel', 'mouse', 'hedgehog'):
        cheek = {'fox': 'White bib', 'hamster': 'Blaze'}.get(kind, 'Muzzle')
        embroider(result[by_name[cheek][0]], by_name['Mouth'],
                  nose=by_name['Nose'][0], teeth=by_name.get('Tooth', []))
    for name in ('Plastron', 'Belly scale'):
        if name in by_name:
            embroider(result[by_name['Body'][0]], by_name[name])

    if kind == 'owl':
        for outer in by_name.get('Tuft', []):
            result[outer] = rounded(outer, 24, 14)
        for wing in by_name.get('Wing', []):
            feathers = [p for p in by_name['Pinion'] if p.parent == wing.parent]
            result[wing] = rounded(wing, 24, 14)
            for i, feather in enumerate(feathers):
                # 날개 속에 묻힌 깃은 덜어내고 겉으로 나온 두 깃은 날개의 곡면을 따라 오린다.
                axis = feather.location - wing.location
                result[feather] = None if i == 1 else cap(wing, [feather], wing.location, .02, 28, 5, axis)

    if kind == 'dragon':
        # 둥글게 깎은 날개막이 날갯대 안쪽까지 닿아야 비스듬히 볼 때 틈이 나지 않는다.
        for wing in by_name.get('Wing membrane', []):
            verts = wing.data.vertices
            for end in (len(verts)//2-1, len(verts)-1):
                verts[end].co.x -= .044
                verts[end].co.z += .033
            wing.data.update()
        for outer in by_name.get('Tuft', []):
            if not outer.parent.name.startswith('Ear') or outer in result:
                continue
            inner = next(item for item in by_name['Tuft'] if item != outer and item.parent == outer.parent)
            outer.data.materials.append(inner.data.materials[0])
            palette[outer.name].extend(palette[inner.name])
            result[outer] = panel(outer, inner, 26, 14)
            result[inner] = None

    if 'Bamboo cane' in by_name:
        # 아래 마디가 손바닥을 파고들지 않게 엄지와 손바닥 사이로 줄기를 기울인다.
        stem = by_name['Bamboo cane'][0].parent
        stem.rotation_euler.x -= .155
        stem.location.y -= .025

    if kind == 'fox' and 'Scarf' in by_name:
        # 고개를 숙여도 목도리가 턱을 뚫고 나오지 않게 한다.
        scarf = by_name['Scarf'][0]
        scarf.location.y += .067
        scarf.location.z -= .019

    for nail in by_name.get('Curled claw', []):
        # 굽은 발톱의 밑동을 손 안으로 넣고 이웃한 발톱과 간격을 둔다.
        p = np.array([v.co[:] for v in nail.data.vertices]).reshape(-1, 32, 3)
        center = p.mean(axis=1, keepdims=True)
        p = center + .93*(p-center)
        p[:, :, 0] += .075*(center[0, 0, 0] - np.sign(center[0, 0, 0])*.344)
        p[:12] += np.linspace(1, 0, 12)[:, None, None]**2 * (0, .035, .026)
        nail.data.vertices.foreach_set('co', p.astype(np.float32).ravel())
        nail.data.update()

    for name in ('Plume', 'Corkscrew', 'Striped brush', 'Ringed tail'):
        for item in by_name.get(name, []):
            unfold(item)

    # 꼬리를 흔들어도 뿌리의 평평한 단면이 밖으로 나오지 않게 둥글게 안으로 뺀다.
    for name in ('Wag', 'Plume', 'River tail', 'Ringed tail', 'Tiger tail', 'Striped brush'):
        for item in by_name.get(name, []):
            n = len(item.data.polygons[-1].vertices)
            for i, v in enumerate(item.data.vertices[:4*n]):
                w = (1-i//n/4)**2
                v.co = v.co*(1-.65*w)+Vector((-.14, -.054, .055))*w
            item.data.update()

    if kind == 'unicorn' and 'Mane' in by_name:
        locks = sorted(by_name['Mane'], key=lambda item: item.data.vertices[0].co.x)
        for item in locks[1:]:
            locks[0].data.materials.append(item.data.materials[0])
            palette[locks[0].name].extend(palette[item.name])
            result[item] = None
        result[locks[0]] = mane(locks)


def rebuild(kind, parts, palette):
    """원본 항목별로 정점과 면, UV를 돌려준다. 합친 항목은 첫 조각에만 면을 남긴다."""
    if any(item.name == 'Curled tail' for item, _ in parts):
        striped_tail(parts, palette)
    by_name = {}
    for item, _ in parts:
        by_name.setdefault(item.name.partition('.')[0], []).append(item)
    result = {}

    def join(names, make):
        group = [item for name in names for item in by_name[name]]
        assert all(v.parent == group[0].parent for v in group)
        result[group[0]] = make(group)
        for item in group[1:]:
            result[item] = None

    if kind in ('sheep', 'lion') and 'Wool curl' in by_name:
        if 'Body' in by_name:
            join(['Body', 'Belly', 'Wool curl'],
                 lambda items: lobes(items, (0, -.012, .54), .054, 52, 36, smooth=1))
        else:
            head = by_name['Cheeks'][0]
            join(['Wool curl'], lambda items: fleece(items, head, kind == 'lion'))
            if 'Fringe' in by_name:
                join(['Fringe'], lambda items: lobes(items, (0, -.366, .578), .035, 26, 40, smooth=0))

    lift = {'deer': .027, 'otter': .016, 'sloth': .015, 'raccoon': .013}.get(kind)
    if lift:
        # 볼터치는 얼굴 무늬 위에 올리고, 둘레의 안쪽은 얼굴에 묻어 둔다.
        for patch in by_name.get('Rosy cheeks', []):
            for point in patch.data.vertices[:-48]:
                point.co.y -= lift
            if kind in ('sloth', 'raccoon'):
                # 볼터치가 눈가의 짙은 무늬를 걸치는 곳도 머리 쪽으로 오므려 단차를 없앤다.
                center = patch.data.vertices[0].co.copy()
                center.y += .14
                for point in patch.data.vertices[-48:]:
                    point.co = point.co.lerp(center, .74)
            patch.data.update()

    if 'Cheeks' in by_name:
        face(kind, by_name, result, join)

    if 'Seal tail' in by_name:
        join(['Seal tail', 'Hind flipper'], lambda items: lobes(items, (.59, 0, .085), .072, 48, 32))

    for flipper in by_name.get('Fore flipper', []):
        tips = [tip for tip in by_name['Flipper tip'] if tip.parent == flipper.parent]
        center = flipper.location.lerp((tips[0].location+tips[1].location)/2, .3)
        result[flipper] = lobes([flipper, *tips], center, .052, 24, 24, oriented=True)
        for tip in tips:
            result[tip] = None

    for stripe in by_name.get('Sleeve stripe', []):
        paw = next(a for a in by_name['Paw'] if a.parent == stripe.parent)
        result[stripe] = sleeve(paw, stripe)

    panels(kind, by_name, result, palette)
    details(kind, by_name, result, palette)

    if 'Brush' in by_name:
        a, b = by_name['Brush'][0], by_name['Snow tip'][0]
        a.data.materials.append(b.data.materials[0])
        palette[a.name].extend(palette[b.name])
        join(['Brush', 'Snow tip'], brush)

    for name, n, m in [
            ('Cheeks', 48, 24), ('Paw', 22, 12), ('Foot', 28, 16), ('Chocolate eye', 20, 12),
            ('Catchlight', 12, 7), ('Twinkle', 10, 6),
            ('Full cheek pouch', 28, 16), ('Cheek pouch', 28, 16), ('Muzzle', 34, 18),
            ('Hand', 18, 10), ('Smile', 20, 10), ('Webbed foot', 26, 14), ('Flipper', 22, 12),
            ('Forearm', 20, 12), ('Shoulder', 24, 14), ('Toe', 14, 8), ('Bill', 18, 10),
            ('Eye rim', 20, 10), ('Bow knot', 14, 8), ('Velvet bow', 16, 10),
            ('Bamboo cane', 16, 10), ('Bamboo node', 18, 8), ('Thumb', 18, 10),
            ('Beak', 22, 12), ('Beak lower', 16, 10), ('Hooked beak', 20, 10),
            ('Koala nose', 26, 14), ('Nose', 16, 10), ('Bean', 14, 8), ('Pad', 22, 12), ('Berry', 18, 10),
            ('Haunch', 24, 14), ('Paddle', 24, 16),
            ('Shell', 36, 20), ('Scute', 18, 12), ('Chest feather', 14, 8),
            ('Tabby stripe', 16, 14), ('Scarf tip', 18, 10), ('Ear', 26, 14),
            ('Fringe', 16, 10), ('Topknot', 18, 12), ('Side curl', 16, 10), ('Fleece', 16, 10)]:
        for item in by_name.get(name, []):
            if item not in result and 'profile' in item:
                result[item] = rounded(item, n, m)
    return result
