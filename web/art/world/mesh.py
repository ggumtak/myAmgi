"""Thin regular rings in the original sculpt. Keep the original surface normals."""
from math import cos, pi, sin, sqrt

import bpy
from mathutils.bvhtree import BVHTree

from export import select
from studio import obj


# Azimuth and latitude counts are higher on the outline and face.
DENSITY = {
    'Cheeks': (44, 26), 'Body': (18, 10), 'Belly': (20, 12),
    'Muzzle': (26, 16), 'Chocolate eye': (20, 12), 'Catchlight': (12, 6),
    'Twinkle': (10, 6), 'Foot': (20, 12), 'Paw': (18, 12),
    'Tuft': (16, 10), 'Horn': (16, 14), 'Pad': (16, 8),
    'Rosy cheeks': (22, 3), 'Temple scale': (16, 3),
    'Lower fold': (24, 10), 'Fold': (24, 8), 'Scarf fringe': (10, 10),
    'Quill': (8, 7), 'Covert': (8, 4), 'Crown pearl': (16, 8),
    'Wing pin': (6, 4), 'Bean': (10, 6), 'Nostril': (12, 6),
    'Heart gem': (14, 8),
}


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
            if item.type == 'CURVE':
                return rounded_curve(verts, 4 + 2*item.data.bevel_resolution)
            faces = [(tuple(p.vertices), p.material_index) for p in geo.polygons]
            return verts, faces
        finally:
            baked.to_mesh_clear()

    size = len(geo.vertices)
    n, m = DENSITY.get(name, (10, 6))
    tube = name in ('Horn', 'Scarf fringe', 'Quill')
    patch = name in ('Rosy cheeks', 'Temple scale')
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
    if item.modifiers:
        return [None]*len(polygons)
    if name in ('Rosy cheeks', 'Temple scale'):
        n = DENSITY[name][0]
        def uv(i):
            r = 1.35 if len(verts)-n-1 <= i < len(verts)-1 else 1.
            p = verts[i]-verts[-1]
            return (p.x*r, p.z*r)
        return [[uv(i) for i in face] for face, _ in polygons]
    if item.type == 'CURVE' or name in ('Horn', 'Scarf fringe', 'Quill'):
        n = 4 + 2*item.data.bevel_resolution if item.type == 'CURVE' else DENSITY[name][0]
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
            uvs.append([(v*circumference/n, arc[i//n]) for v, i in zip(u, face)])
        return uvs
    depth = max(abs(p.y) for p in verts)
    uvs = []
    for face, _ in polygons:
        side = 1 if sum(verts[i].y for i in face) < 0 else -1
        coords = []
        for i in face:
            p = verts[i]
            r = 1 - .32*abs(p.y)/depth
            coords.append((side*(2+p.x*r), p.z*r))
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


def combine(label, parts, *, low, layouts=None):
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
                item.data.resolution_u = 8 if wing else 5
                item.data.bevel_resolution = 2 if wing else 1
            for mod in item.modifiers:
                if mod.type == 'BEVEL':
                    mod.segments = 3 if item.name.startswith('Crown') else 1
    graph = bpy.context.evaluated_depsgraph_get()
    for item, joint in parts:
        matrix = item.matrix_world
        direction = matrix.to_3x3().inverted().transposed()
        flipped = matrix.determinant() < 0
        if low:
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
            if material not in materials:
                materials.append(material)
            slots.append(materials.index(material))
        if low:
            solid = item.name.partition('.')[0] in ('Cheeks', 'Body', 'Belly', 'Foot', 'Muzzle',
                                                   'Paw', 'Chocolate eye', 'Lower fold', 'Fold', 'Tuft')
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
