"""Shared geometry, rig and lighting for the myAmgi vinyl figures."""
from math import copysign, cos, pi, sin

import bpy
from mathutils import Vector

TAU = 2*pi
WHITE = 'fffbf1'
CREAM = 'fff0d5'
ROSE = 'ff8392'
INK = '341e36'
GOLD = 'ffac14'
RED = 'f34459'
MATS = {}
RIG = {}


def rgb(color):
    def linear(s):
        v = int(s, 16) / 255
        return v / 12.92 if v < .04045 else ((v + .055) / 1.055) ** 2.4
    return tuple(linear(color[i:i+2]) for i in (0, 2, 4)) + (1,)


def mat(color, finish='vinyl'):
    if not isinstance(color, str):
        return color
    key = (color, finish)
    if key not in MATS:
        m = bpy.data.materials.new(name=finish + ' #' + color)
        m.diffuse_color = rgb(color)
        m.use_nodes = True
        sock = m.node_tree.nodes['Principled BSDF'].inputs
        sock['Base Color'].default_value = rgb(color)
        sock['Roughness'].default_value = {'glass': .19, 'satin': .34, 'metal': .26, 'ink': .66}.get(finish, .48)
        sock['Specular IOR Level'].default_value = .09 if finish in ('ink','glass') else .31
        if finish == 'metal':
            sock['Metallic'].default_value = .33
            sock['Coat Weight'].default_value = .18
        if finish == 'light':
            sock['Emission Color'].default_value = rgb(color)
            sock['Emission Strength'].default_value = 1.4
        MATS[key] = m
    return MATS[key]


def obj(label, data, parent, pos, rot=(0,0,0)):
    o = bpy.data.objects.new(label, data)
    bpy.context.collection.objects.link(o)
    o.parent = parent
    o.location = pos
    o.rotation_euler = rot
    return o


def joint(name, parent, pos, rot=(0,0,0)):
    b = obj(name, None, parent, pos, rot)
    b.empty_display_size = .1
    RIG[name] = b
    return b


def surface(label, parent, origin, verts, faces, color, rot=(0,0,0), smooth=True):
    geo = bpy.data.meshes.new(label)
    geo.from_pydata(verts, [], faces)
    geo.update()
    geo.materials.append(mat(color))
    if smooth:
        for poly in geo.polygons:
            poly.use_smooth = True
    return obj(label, geo, parent, origin, rot)


def ball(name, parent, pos, size, color, rot=(0,0,0), power=1, taper=0, n=32):
    # Rounded vinyl forms. A power below one widens the cheeks and softens the crown.
    sx, sy, sz = size
    m = n // 2
    vs = [(0,0,-sz)]
    for j in range(1,m):
        a = pi * (j/m - .5)
        z = copysign(abs(sin(a)) ** power, sin(a))
        r = cos(a) ** power * (1 - z * taper)
        vs += [(sx*r*cos(TAU*i/n), sy*r*sin(TAU*i/n), sz*z) for i in range(n)]
    vs.append((0,0,sz))
    fs = []
    for i in range(n):
        ni = (i+1) % n
        fs.append((0,ni+1,i+1))
        for j in range(m-2):
            a,b = 1+j*n+i,1+j*n+ni
            fs.append((a,b,b+n,a+n))
        fs.append((len(vs)-1,1+(m-2)*n+i,1+(m-2)*n+ni))
    form = surface(name,parent,pos,vs,fs,color,rot)
    form['profile'] = [*size, float(power), float(taper)]
    return form


def curve(name, parent, coords, width, color, ends=True):
    cu = bpy.data.curves.new(name,'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = width
    cu.bevel_resolution = 4
    cu.resolution_u = 12
    s = cu.splines.new('BEZIER')
    s.bezier_points.add(len(coords)-1)
    for p, v in zip(s.bezier_points, coords):
        p.co = v
        p.handle_left_type = p.handle_right_type = 'AUTO'
    cu.materials.append(mat(color))
    if ends:
        for v in (coords[0],coords[-1]):
            ball(name+'.cap',parent,v,(width,)*3,color,n=16)
    return obj(name,cu,parent,(0,0,0))


def bevel(o, radius):
    b = o.modifiers.new('Soft edges','BEVEL')
    b.width, b.segments = radius, 5
    o.modifiers.new('Studio normals','WEIGHTED_NORMAL')
    return o


def shape(name, parent, pos, outline, depth, radius, color, rot=(0,0,0)):
    # Cross section in the XZ plane, counterclockwise when seen from the front.
    n = len(outline)
    vs = [(x,y,z) for y in (-depth/2,depth/2) for x,z in outline]
    fs = [tuple(range(n)), tuple(reversed(range(n,2*n)))]
    fs.extend(((i+1)%n,i,i+n,(i+1)%n+n) for i in range(n))
    return bevel(surface(name,parent,pos,vs,fs,color,rot,False),radius)


def star(parent, pos, r, color=GOLD, rot=(0,0,0)):
    points = []
    for i in range(10):
        a = pi/2+i*pi/5
        k = r * (1 if i%2 == 0 else .60)
        points.append((k*cos(a),k*sin(a)))
    return shape('Wishing star',parent,pos,points,.50*r,.21*r,mat(color,'metal'),rot)


def flower(parent, pos, r, petal='ffffff', center='ffb41b', rot=(0,0,0)):
    stem = obj('Daisy',None,parent,pos,rot)
    for i in range(5):
        a = TAU*i/5
        ball('Petal',stem,(r*.56*sin(a),0,r*.56*cos(a)),(r*.39,r*.24,r*.51),petal,(0,a,0))
    ball('Pollen',stem,(0,-.19*r,0),(.38*r,.29*r,.38*r),mat(center,'satin'))


def leaf(parent,pos,length,angle,color):
    return ball('Leaf',parent,pos,(length*.51,length*.23,length),color,
                (.1,angle,0),taper=.27)


def crown(parent, pos):
    h=joint('Tiara',parent,pos,(.05,.24,.12))
    outline=[(-.255,0),(.255,0),(.34,.335),(.145,.20),(0,.42),(-.145,.20),(-.34,.335)]
    shape('Crown',h,(0,0,0),outline,.205,.045,mat('ffb313','metal'))
    for x,z in [(-.325,.32),(0,.4),(.325,.32)]:
        ball('Crown pearl',h,(x,0,z),(.066,)*3,mat('ffce49','metal'))
    ball('Heart gem',h,(0,-.104,.16),(.081,.045,.09),mat('ff416e','satin'))
    ball('Gem glint',h,(-.021,-.147,.188),(.014,)*3,mat('fffce4','light'),n=16)


def camera(height, scale, angle=.155):
    cam = obj('Portrait',bpy.data.cameras.new('Ortho'),None,(0,-12,height+12*angle))
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = scale
    cam.rotation_euler = (Vector((0,0,height))-cam.location).to_track_quat('-Z','Y').to_euler()
    bpy.context.scene.camera = cam


def area(label, pos, power, size, color, aim=(0,0,1.36)):
    light = bpy.data.lights.new(label,'AREA')
    light.energy = power
    light.shape = 'DISK'
    light.size = size
    light.color = color
    o = obj(label,light,None,pos)
    o.rotation_euler = (Vector(aim)-o.location).to_track_quat('-Z','Y').to_euler()


def lights():
    area('Peach key',(-3.6,-4.5,6.4),510,3.6,(1,.91,.80))
    area('Sky fill',(4,-3,3.35),121,3.45,(.72,.83,1))
    area('Honey rim',(1.7,2.3,4.3),520,2.48,(1,.86,.66))
    area('Floor bounce',(-1,-3,-1.3),41,3.5,(1,.74,.76))


def body(fur, bib=CREAM):
    root = joint('Body',None,(0,0,.12),(0,0,-.26))
    ball('Body',root,(0,0,.55),(.68,.575,.58),fur,taper=.10,n=64)
    ball('Belly',root,(0,-.25,.52),(.53,.401,.454),bib,n=48)
    return root


def glass_eye(eye):
    ball('Chocolate eye',eye,(0,0,0),(.106,.066,.136),mat('221727','glass'),n=48)
    ball('Catchlight',eye,(-.032,-.06,.05),(.033,.012,.033),mat('fffaff','light'),n=24)
    ball('Twinkle',eye,(.039,-.058,-.036),(.014,.012,.014),mat('ffeee7','light'),n=20)


def padded_foot(root, s, paw, dino=False):
    leg = joint('Foot'+str(s),root,(s*.464,-.402,.207),(-.318,s*.34,s*.14))
    ball('Foot',leg,(0,0,0),(.246,.254,.285),paw)
    ball('Pad',leg,(0,-.231,-.043),(.113,.042,.093),'ff98a1' if not dino else CREAM)
    for i in [-1,0,1]:
        ball('Bean',leg,(.082*i,-.226,.09-.026*abs(i)),(.037,.032,.041),'ffa8a3' if not dino else CREAM,n=20)
