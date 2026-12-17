"""Thin regular rings in the original sculpt. Keep the original surface normals."""
from math import cos, pi, sin, sqrt

import bpy
from mathutils.bvhtree import BVHTree

from export import select
from studio import obj


# Azimuth and latitude counts are higher on the outline and face.
DENSITY = {
    'Cheeks': (42, 24), 'Body': (18, 10), 'Belly': (18, 10),
    'Muzzle': (26, 16), 'Chocolate eye': (20, 12), 'Catchlight': (12, 6),
    'Twinkle': (10, 6), 'Foot': (28, 16), 'Paw': (18, 10),
    'Tuft': (16, 10), 'Horn': (16, 14), 'Pad': (16, 8),
    'Eye stripe': (30, 4), 'Brow': (28, 4),
    'Rosy cheeks': (24, 3), 'Temple scale': (16, 3),
    'Lower fold': (24, 10), 'Fold': (24, 8), 'Scarf fringe': (10, 10),
    'Quill': (14, 11), 'Covert': (12, 7), 'Crown pearl': (20, 10),
    'Wing pin': (6, 4), 'Bean': (10, 6), 'Nostril': (12, 6),
    'Heart gem': (18, 10), 'Lid arc': (6, 5), 'Silk loop': (22, 12),
    'Band': (32, 10), 'Piping': (32, 8), 'Beret': (34, 16), 'Knot': (16, 10),
    'Full cheek pouch': (24, 14), 'Eye hill': (26, 14), 'Cream cheek': (24, 14),
    'White bib': (24, 14), 'Snow mask': (26, 16),
    'Velvet ear': (20, 14), 'Inner ear': (16, 12), 'Spaniel ear': (20, 14),
    'Teddy ear': (20, 12), 'Panda patch': (26, 5),
    'Webbed foot': (24, 14), 'Slipper': (20, 12), 'Hoof': (18, 12),
    'Dapple': (22, 4), 'Facial disc': (26, 6), 'Eye mask': (22, 5),
    'Brush': (20, 12), 'Snow tip': (18, 12), 'Tangerine': (20, 12),
    'Curl': (16, 38), 'Plume': (20, 32), 'Tail blaze': (16, 18), 'Ringed tail': (16, 21),
    'Corkscrew': (10, 35), 'Striped brush': (16, 21), 'Rainbow tail': (14, 18), 'Tiger tail': (14, 22),
    'Mane': (14, 14), 'Forelock': (16, 18),
    'Seal tail': (16, 15), 'Wag': (16, 18), 'River tail': (16, 19),
    'Bib': (32, 7), 'Cream chin': (30, 7), 'Chin': (28, 7),
    'Blush': (18, 10), 'Cheek pouch': (22, 12), 'Flipper': (18, 12),
}


def topology(item):
    mesh = item.data
    if item.type != 'MESH' or item.modifiers:
        return 'other'
    if len(mesh.vertices) == 625:
        return 'patch'
    if len(mesh.polygons[-1].vertices) == 32:
        return 'tube'
    return 'ball'


def density(item):
    name = item.name.partition('.')[0]
    form = topology(item)
    if form == 'patch':
        n, m = DENSITY.get(name, (16, 3))
        return n, min(m, 7)
    if form == 'tube':
        return DENSITY.get(name, (12, 10))
    if name in ('Rosy cheeks','Chin'):
        return (22, 10) if name == 'Rosy cheeks' else (26, 14)
    if name in DENSITY:
        return DENSITY[name]
    longest = max(item.dimensions)
    if longest > .72:
        return (20, 12)
    if longest > .38:
        return (14, 9)
    if longest > .19:
        return (12, 7)
    return (10, 6)


def rounded_curve(verts, count):
    """Continue a circular bevel into both caps, without intersecting spheres."""
    assert len(verts) % count == 0
    rings = [verts[i:i+count] for i in range(0, len(verts), count)]

    def cap(ring, inner):
        center = sum((p for p, _ in ring[1:]), ring[0][0].copy()) / count
        x, y = ring[0][0]-center, ring[1][0]-center
        axis = x.cross(y).normalized()
        if axis.dot(ring[0][0]-inner[0][0]) < 0:
            axis.negate()
        result = []
        for angle in (pi/6, pi/3, pi*.48):
            normals = [(p-center).normalized()*cos(angle) + axis*sin(angle) for p, _ in ring]
            result.append([(center + n*x.length, n) for n in normals])
        return result

    start = cap(rings[0], rings[1])
    end = cap(rings[-1], rings[-2])
    points = [v for row in start[::-1] + rings + end for v in row]
    faces = []
    for i in range(len(points)-count):
        j = i+1 if (i+1) % count else i+1-count
        faces.append((i, j, j+count, i+count))
    faces.extend([tuple(reversed(range(count))), tuple(range(len(points)-count, len(points)))])
    p, normal = points[0]
    reverse = (points[1][0]-p).cross(points[count][0]-p).dot(normal) < 0
    return points, [(face[::-1] if reverse else face, 0) for face in faces]


def sample(item, graph):
    """Return positions, normals, triangles/quads and their source material."""
    name = item.name.partition('.')[0]
    geo = item.evaluated_get(graph).data
    if item.type == 'CURVE' or item.modifiers:
        baked = item.evaluated_get(graph)
        geo = baked.to_mesh()
        try:
            verts = [(v.co.copy(), v.normal.copy()) for v in geo.vertices]
            if item.type == 'CURVE' and not item.data.splines[0].use_cyclic_u:
                return rounded_curve(verts, 4 + 2*item.data.bevel_resolution)
            faces = [(tuple(p.vertices), p.material_index) for p in geo.polygons]
            return verts, faces
        finally:
            baked.to_mesh_clear()

    size = len(geo.vertices)
    n, m = density(item)
    tube = topology(item) == 'tube'
    patch = topology(item) == 'patch'
    if tube:
        count, first, last = 32, 0, size//32-1
        rings = sorted({round(last*i/m) for i in range(m+1)} |
                       {i for i in range(1, last)
                        if geo.polygons[i*count].material_index != geo.polygons[(i-1)*count].material_index})
    elif patch:
        count, first, last = 48, 1, 12
        rings = [round(11*(i+1)/m) for i in range(m)] + [last]
    else:
        count = round(1 + sqrt(2*size-3))
        n, m = min(n, count), min(m, count//2)
        first, last = 1, count//2-2
        assert count*(last+1)+2 == size, (name, size)
        rings = [round((last+2)*i/m)-1 for i in range(1, m)]
    verts, faces = [], []
    for j, row in enumerate(rings):
        for i in range(n):
            a = i*count/n
            k, l = first + row*count + int(a), first + row*count + (int(a)+1) % count
            left, right = geo.vertices[k], geo.vertices[l]
            verts.append((left.co.lerp(right.co, a % 1), left.normal.lerp(right.normal, a % 1).normalized()))
            if j:
                u, v = (j-1)*n+i, (j-1)*n+(i+1) % n
                index = geo.polygons[rings[j-1]*count].material_index if tube else 0
                faces.append(((u, v, v+n, u+n), index))
    if tube:
        faces.extend([(tuple(reversed(range(n))), 0),
                      (tuple(range(len(verts)-n, len(verts))), geo.polygons[-1].material_index)])
    else:
        for end in ([0] if patch else [0, -1]):
            pole = geo.vertices[end]
            k = len(verts)
            verts.append((pole.co.copy(), pole.normal.copy()))
            for i in range(n):
                a, b = i, (i+1) % n
                offset = (len(rings)-1)*n
                faces.append(((k, b, a) if not end else (k, a+offset, b+offset), 0))
    if patch:
        faces = [(poly[::-1], index) for poly, index in faces]
    return verts, faces


def layout(item, verts, polygons):
    """Keep each rounded front continuous. Tubes have one seam down the back."""
    name = item.name.partition('.')[0]
    if name == 'Royal cape':
        # 안감, 겉감, 얇은 테두리를 서로 다른 영역에 펴서 주름의 겹침을 막는다.
        w, h = 41, 10
        rows = []
        for face, _ in polygons:
            parts = [(i%w, (i//w)%h, i//(w*h)) for i in face]
            if len({z for _,_,z in parts}) == 1:
                rows.append([(x*.08+z*5, y*.16) for x,y,z in parts])
            elif len({x for x,_,_ in parts}) == 1:
                rows.append([(y*.16, 3+x*.02+z*.04) for x,y,z in parts])
            else:
                rows.append([(x*.08, 5+y*.1+z*.04) for x,y,z in parts])
        return rows
    if item.modifiers:
        return [None]*len(polygons)
    if topology(item) == 'patch':
        n, m = density(item)
        def uv(i):
            if i == len(verts)-1:
                return (0, 0)
            r = (i//n+1) / m
            return (r*cos(2*pi*(i%n)/n), r*sin(2*pi*(i%n)/n))
        return [[uv(i) for i in face] for face, _ in polygons]
    if item.type == 'CURVE' or topology(item) == 'tube':
        n = 4 + 2*item.data.bevel_resolution if item.type == 'CURVE' else density(item)[0]
        center = [sum(verts[i+1:i+n], verts[i].copy()) / n for i in range(0, len(verts), n)]
        circumference = 2*pi*max((p-verts[i*n]).length for i, p in enumerate(center))
        arc = [0]
        for a, b in zip(center, center[1:]):
            arc.append(arc[-1] + (a-b).length)
        uvs = []
        for face, _ in polygons:
            if len(face) != 4:
                uvs.append([(.1*cos(2*pi*i/n), .1*sin(2*pi*i/n)) for i in face])
                continue
            u = [(i-n//4) % n for i in face]
            if max(u) == n-1 and min(u) == 0:
                u = [v or n for v in u]
            # 닫힌 선은 처음과 끝의 정점을 공유하고 UV만 한 바퀴 길이만큼 편다.
            rows = [i//n for i in face]
            if min(rows) == 0 and max(rows) == len(arc)-1:
                end = arc[-1] + (center[0]-center[-1]).length
                uvs.append([(v*circumference/n, arc[row] if row else end) for v, row in zip(u, rows)])
            else:
                uvs.append([(v*circumference/n, arc[row]) for v, row in zip(u, rows)])
        return uvs
    # 경도선이 만나는 극점 근처에서도 납작한 곡면에 비례해 섬이 찌그러지지 않게 한다.
    n, m = density(item)
    n = min(n, round(1 + sqrt(2*len(item.data.vertices)-3)))
    m = (len(verts)-2)//n + 1
    def ball(i):
        if i >= len(verts)-2:
            return (0, 0, 1 if i == len(verts)-1 else -1)
        lat = pi*((i//n + 1)/m - .5)
        lon = 2*pi*(i%n)/n
        return cos(lat)*cos(lon), cos(lat)*sin(lon), sin(lat)
    sphere = [ball(i) for i in range(len(verts))]
    uvs = []
    for face, _ in polygons:
        side = 1 if sum(sphere[i][1] for i in face) < 0 else -1
        coords = []
        for i in face:
            x, y, z = sphere[i]
            r = 1/sqrt(1+abs(y))
            coords.append((side*(2+x*r), z*r))
        uvs.append(coords)
    return uvs


def interior(points, objects):
    # Only solid surfaces moving on the very same bone may occlude each
    # other permanently. No pose can reveal the discarded triangles.
    for first, last, joint, tree in objects:
        if tree is None:
            continue
        hidden = set()
        for start, stop, other, _ in objects:
            if other != joint or start == first:
                continue
            for i in range(start, stop):
                nearest, normal, _, _ = tree.find_nearest(points[i])
                if normal.dot(points[i]-nearest) < -.007:
                    hidden.add(i)
        yield hidden


def combine(label, parts, *, low, layouts=None, palette=None, surfaces=None):
    """One draw per independently removable piece. Rigid weights preserve inset details."""
    verts, normals, faces, materials, slots, groups = [], [], [], [], [], {}
    charts, objects = [], []
    if low:
        parts = list(parts)
        for item, joint in parts[:]:
            if '.cap' in item.name:
                parts.remove((item, joint))
                bpy.data.objects.remove(item, do_unlink=True)
        for item, _ in parts:
            if item.type == 'CURVE':
                wing = item.name.startswith('Wing spar')
                if label == 'cape' and item.name.startswith(('Hem', 'Braid')):
                    # 원본이 이미 촘촘한 망토의 금실은 매듭 사이에 고리를 더 넣지 않는다.
                    item.data.resolution_u = 1
                else:
                    item.data.resolution_u = 11 if wing else 2 if len(item.data.splines[0].bezier_points) > 10 else 5
                item.data.bevel_resolution = 3 if wing else 1
            for mod in item.modifiers:
                if mod.type == 'BEVEL':
                    mod.segments = 5 if item.name.startswith(('Crown', 'Wing membrane')) else 3 if item.name.startswith(('Pointed ear','Folded ear')) else 2
    graph = bpy.context.evaluated_depsgraph_get()
    for item, joint in parts:
        rebuilt = surfaces is not None and item in surfaces
        if rebuilt and surfaces[item] is None:
            continue
        matrix = item.parent.matrix_world if rebuilt else item.matrix_world
        direction = matrix.to_3x3().inverted().transposed()
        flipped = matrix.determinant() < 0
        if rebuilt:
            points, polygons, uv = surfaces[item]
            charts.extend(uv)
        elif low:
            points, polygons = sample(item, graph)
            charts.extend(layout(item, [v for v, _ in points], polygons))
        else:
            source = item.evaluated_get(graph)
            mesh = source.to_mesh()
            points = [(v.co.copy(), v.normal.copy()) for v in mesh.vertices]
            polygons = [(tuple(p.vertices), p.material_index) for p in mesh.polygons]
            source.to_mesh_clear()
        offset = len(verts)
        for coord, normal in points:
            verts.append(matrix @ coord)
            normals.append((direction @ normal).normalized())
        groups.setdefault(joint, []).extend(range(offset, len(verts)))
        first = len(faces)
        for indices, slot in polygons:
            if flipped:
                indices = indices[::-1]
                if low and charts[len(faces)]:
                    charts[len(faces)].reverse()
            faces.append(tuple(offset+i for i in indices))
            material = item.data.materials[slot]
            if palette and item.name in palette:
                key = (material.name, palette[item.name][slot])
                if key not in palette:
                    copied = material.copy()
                    copied['other'] = palette[item.name][slot]
                    palette[key] = copied
                material = palette[key]
            if material not in materials:
                materials.append(material)
            slots.append(materials.index(material))
        if low:
            solid = item.name.partition('.')[0] in ('Cheeks', 'Body', 'Belly', 'Foot', 'Muzzle',
                                                   'Paw', 'Chocolate eye', 'Lower fold', 'Fold', 'Tuft')
            if rebuilt and item.name.startswith('Muzzle'):
                solid = False
            tree = BVHTree.FromPolygons(verts, faces[first:]) if solid else None
            objects.append((offset, len(verts), joint, tree))
    if low:
        covered = list(interior(verts, objects))
        keep = [i for i, poly in enumerate(faces) if not any(mask.issuperset(poly) for mask in covered)]
        faces, slots = [faces[i] for i in keep], [slots[i] for i in keep]
        layouts[label] = [charts[i] for i in keep]
    geo = bpy.data.meshes.new(label)
    geo.from_pydata(verts, [], faces)
    geo.update()
    for material in materials:
        geo.materials.append(material)
    geo.polygons.foreach_set('material_index', slots)
    for poly in geo.polygons:
        poly.use_smooth = True
    geo.normals_split_custom_set_from_vertices(normals)
    node = obj(label, geo, None, (0, 0, 0))
    for name, indices in groups.items():
        node.vertex_groups.new(name=name).add(indices, 1, 'REPLACE')
    for item, _ in parts:
        bpy.data.objects.remove(item, do_unlink=True)
    return node


def unwrap(nodes, layouts):
    select(*nodes)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=pi*.41, island_margin=.017, margin_method='ADD',
                             area_weight=.3, correct_aspect=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    for node in nodes:
        uv = node.data.uv_layers.active.data
        for poly, coords in zip(node.data.polygons, layouts[node.name]):
            if coords:
                for loop, point in zip(poly.loop_indices, coords):
                    uv[loop].uv = point
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', shape_method='AABB',
                            margin=.005, margin_method='FRACTION')
    bpy.ops.object.mode_set(mode='OBJECT')
