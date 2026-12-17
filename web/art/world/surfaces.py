"""원본 조형식으로 겹친 무늬와 볼을 한 표면으로 다시 짠다. 좌표계는 각 관절 기준."""
from math import pi, sin

import numpy as np
from mathutils import Vector


def rings(counts):
    """극점으로 갈수록 짧아지는 둘레에 맞춰 정점 수를 줄이고 인접한 고리를 잇는다."""
    rows, angles, triangles = [], [], []
    for row, n in enumerate(counts):
        start = len(rows)
        rows.extend([row]*n)
        angles.extend(2*pi*np.arange(n)/n)
        if row == 0:
            continue
        m = counts[row-1]
        i = j = 0
        while i < m or j < n:
            a, b = start-m + i % m, start + j % n
            if (j+1)*m <= (i+1)*n:
                if n > 1:
                    triangles.append((a, b, start + (j+1) % n))
                j += 1
            else:
                if m > 1:
                    triangles.append((a, b, start-m + (i+1) % m))
                i += 1
    return np.asarray(rows), np.asarray(angles), triangles


def latitude(n, m):
    counts = [max(6, round(n*sin(pi*i/m)**.8/2)*2) for i in range(1, m)]
    rows, a, faces = rings([1, *counts, 1])
    t = rows*pi/m
    rays = np.column_stack([np.sin(t)*np.cos(a), np.sin(t)*np.sin(a), np.cos(t)])
    return rows, rays, faces


def surface(p, normals, faces, uv, materials=None):
    """mesh.combine에서 사용할 관절 기준 정점, 면별 재질 번호와 모서리별 UV."""
    if not (np.isfinite(p).all() and np.isfinite(normals).all() and np.all(np.linalg.norm(normals, axis=1) > 0)):
        raise ValueError('좌표 또는 법선을 확인하세요.')
    vertices = [(Vector(x), Vector(n).normalized()) for x, n in zip(p, normals)]
    polygons = [(f, 0 if materials is None else int(materials[i])) for i, f in enumerate(faces)]
    return vertices, polygons, uv


def hemispheres(rays, faces):
    x, y, z = rays[np.asarray(faces)].transpose(2, 0, 1)
    # 적도를 걸치는 삼각형은 세 꼭짓점 모두 같은 쪽에서 투영해야 접히지 않는다.
    side = np.where(y.sum(axis=1, keepdims=True) > 0, 1, -1)
    k = 1/np.sqrt(1+side*y)
    return np.stack([-side*(2+x*k), z*k], axis=2).tolist()


def gradient(field, p):
    return np.column_stack([field(p+d)-field(p-d) for d in np.eye(p.shape[1])*.0001])


def smooth_min(a, b, radius):
    return np.minimum(a, b) - np.maximum(radius-np.abs(a-b), 0)**2/(4*radius)


def union(fields, radius):
    def combined(p):
        d = fields[0](p)
        for field in fields[1:]:
            d = smooth_min(d, field(p), radius)
        return d
    return combined


def ball(item):
    rx, ry, rz, power, taper = item['profile']
    origin, rotation = np.array(item.location), np.array(item.rotation_euler.to_matrix())

    def field(p):
        x, y, z = ((p-origin) @ rotation / (rx, ry, rz)).T
        radial = np.hypot(x, y)/np.maximum(1-taper*z, .01)
        return ((radial**(2/power) + abs(z)**(2/power))**(power/2)-1)*min(rx, ry, rz)
    return field


def root(f, low, high):
    """각 광선에서 경계를 동시에 찾는다. 안쪽은 음수, 바깥쪽은 양수다."""
    for _ in range(20):
        mid = (low+high)*.5
        inside = f(mid) < 0
        low, high = np.where(inside, mid, low), np.where(inside, high, mid)
    return (low+high)*.5


def project(field, origin, rays, start=0):
    radius = root(lambda r: field(origin+r[:, None]*rays), np.broadcast_to(start, len(rays)), 2.5)
    return origin+radius[:, None]*rays


def rounded(item, n, m):
    rx, ry, rz, power, taper = item['profile']
    _, rays, faces = latitude(n, m)
    x, y, z = rays.T
    height = np.sign(z)*abs(z)**power
    width = np.maximum(1-z*z, 1e-20)**((power-1)*.5) * (1-height*taper)
    p = np.column_stack((rx*x*width, ry*y*width, rz*height))
    p = p @ np.array(item.rotation_euler.to_matrix()).T + np.array(item.location)
    return surface(p, gradient(ball(item), p), faces, hemispheres(rays, faces))


def sweep_field(tube):
    """원본의 원형 단면을 따라 꼬리 안팎을 구분한다."""
    rings = np.array([v.co[:] for v in tube.data.vertices]).reshape(-1, 32, 3)
    line = rings.mean(axis=1)
    radii = np.linalg.norm(rings[:, 0]-line, axis=1)
    steps = np.diff(line, axis=0)
    inverse = steps/np.sum(steps**2, axis=1)[:, None]

    def field(p):
        delta = p[:, None, :]-line[:-1]
        t = np.clip(np.sum(delta*inverse, axis=2), 0, 1)
        distance = np.linalg.norm(delta-t[:, :, None]*steps, axis=2)
        near = np.arange(len(p)), distance.argmin(axis=1)
        return distance[near]-(radii[:-1]+np.diff(radii)*t)[near]
    return field


def locks(items):
    # 솜털이 빛에 뭉개지지 않게 세로 간격을 벌리고 끝을 둥글게 다듬는다.
    center = np.mean([item.location.z for item in items])
    for item in items:
        item.location.z += (item.location.z-center)*.103
        item['profile'][2] *= .815
    return union([ball(item) for item in items], .019)


def smooth_normals(normals, faces, iterations):
    # 1단계 이웃을 섞어 볼과 눈두덩, 손목의 얕은 골에 반사광이 집중되지 않게 한다.
    src, dst = np.asarray(faces).ravel(), np.roll(faces, 1, axis=1).ravel()
    for _ in range(iterations):
        normals /= np.linalg.norm(normals, axis=1)[:, None]
        total = np.zeros_like(normals)
        np.add.at(total, src, normals[dst])
        normals = total + 3*normals
    return normals


def lobes(items, center, radius, n, m, *, oriented=False, smooth=7):
    """같은 색 조각을 부드럽게 합친 뒤 한 번만 삼각분할하고 합성 곡면에서 법선을 구한다."""
    _, rays, faces = latitude(n, m)
    direction = rays
    if oriented:
        # 앞지느러미는 긴 축에 맞춰 끝 쪽을 더 촘촘히 훑는다.
        direction = (rays*(1, 1, 2.4)) @ np.array(items[0].rotation_euler.to_matrix()).T
        direction /= np.linalg.norm(direction, axis=1)[:, None]
    pouches = items[0].name == 'Muzzle'
    wool = items[0].name.startswith('Wool curl')
    fringe = items[0].name == 'Fringe'
    curls = any(item.name.startswith('Side curl') for item in items)
    if fringe:
        # 같은 색 앞머리의 골이 사라지지 않게 중앙 쪽 폭을 조금 좁힌다.
        for item in items:
            item['profile'][0] *= .89 if abs(item.location.x) > .4 else .78
            item.location.x *= 1.035
    if curls:
        direction = rays[:, [2, 0, 1]]*(1.72, 1, 1)
        field = union([ball(items[0]), locks(items[1:])], radius)
    else:
        field = union([ball(item) if 'profile' in item else sweep_field(item) for item in items], radius)
    if wool:
        direction = rays*(2.25, 1.4, 1)
    if fringe:
        direction = rays[:, [2, 0, 1]]*(3.1, 1, 1)
        direction[:, 2] -= .46*rays[:, 2]**2
    if pouches:
        direction = rays*(3.2, 1, 1)
        direction[:, 1] += 1.23*rays[:, 0]**2
    fin = items[0].name == 'Seal tail'
    if fin:
        direction = rays*(1.45, .58, 1.15)
        direction[:, 2] += .36*direction[:, 0]
    p = project(field, np.array(center), direction)
    if fin or pouches or wool or curls or fringe:
        src, dst = np.asarray(faces).ravel(), np.roll(faces, 1, axis=1).ravel()
        # 지느러미와 볼주머니 사이가 오목해 길어진 삼각형을 원본 곡면을 따라 고르게 편다.
        count = np.bincount(src)[:, None]
        for _ in range(5 if curls or fringe else 18):
            total = np.zeros_like(p)
            np.add.at(total, src, p[dst])
            p = .35*p+.65*total/count
            n = gradient(field, p)
            p -= field(p)[:, None]*n/np.maximum(np.linalg.norm(n, axis=1)[:, None], 1e-7)
    normals = smooth_normals(gradient(field, p), faces, smooth)
    return surface(p, normals, faces, hemispheres(rays, faces))


def disk(n, m, outline=None, aligned=False):
    rows, angle, faces = rings([1, *[max(8, round(n*(i/m)**.75/2)*2) for i in range(1, m+1)], n])

    def direction(a):
        return np.column_stack((np.cos(a), np.sin(a)))

    if outline:
        # 폭이 좁은 부위에도 둘레의 길이에 비례해 정점을 배분한다.
        # 좌우 대칭인 무늬는 눈 사이로 오목하게 들어가는 중심선에서 시작한다.
        samples = np.linspace(0, 2*pi, 513) + (pi/2 if aligned else 0)
        points = outline(direction(samples))
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
        angle = np.interp(angle, arc*2*pi/arc[-1], samples)
    d = direction(angle)
    uv = (d*rows[:, None]/(m+1))[np.asarray(faces)].tolist()
    return np.minimum(rows/m, 1.), d, faces, uv


def inlay(item):
    cx, cz, w, h, turn, _, _, taper = item['inlay']
    c, s = np.cos(turn), np.sin(turn)

    def field(p):
        x, z = (p-(cx, cz)).T
        v = (z*c+x*s)/h
        u = (x*c-z*s)/(w*np.maximum(.01, 1-v*taper))
        return (np.hypot(u, v)-1)*min(w, h)
    return field


def mask(head, items, z, depth, n=76, m=9, *, x=0, rim=.01):
    field = union([inlay(item) for item in items], .045)
    rx, ry, rz, power, taper = head['profile']

    def front(p):
        x, h = p.T
        r = np.maximum(0, 1-abs(h/rz)**(2/power))**(power/2) * (1-h/rz*taper)
        # 교차부는 같은 높이와 기울기를 공유하고, 색 경계에서만 가장자리를 둥글린다.
        t = np.clip(-field(p)/.18, 0, 1)
        return -ry*np.sqrt(np.maximum(0, r*r-(x/rx)**2))-rim-(depth-rim)*t*(2-t)

    origin = np.array([x, z])

    def outline(d):
        distance = root(lambda t: field(origin+t[:, None]*d), np.zeros(len(d)), 1.2)
        return d*distance[:, None]

    r, d, faces, uv = disk(n, m, outline, len(items) > 1)
    xz = origin + r[:, None]*outline(d)
    p = np.column_stack([xz[:, 0], front(xz), xz[:, 1]])
    normals = np.insert(gradient(front, xz)/.0002, 1, -1, axis=1)
    normal = gradient(ball(head), p)
    normal /= np.linalg.norm(normal, axis=1)[:, None]
    p += normal*np.clip(np.abs(normal[:, 0:1])-.65, 0, .35)*.052
    p[-n:] -= normal[-n:]*(rim+.045)
    return surface(p, normals, faces, uv)


def cap(head, items, origin, radius, n, m, axis=None):
    """볼에서 턱까지 한 번에 펴고 머리와 만나는 등고선에 테두리를 맞춘다."""
    base = ball(head)
    solids = [ball(item) for item in items if 'profile' in item]
    markings = [inlay(item) for item in items if 'inlay' in item]
    if markings:
        # 턱에서 콧등으로 이어지는 무늬는 얼굴에 붙이고 주둥이와 함께 한 겹으로 굽는다.
        marking = markings[0]

        def layer(p):
            return np.maximum.reduce([marking(p[:, [0, 2]]), base(p)-.023, p[:, 1]+.08])
        solids.append(layer)
    field = union(solids, radius)
    origin = np.array(origin)

    rotation = None if axis is None else np.array(Vector((0, -1, 0)).rotation_difference(axis).to_matrix())

    def direction(t, d):
        rays = np.column_stack([d[:, 0]*np.sin(t), -np.cos(t), d[:, 1]*np.sin(t)])
        return rays if rotation is None else rays @ rotation.T

    def contour(d):
        return root(lambda t: field(project(base, origin, direction(t, d))), np.zeros(len(d)), pi)

    r, d, faces, uv = disk(n, m, lambda a: project(base, origin, direction(contour(a), a)), items[0].name == 'Chin')
    rays = direction(contour(d)*r, d)
    skin = project(base, origin, rays)
    p = project(field, origin, rays, np.linalg.norm(skin-origin, axis=1)-.001)
    normals = gradient(field, p)
    if markings:
        normals[-2*n:] = gradient(base, p[-2*n:])
    if axis is not None and markings:
        back = gradient(base, p)
        normals += back*np.clip((r-.72)*3.6, 0, 1)[:, None]
        tri = np.array(faces)
        for i in range(2):
            total = np.zeros_like(normals)
            np.add.at(total, tri.ravel(), normals[np.roll(tri, 1, axis=1).ravel()])
            normals = total+4*normals
            normals /= np.linalg.norm(normals, axis=1)[:, None]
    if len(items) == 1:
        normals += gradient(base, p)*np.clip((r-.5)*1.8, 0, 1)[:, None]
    p[-2*n:-n] += rays[-2*n:-n]*.006
    p[-n:] -= rays[-n:]*.04
    return surface(p, normals, faces, uv)


def fleece(items, head, mane):
    """한 바퀴 이어진 갈기와 양털의 골은 살리고, 안쪽의 겹친 틈을 없앤다."""
    centers = np.array([tuple(item.location) for item in items])
    middle = centers.mean(axis=0)
    rx, _, rz = centers.std(axis=0)*np.sqrt(2)
    width, depth, height = np.mean([item['profile'][:3] for item in items], axis=0)
    n, m = len(items)*(10 if not mane else 8), 16
    theta, angle = (np.arange(n)*2*pi/n).repeat(m), np.tile(np.arange(m)*2*pi/m+pi, n)
    radial = np.column_stack([rx*np.sin(theta), np.zeros(len(theta)), rz*np.cos(theta)])
    length = np.linalg.norm(radial, axis=1)
    centers = middle+radial
    field = union([ball(item) for item in items], .043)

    def skin(a, stride=1):
        rays = radial[::stride]/length[::stride, None]*np.cos(a)[:, None]
        rays[:, 1] = np.sin(a)*2*depth/(width+height)
        limit = np.minimum(.85, length[::stride]/np.maximum(.01, -np.cos(a)))
        center = centers[::stride]
        radius = root(lambda t: field(center+t[:, None]*rays), np.zeros(len(a)), limit)
        return center+radius[:, None]*rays

    if head:
        # 볼을 두르는 안쪽 가장자리까지 단면을 연장해 양쪽 경계에 한 줄씩 배분한다.
        face = ball(head)
        front, back = [root(lambda t: face(skin(pi+sign*t, m)), np.zeros(n), pi) for sign in (1, -1)]
        a = np.linspace(0, pi, m//2+1)

        def arc(at):
            return np.where(a <= 3*pi/8, at[:, None]*a/(3*pi/8),
                            pi-(pi-at[:, None])*(pi-a)/(5*pi/8))
        angle = np.column_stack([pi+arc(front)[:, :-1], 3*pi-arc(back)[:, :0:-1]]).ravel()
    p = skin(angle)
    normals = gradient(field, p)
    if head and mane:
        # 앞발을 힘껏 들 때 갈기 아래쪽이 손등을 덮지 않도록 목 쪽으로 쓸어 올린다.
        w = np.clip((-p[:, 2]-.33)/.51, 0, 1)
        p[:, 1] += .162*w*w*(3-2*w)
        normals[:, 2] += (.162/.51)*6*w*(1-w)*normals[:, 1]
    faces, uv = [], []
    for i in range(n):
        for j in range(m):
            corners = ((i, j), (i+1, j), (i+1, j+1), (i, j+1))
            for indices in ((0, 1, 2), (0, 2, 3)):
                points = [corners[k] for k in indices]
                faces.append(tuple((x % n)*m+y % m for x, y in points))
                uv.append([(x*(rx+rz)/n, y*(width+depth)/m) for x, y in points])
    return surface(p, normals, faces, uv)


def sleeve(paw, stripe):
    """팔의 둥근 둘레를 따라 줄무늬가 감기도록 펼친다."""
    rx, ry, rz = paw['profile'][:3]
    rotation = np.array(paw.rotation_euler.to_matrix())
    r, d, faces, uv = disk(24, 4)
    u, v = (r[:, None]*d).T
    height = ((np.array(stripe.location-paw.location) @ rotation)[2] + .036*v)/rz
    a = np.copysign(.85, stripe.location.x) + .75*u
    xy = np.sqrt(1-height**2)
    normal = np.column_stack([xy*np.sin(a), -xy*np.cos(a), height])
    p = (normal*(rx, ry, rz)) @ rotation.T + np.array(paw.location)
    normals = (normal/(rx, ry, rz)) @ rotation.T
    offset = .011+.006*(1-r*r)
    offset[-24:] = -.025
    p += (normal @ rotation.T)*offset[:, None]
    return surface(p, normals, faces, uv)


def panel(shell, inset, n, m, *, shoulder=None, neck=None, curls=(), cuff=(), ruff=(), pink=None,
          diagonal=False):
    """색이 바뀌는 경계선을 먼저 찾고 양쪽을 같은 고리에 연결한다."""
    a, b = ball(shell), ball(inset)
    if ruff:
        a = union([a, *map(ball, ruff)], .038)
    if shoulder:
        a = union([a, ball(shoulder)], .072)
    if cuff:
        a = union([a, *map(ball, cuff)], .045)
        n, m = 34, 19
    if neck:
        a = union([a, ball(neck)], .115)
        a = union([a, locks(curls)], .042)
        n, m = 56, 34
    if shell.name.startswith('Ear') and shell['profile'][4] > .1:
        n, m = 34, 18
    origin = np.array(shell.location)*.3 + np.array(inset.location)*.7
    radii = np.array(shell['profile'][:3])
    if neck:
        # 긴 목에 솜털이 몰린 만큼 중심을 위로 옮기고 배의 경계를 향해 축을 기울인다.
        origin = np.array([0., -.041, .931])
        radii[2] = .608
        axis = np.array([0., -1., -.405])
    else:
        axis = (np.array(inset.location)-np.array(shell.location))/radii
    axis /= np.linalg.norm(axis)
    u = np.cross(axis, np.eye(3)[np.argmin(np.abs(axis))])
    u /= np.linalg.norm(u)
    v = np.cross(axis, u)

    split = round(m*(.29 if neck else .4))
    row, sphere, faces = latitude(n, m)
    angle = np.arctan2(sphere[:, 1], sphere[:, 0])
    if neck:
        angle += .22*np.sin(2*angle)
    across = np.outer(np.cos(angle), u) + np.outer(np.sin(angle), v)

    def direction(t):
        rays = np.outer(np.cos(t), axis) + across*np.sin(t[:, None])
        rays *= radii
        return rays/np.linalg.norm(rays, axis=1)[:, None]

    hoof = shell.name.startswith('Paw') and inset.name.startswith('Hoof')
    boundary = b
    if hoof:
        # 앞발의 끝에서는 두 원본 곡면이 다시 교차한다. 발굽 둘레를 손목에 수직으로 한 번만 자른다.
        wrist = np.array(shell.rotation_euler.to_matrix())[:, 2]

        def boundary(p):
            plane = (p-np.array(shell.location)) @ wrist + .124
            return smooth_min(b(p), plane, .044)

    rim = root(lambda t: boundary(project(a, origin, direction(t))), np.zeros(len(row)), pi)
    t = np.where(row <= split, rim*row/split, rim+(pi-rim)*(row-split)/(m-split))
    last = row[np.asarray(faces)].max(axis=1)
    front = (last <= split).astype(int)
    fields = [a, b]
    if pink:
        # 안감과 분홍색이 만나는 경계도 별도의 고리에 맞춘다.
        blush = ball(pink)
        mid = split-3
        other = root(lambda angle: blush(project(b, origin, direction(angle))), np.zeros(len(row)), rim)
        t = np.where(row > split, t, np.where(row <= mid, other*row/mid,
                     other+(rim-other)*(row-mid)/(split-mid)))
        front[last <= mid] = 2
        fields.append(blush)
    rays = direction(t)
    p = project(union(fields, .022 if hoof else .0001), origin, rays)
    if neck:
        src = np.asarray(faces).ravel()
        dst = np.roll(faces, 1, axis=1).ravel()
        count = np.bincount(src)[:, None]
        active = row[:, None] > split+1
        for _ in range(7):
            total = np.zeros_like(p)
            np.add.at(total, src, p[dst])
            p += active*np.clip((p[:, 2:]-.78)*3.4, 0, .72)*(total/count-p)
            normal = gradient(a, p)
            p -= np.where(active, a(p)[:, None], 0)*normal/np.linalg.norm(normal, axis=1)[:, None]
    normals = gradient(union(fields, .02), p)
    if cuff:
        normals = smooth_normals(normals, faces, 3)
    # 고리가 한쪽으로 몰리는 곳은 구의 위도 대신 실제 단면의 각도로 펼친다.
    chart = sphere[:, [0, 2, 1]]
    if shoulder or neck:
        chart = np.column_stack((np.cos(angle)*np.sin(t), np.cos(t), np.sin(angle)*np.sin(t)))
    if diagonal:
        # 큰 볼주머니 바로 아래의 강한 그늘과 손바닥을 피해 안쪽 사선으로 UV를 나눈다.
        x, y, z = rays.T
        side = np.sign(shell.location.x)
        chart = np.column_stack(((12*x+5*side*y)/13, (12*y-5*side*x)/13, z))
    return surface(p, normals, faces, hemispheres(chart, faces), front)


def brush(items):
    """두 색이 만나는 고리를 하나만 두고 양쪽에서 같은 위치와 법선을 쓴다."""
    lower, upper = items

    def profile(item, z):
        _, _, rz, _, taper = item['profile']
        height = (z-item.location.z)/rz
        return np.sqrt(np.maximum(0, 1-height**2))*(1-taper*height)

    bottom = lower.location.z-lower['profile'][2]
    top = upper.location.z+upper['profile'][2]
    split = root(lambda z: upper['profile'][0]*profile(upper, z)-lower['profile'][0]*profile(lower, z),
                 .63, .99)
    mid = (bottom+top)*.5
    angle = np.arccos((split-mid)/(top-mid))
    t = np.r_[np.linspace(0, angle, 9), np.linspace(angle, pi, 13)[1:]]
    counts = [1, *[max(6, round(12*sin(v))*2) for v in t[1:-1]], 1]
    row, a, faces = rings(counts)
    z = mid+(top-mid)*np.cos(t[row])

    def points(item):
        rx, ry = item['profile'][:2]
        r = profile(item, z)
        return np.column_stack((rx*np.cos(a)*r, ry*np.sin(a)*r+item.location.y, z))

    p = np.where((row < 8)[:, None], points(upper), points(lower))
    normals = gradient(union([ball(lower), ball(upper)], .06), p)
    material = row[np.asarray(faces)].max(axis=1) <= 8
    # 몸에서 비치는 그늘을 한 장에 담고, 맞닿은 곳의 반대편에서만 UV를 가른다.
    tri = np.asarray(faces)
    u = a[tri]
    u += np.where((np.ptp(u, axis=1) > pi)[:, None] & (u < pi), 2*pi, 0)
    v = t[row[tri]]
    uv = np.stack([(u-pi)*np.maximum(np.sin(v), 0)**.6, v*1.8], axis=2)
    return surface(p, normals, faces, uv.tolist(), material)


def mane(items):
    """나란한 세 가닥은 단면마다 바깥쪽 호만 잇고, 맞닿는 모서리에서 색을 바꾼다."""
    def strand(item):
        return np.array([v.co[:] for v in item.data.vertices]).reshape(-1, 32, 3)[::2]

    a, b, c = map(strand, items)
    middle = b.mean(axis=1)
    u, v = b[:, 0]-middle, b[:, 8]-middle
    radius = np.linalg.norm(u, axis=1)
    offset = (a-c).mean(axis=1)/2
    gap = np.clip(np.sum(offset*u, axis=1)/(2*radius**2), .16, .74)
    arc = np.arccos(-gap)
    angles = np.concatenate([np.linspace(start, end, n, endpoint=False).T for start, end, n in [
        (-arc, arc, 11), (pi-arc, arc, 2), (pi-arc, pi+arc, 11), (2*pi-arc, pi+arc, 2)]], axis=1)
    slots = np.repeat([0, 1, 2, 1], [11, 2, 11, 2])
    m, n = angles.shape
    x = np.cos(angles)+2*gap[:, None]*(1-slots)
    p = middle[:, None] + x[:, :, None]*u[:, None] + np.sin(angles)[:, :, None]*v[:, None]
    # 귀 뒤에서 시작하는 단면은 털 아래로 둥글게 넣는다.
    p[0] = middle[0] + .07*(p[0]-middle[0]) + (-.065, 0, -.062)
    p[1] = middle[1] + .84*(p[1]-middle[1])
    normals = np.cross(np.roll(p, -1, axis=1)-np.roll(p, 1, axis=1), np.gradient(p, axis=0))
    faces, uv, colors = [], [], []
    for i in range(m-1):
        for j in range(n):
            k = (j+5) % n
            corners = [(i, k), (i, k+1), (i+1, k+1), (i+1, k)]
            faces.append(tuple(row*n+col % n for row, col in corners))
            uv.append([(row/m, col/n) for row, col in [(i, j), (i, j+1), (i+1, j+1), (i+1, j)]])
            colors.append(slots[k])
    for row in (0, m-1):
        rim = range(n) if row else range(n-1, -1, -1)
        faces.append(tuple(row*n+j for j in rim))
        uv.append([(1.3+.4*row/m+.1*np.cos(2*pi*j/n), .1*np.sin(2*pi*j/n)) for j in rim])
        colors.append(1)
    return surface(p.reshape(-1, 3), normals.reshape(-1, 3), faces, uv, colors)


def unfold(item):
    """꼬리가 말리는 안쪽에서 단면이 앞뒤로 뒤집히지 않게 간격을 고른다."""
    p = np.array([v.co[:] for v in item.data.vertices]).reshape(-1, 32, 3)
    if item.name in ('Ringed tail', 'Striped brush'):
        for _ in range(24):
            p[-20:-1] += .25*(p[-19:]+p[-21:-2]-2*p[-20:-1])
    step = np.diff(p.mean(axis=1), axis=0)
    length = np.linalg.norm(step, axis=1)
    tangent = (step/length[:, None])[:, None]
    start = p.copy()
    for i in range(120):
        if i < 60:
            shift = p-start
            p += .12*(np.roll(shift, 1, axis=1)+np.roll(shift, -1, axis=1)-2*shift)
            p[1:-1] += .18*(shift[2:]+shift[:-2]-2*shift[1:-1])
        gap = np.sum(np.diff(p, axis=0)*tangent, axis=2)
        move = .48*tangent*np.maximum(.24*length[:, None]-gap, 0)[:, :, None]
        p[1:] += move
        p[:-1] -= move
        p -= (p-start).mean(axis=1, keepdims=True)
        p[-1] = start[-1]
    item.data.vertices.foreach_set('co', p.astype(np.float32).ravel())
    item.data.update()
