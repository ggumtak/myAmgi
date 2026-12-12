"""myAmgi character studio. Blender 4.3, Cycles. See README.md in this folder."""
import argparse
from math import cos, sin, pi, sqrt, atan2, exp, copysign
from pathlib import Path
import sys

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument('names', nargs='+')
parser.add_argument('--out', type=Path, required=True)
parser.add_argument('--size', type=int, default=512)
parser.add_argument('--samples', type=int, default=20)
parser.add_argument('--motion', action='store_true')
parser.add_argument('--save', action='store_true')
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
args.out.mkdir(parents=True, exist_ok=True)

TAU = 2*pi
WHITE = 'fffbf1'
CREAM = 'fff0d5'
ROSE = 'ff8392'
INK = '341e36'
GOLD = 'ffac14'
MINT = '2dccae'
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
    return surface(name,parent,pos,vs,fs,color,rot)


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


def studio():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MATS.clear()
    RIG.clear()
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = args.samples
    s.cycles.use_denoising = False
    s.cycles.max_bounces = 4
    s.cycles.diffuse_bounces = 2
    s.cycles.glossy_bounces = 2
    s.cycles.use_adaptive_sampling = True
    s.render.film_transparent = True
    s.render.resolution_percentage = 100
    s.render.resolution_x = s.render.resolution_y = args.size
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_mode = 'RGBA'
    s.render.fps = 20
    s.render.use_persistent_data = True
    s.view_settings.view_transform = 'Khronos PBR Neutral'
    w = bpy.data.worlds.new('Lavender softbox')
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (.85,.88,1,1)
    w.node_tree.nodes['Background'].inputs[1].default_value = .33
    s.view_settings.exposure = -.28
    return s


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


FUR = {
    'bunny': ('fff1e7','ffaabb'), 'bear': ('d78448','8650b8'),
    'cat': ('ae99f1','ffb447'), 'frog': ('77d85e','36dacc'),
    'fox': ('ff752d','c2c9ff'), 'penguin': ('384a87','429edb'),
    'reader': ('31d49d','31d49d'), 'cheer': ('31d49d','31d49d')
}


def animal(kind, royal):
    bunny, bear, cat, frog, fox, penguin = (kind==x for x in ('bunny','bear','cat','frog','fox','penguin'))
    dino = kind in ('reader','cheer')
    fur = FUR[kind][int(royal)]
    contrast = '7852c5' if cat and not royal else 'de6637' if cat else '281735'
    paw = WHITE if cat or fox else fur
    root = joint('Body',None,(0,0,.12),(0,0,-.26))
    ball('Body',root,(0,0,.55),(.68,.575,.58),fur,taper=.10,n=64)
    ball('Belly',root,(0,-.25,.52),(.53,.401,.454),WHITE if penguin or cat else CREAM,n=48)
    hz = 1.485 if not frog else 1.435
    head = joint('Head',root,(0,-.05,hz),(.07,-.07,.046))
    rx,ry,rz = (.966,.804,.802) if not frog else (.975,.814,.682)
    if penguin: rx,ry,rz = .92,.799,.856
    power = .865
    taper = .085
    ball('Cheeks',head,(0,0,0),(rx,ry,rz),fur,power=power,taper=taper,n=96)

    def y(x,z):
        r = (1-min(1,abs(z/rz))**(2/power))**(power/2)*(1-z/rz*taper)
        return -ry*sqrt(max(0,r*r-(x/rx)**2))

    def patch(label,x,z,ww,hh,c,depth=.04,lift=0,turn=0):
        return ball(label,head,(x,y(x,z)-lift,z),(ww,depth,hh),c,
                    (-.9*z,turn,.95*x),n=40)

    if cat:
        for x in [-.2,0,.2]:
            patch('Tabby stripe',x,.55,.053,.194 if not x else .142,contrast,.047,turn=x*.48)
        tail = joint('Tail',root,(.46,.29,.21))
        curve('Curled tail',tail,[(0,0,0),(.44,0,.08),(.62,-.01,.30),(.62,-.01,.57)],.14,fur)
        ball('Tip',tail,(.621,-.01,.625),(.14,.14,.19),WHITE)
        ball('Tail stripe',tail,(.603,-.01,.381),(.143,.144,.066),contrast,(0,.19,0))
    if fox:
        tail = joint('Tail',root,(.59,.21,.13),(0,.59,0))
        ball('Brush',tail,(0,.01,.481),(.361,.345,.613),fur,taper=.1,n=48)
        ball('Snow tip',tail,(0,0,.86),(.268,.253,.41),WHITE,taper=.38,n=48)
        ball('White bib',head,(0,-.411,-.355),(.69,.478,.444),WHITE,n=64)
    if dino:
        tail = joint('Tail',root,(.45,.18,.14))
        curve('Dino tail',tail,[(0,0,0),(.46,.12,.075),(.74,.12,.41)],.174,fur)
        for i in range(3):
            ball('Spine',tail,(.44+.182*i,.10,.262+.139*i),(.125,.107,.161),'10ad80',(0,.14+i*.9,0))
    if penguin:
        for side in (-1,1):
            ball('Snow mask',head,(side*.248,-.47,-.105),(.492,.407,.608),WHITE,(0,-side*.18,-side*.02),n=64)
        ball('Chin',head,(0,-.456,-.352),(.58,.428,.482),WHITE,n=64)
        band = [(1.006*cos(i*pi/20),.036,.989*sin(i*pi/20)) for i in range(21)]
        curve('Headband',head,band,.068,mat('ffbd48','satin'))
    for side in (-1,1):
        s = side
        if bunny:
            ear = joint('Ear'+str(s),head,(s*.414,.066,.527),(-.13 if s<0 else .08, s*(.32 if s<0 else .19),0))
            ball('Velvet ear',ear,(0,0,.409),(.246,.187,.648),fur,power=.92,n=48)
            ball('Inner ear',ear,(0,-.082,.456),(.153,.137,.506),'ff8499' if not royal else 'fff1ed',n=48)
        if bear:
            ear=joint('Ear'+str(s),head,(s*.71,.01,.553))
            ball('Teddy ear',ear,(0,0,0),(.323,.20,.332),fur,n=48)
            ball('Inner ear',ear,(0,-.084,.005),(.206,.141,.207),'ffba8e' if not royal else 'f2b9ff')
        if cat or fox:
            ear=joint('Ear'+str(s),head,(s*.621,.025,.521),(.07,s*(.42 if fox else .49),s*.07))
            h=.89 if fox else .65
            for off,scale,col in [(0,1,fur),(-.139,.64,'ff967c' if fox else 'ff9cae')]:
                outline=[(-.384*scale,-.16*scale),(.384*scale,-.16*scale),
                         (.18*scale,.57*h*scale),(.066*scale,.79*h*scale),
                         (-.044*scale,.79*h*scale),(-.18*scale,.63*h*scale)]
                shape('Pointed ear',ear,(0,off,0),outline,.411*scale,.127*scale,col)
        if penguin:
            ball('Muff',head,(s*.94,0,.01),(.181,.291,.312),RED,n=40)
            ball('Muff button',head,(s*1.035,-.034,.01),(.112,.20,.215),'ff948b')
        if frog:
            ball('Eye hill',head,(s*.483,-.207,.454),(.355,.40,.364),fur,n=56)
        if fox:
            ball('Cream cheek',head,(s*.457,-.425,-.301),(.461,.365,.325),WHITE,(0,-s*.15,s*.505),n=64)
        if cat:
            for k in range(2):
                curve('Whisker',head,[(s*.716,-.57,-.16-k*.097),(s*.88,-.47,-.145-k*.139),(s*1.022,-.355,-.116-k*.215)],.019,contrast)
        if not penguin:
            leg = joint('Foot'+str(s),root,(s*.464,-.402,.207),(-.318,s*.34,s*.14))
            ball('Foot',leg,(0,0,0),(.246,.254,.285),paw)
            ball('Pad',leg,(0,-.231,-.043),(.113,.042,.093),'ff98a1' if not dino else CREAM)
            for i in [-1,0,1]:
                ball('Bean',leg,(.082*i,-.226,.09-.026*abs(i)),(.037,.032,.041),'ffa8a3' if not dino else CREAM,n=20)
        else:
            ball('Webbed foot',root,(s*.344,-.414,.061),(.287,.299,.14),'ff9f14',(-.135,0,s*.28))
        arm = joint('Paw'+str(s),root,(s*.536,-.296,.71))
        if dino:
            ball('Hand',arm,(s*-.012,-.502,-.15),(.169,.16,.204),fur,(0,-s*.44,0))
        elif penguin:
            ball('Flipper',arm,(s*.159,-.048,-.152),(.18,.198,.362),fur,(.02,-s*.61,0),taper=-.16)
        else:
            ball('Paw',arm,(s*.115,-.025,-.131),(.182,.199,.282),fur,(.045,-s*.528,0))
        x = s*(.47 if frog else .372 if not dino else .396)
        z = .45 if frog else -.04 if not penguin else .012
        eyeY = -.616 if frog else -.887 if penguin else y(x,z)-.008
        eye = joint('Eye'+str(s),head,(x,eyeY,z),(.03,0,s*(.15 if frog or penguin else .345)))
        if kind == 'cheer':
            curve('Smile',eye,[(-.1,-.03,-.006),(0,-.05,.062),(.1,-.03,-.006)],.035,INK)
        else:
            ball('Chocolate eye',eye,(0,0,0),(.106,.066,.136),mat('221727','glass'),n=48)
            ball('Catchlight',eye,(-.032,-.06,.05),(.033,.012,.033),mat('fffaff','light'),n=24)
            ball('Twinkle',eye,(.039,-.058,-.036),(.014,.012,.014),mat('ffeee7','light'),n=20)
        blush = ROSE if not royal or not bunny else 'ff597d'
        if penguin:
            ball('Rosy cheeks',head,(s*.517,-.815,-.151),(.131,.035,.072),blush,(.14,0,s*.43))
        elif fox:
            ball('Rosy cheeks',head,(s*.558,-.777,-.184),(.129,.045,.073),'ff9697',(.16,0,s*.40))
        else:
            patch('Rosy cheeks',s*.579,.033 if frog else -.20,.13,.074,blush,.037)
    if bear:
        ball('Muzzle',head,(0,-.784,-.202),(.283,.122,.218),CREAM,n=48)
    if bunny or bear or cat or fox:
        yy = -.902 if bear else -.895 if fox else -.803
        z = -.154 if bear else -.201 if fox else -.128
        nose_col = 'ca5465' if bunny or cat else '46232b'
        ball('Nose',head,(0,yy,z),(.113 if bear else .079,.05,.066 if bear else .049),mat(nose_col,'satin'),taper=-.25)
        curve('Mouth',head,[(0,yy-.009,z-.02),(0,yy-.012,z-.081)],.016,INK)
        for s in [-1,1]:
            curve('Mouth',head,[(0,yy-.012,z-.074),(s*.071,yy-.01,z-.121),(s*.137,yy+.004,z-.087)],.017,INK)
    elif penguin:
        ball('Beak',head,(0,-.823,-.143),(.183,.152,.103),mat('ffad15','satin'),taper=-.1)
        ball('Beak lower',head,(0,-.818,-.2),(.129,.124,.056),'ff6f22')
    else:
        z=.029 if frog else -.19
        if frog:
            curve('Happy',head,[(-.275,-.788,.076),(0,-.826,-.044),(.275,-.788,.076)],.027,INK)
            for s in (-1,1):
                ball('Freckle',head,(.075*s,-.796,.177),(.025,.021,.029),'327740')
        else:
            ball('Smile',head,(0,-.79,z),(.165,.055,.115),INK,taper=-.28)
            ball('Tongue',head,(0,-.831,z-.043),(.117,.023,.053),ROSE)
    if royal:
        crown(head,(.019,-.37,.704 if not frog else .59))
    elif bunny:
        flower(head,(-.621,-.31,.615),.217,'ff5b88','ffd737',(-.18,-.25,-.16))
    elif frog:
        flower(head,(-.59,-.366,.774),.197,'ffecfa','ff9817',(-.45,.22,-.18))
    elif cat:
        star(head,(.60,-.539,.402),.185,rot=(-.27,.19,.44))
    elif fox:
        for v in (-1,1):
            leaf(head,(.52+v*.097,-.437,.544),.188,v*.74,'6fc243' if v>0 else 'b3df47')
        for x,z in [(.414,.443),(.562,.407)]:
            ball('Berry',head,(x,-.585,z),(.107,)*3,mat(RED,'satin'))
    elif dino:
        curve('Stem',head,[(0,0,.78),(0,0,.956)],.045,'278d54')
        leaf(head,(-.177,-.017,1.032),.266,-.925,'a3da37')
        leaf(head,(.19,-.02,1.062),.298,.901,'79d425')
    if bear or bunny or cat:
        color = '20c59b' if bear else 'ff6485' if bunny else '5263dc'
        for s in (-1,1):
            ball('Velvet bow',root,(s*.146,-.673,.732),(.152,.088,.122),color,(0,s*.23,0),power=.82)
        ball('Bow knot',root,(0,-.72,.721),(.084,.064,.086),'ffd549' if not royal else 'ff728d')
    if fox or penguin or frog:
        color = 'f34650' if fox else 'ffc023' if penguin else '1bb595'
        ball('Scarf',root,(0,-.063,.787),(.692,.647,.149),color,n=64)
        ball('Scarf tip',root,(.306,-.63,.574),(.122,.074,.221),color,(0,-.48,.23),power=.72)
        star(root,(.204,-.721,.70),.096,'ffe987')
    if kind == 'reader':
        for s in (-1,1):
            for offset,height,c in [(.07,.39,WHITE),(0,.435,'4467e7')]:
                shape('Storybook',root,(s*.226,-.769+offset,.466+offset),
                      [(-.248,-height/2),(.248,-height/2),(.248,height/2),(-.248,height/2)],.122,.035,c,(-.184,-s*.149,s*.23))
        star(root,(.232,-.847,.475),.133,rot=(-.184,-.149,.23))
    if kind == 'cheer':
        star(root,(0,-.818,.477),.497,'ffbc17',(0,-.123,0))
    scale = 3.56 if bunny else 3.03 if royal or dino else 2.98 if fox or cat else 2.85 if penguin else 2.78
    camera(scale*.48,scale*1.055)
    lights()



def performance(kind):
    """A short performance. Each rig returns to its still pose for seamless handoff."""
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 1, 20
    base = {k: (b.location.copy(), b.rotation_euler.copy()) for k,b in RIG.items()}
    for frame in range(1,21):
        t = (frame-1)/19
        scene.frame_set(frame)
        pulse = sin(pi*t)**2
        wave = sin(6*pi*t)*pulse
        bounce = sin(4*pi*t)*sin(pi*t)
        blink = 1-.92*exp(-((frame-5)/.77)**2)
        for name,b in RIG.items():
            b.location,b.rotation_euler = base[name]
            r = b.rotation_euler
            if name=='Body':
                r.z += pulse*(.17 if kind!='penguin' else .26)
                b.location.z += .035*bounce
            if name=='Head':
                r.x += .095*bounce
                r.z += .125*pulse
                r.y += .165*pulse + .065*wave
                b.location.z += .024*bounce
            if name.startswith('Eye') and kind!='cheer':
                b.scale.z = blink
            if name.startswith('Ear'):
                side = -1 if '-' in name else 1
                r.y += side*(.15 if kind=='bunny' else .064)*wave
                r.x += .13*bounce
            if name.startswith('Paw') and kind not in ('reader','cheer'):
                side = -1 if '-' in name else 1
                if side<0 or kind in ('penguin','frog'):
                    b.location.x += side*.148*pulse
                    r.y -= side*(.85*pulse+.47*wave)
                    r.x -= .31*pulse
                    b.location.y -= pulse*.18
                else:
                    r.y -= bounce*.32
            if name.startswith('Foot'):
                r.x -= .29*bounce
            if name=='Tail':
                r.y -= (.15*pulse+.096*wave) if kind=='fox' else .17*wave
            for prop in ('location','rotation_euler','scale'):
                b.keyframe_insert(data_path=prop,frame=frame)
    scene.frame_set(1)



def egg(kind):
    """A continuous parametric egg split into two hollow, interlocking shell meshes."""
    cracked = kind!='egg'
    shell = mat('ffedba','satin')
    top = joint('Shell cap',None,(0,0,1.21))
    base = joint('Shell cup',None,(0,0,1.21))
    def radius(z):
        t = (z-1.42)/1.309
        return sqrt(max(0,1-t*t))*(1-.196*t)*1.025
    n=192
    def seam(i):
        k = i/12
        return 1.103 + (.164+.047*sin(k*pi/2))*(1-2*abs(2*(k%1)-1))+.059*sin(k*pi*.75)
    for part in [top,base] if cracked else [base]:
        vs,fs=[],[]
        m=60
        for j in range(m+1):
            for i in range(n):
                a = TAU*i/n
                bottom = seam(i)+.012 if part==top else .112
                end = seam(i)-.012 if cracked and part==base else 2.728
                z = bottom+(end-bottom)*(.5-.5*cos(pi*j/m))
                r = radius(z)
                vs.append((r*sin(a),-r*cos(a),z-1.21))
                if j:
                    k,l=(j-1)*n+i,(j-1)*n+(i+1)%n
                    fs.append((k,l,l+n,k+n))
        o=surface('Porcelain',part,(0,0,0),vs,fs,shell)
        solid=o.modifiers.new('Shell thickness','SOLIDIFY')
        solid.thickness=.052
        if cracked:
            bevel(o,.009)
    # Spangles embedded in the shell, above and below its fracture.
    for u,z,r,c in [
        (-1.10,1.69,.135,'ff9b32'),(-.96,2.094,.074,'ff8b53'),
        (.91,1.782,.144,'ffac1e'),(1.28,2.06,.072,'ff836d'),(.36,2.36,.106,'ffac1e'),
        (-.36,2.40,.055,'ff9d1f'),(-1.40,.75,.123,'ffc735'),(-.654,.694,.202,'ff9538'),
        (-.206,.542,.087,'ffa528'),(.268,.662,.153,'ffbd26'),(.87,.60,.098,'ff874c'),(1.267,.75,.129,'ffac1e')]:
        r0=radius(z)
        spot=obj('Spot axis',None,top if cracked and z>1.2 else base,(0,0,z-1.21),(0,0,u))
        slope = atan2(radius(z+.01)-radius(z-.01),.02)
        ball('Gilded spot',spot,(0,-r0+.012,0),(r,.044,r),mat(c,'satin'),(slope,0,0))
    badge=top if cracked else base
    star(badge,(0,-.974,.503),.508,rot=(-.332,-.118,0))
    ball('Glint',badge,(-.073,-1.059,.741),(.024,.013,.042),mat('fff2b6','light'),(-.32,.33,0))
    if cracked:
        # Warm light seen through the seam, concealed again as soon as the halves separate.
        core=joint('Inner glow',None,(0,0,1.17))
        ball('Glow',core,(0,0,0),(.992,.992,.56),mat('ffab21','light'))
        top.location.z+=.086
    if kind=='split':
        for frame in range(1,21):
            t=(frame-1)/19
            a=max(0,(t-.11)/.89)
            k=min(1,max(.002,1-((a-.18)/.81)**2)) if a>.18 else 1
            top.location=(-1.72*a,.07*a,1.259+4.56*a-5.15*a*a)
            base.location=(1.34*a,.1*a,1.21+.16*a-2.83*a*a)
            top.rotation_euler=(a*.82,-a*2.31,-.08*sin(t*TAU))
            base.rotation_euler=(-.3*a,1.56*a,0)
            core.scale=(max(.001,1-6*a),)*3
            for b in [base,top,core]:
                if b!=core: b.scale=(k,)*3
                for prop in ('location','rotation_euler','scale'):
                    b.keyframe_insert(data_path=prop,frame=frame)
        bpy.context.scene.frame_end=20
        bpy.context.scene.frame_set(1)
    camera(1.445,5.32 if kind=='split' else 3.04,.085)
    lights()



def stage(night):
    """Two transparent plates, sharing the original portrait camera and foot line."""
    # Extra sky on the sides lets narrow and short sheets crop without stretching the dial.
    bpy.context.scene.render.resolution_y=args.size*2//5
    camera(1.57,8.25,.145)
    porcelain = 'd1dfff' if night else 'fffbeb'
    enamel = '5552a0' if night else '138d89'
    brass = mat('ffc05f','metal')
    pearl = mat(porcelain,'satin')

    def tier(name, z, radius, depth, material):
        bpy.ops.mesh.primitive_cylinder_add(vertices=128,radius=radius,depth=depth,location=(0,0,z))
        platform=bpy.context.object
        platform.name=name
        bevel(platform,min(.06,depth*.42))
        platform.data.materials.append(material)

    # Turned lacquer, a fine gilt rim and a star clasp on the apron.
    tier('Base',.015,1.45,.25,mat(enamel,'satin'))
    tier('Foot',.18,1.46,.12,brass)
    tier('Enamel',.33,1.43,.26,mat(enamel,'satin'))
    tier('Gilt edge',.46,1.52,.083,brass)
    tier('Porcelain',.534,1.53,.102,pearl)
    tier('Inlay',.586,1.38,.016,brass)
    tier('Velvet',.598,1.34,.015,mat(porcelain,'ink'))
    star(None,(0,-1.48,.332),.147,'ffd267',(-.15,0,0))
    for s in (-1,1):
        for i in range(1,9):
            a = i*.17
            r = .049 if i%2==0 else .025
            ball('Beading',None,(1.43*sin(a)*s,-1.43*cos(a),.33),(r,r,r),brass,n=16)

    # The clockwork sits behind the toy, leaving a clear centre for every pose.
    for r,tube,finish in ((1.48,.026,brass),(1.405,.011,mat('ffecad','light'))):
        bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=tube,
            major_segments=144,minor_segments=12,location=(0,1.55,1.32),rotation=(pi/2,0,0))
        o=bpy.context.object
        o.name='Orrery'
        o.data.materials.append(finish)
        for polygon in o.data.polygons:
            polygon.use_smooth=True
    for s in (-1,1):
        for i in range(1,9):
            a=i*pi/12
            r=.060 if i%3==0 else .035
            ball('Hour',None,(s*1.48*sin(a),1.51,1.32+1.48*cos(a)),(r,)*3,pearl,n=20)
        star(None,(1.83*s,.86,1.39-.18*s),.193,'ffbf32',(-.26,s*.3,s*.38))
        ball('Dew',None,(2.21*s,1.25,1.10+.12*s),(.068,)*3,pearl)
        ball('Dew',None,(1.72*s,1.25,.83-.068*s),(.045,)*3,brass)
        for x,y,z,r,c in [
                (1.6,2.18,-.37,1.04,'6059bf' if night else '8bd6cf'),
                (2.66,2.2,-.21,1.30,'656fc9' if night else '97e0db'),
                (3.41,1.52,.22,1.53,'7882dd' if night else 'c0f4ef'),
                (1.88,.22,-.25,.87,'7877cb' if night else 'ffe4cf'),
                (2.66,.32,-.06,1.11,'9684d9' if night else 'fff1dd'),
                (3.57,-.30,.22,1.56,'b39bed' if night else 'fff9ef')]:
            ball('Sugar cloud',None,(x*s,y,z),(r*.72,r*.44,r*.65),c,n=48)

    area('Peach key',(-3.5,-4,6),480,3.6,(1,.87,.71))
    area('Rim',(1.2,3.8,4.5),505,3,(1,.81,.53))
    area('Sky fill',(3,-5,3.5),235,4,(.6,.84,1))
    area('Footlight',(0,-4,.1),50,3,(1,.77,.55),aim=(0,0,.3))


def render(name):
    s=bpy.context.scene
    s.render.filepath = str(args.out/(name+'.png'))
    bpy.ops.render.render(write_still=True)


def main(name):
    s=studio()
    if name in ('garden','night'):
        stage(name=='night')
    elif name in ('egg','cracked','split'):
        egg(name)
    else:
        animal(name.removesuffix('-star'),name.endswith('-star'))
        performance(name.removesuffix('-star'))
    if args.save:
        bpy.ops.wm.save_as_mainfile(filepath=str(args.out/(name+'.blend')),compress=True)
    if args.motion:
        for i in range(1,21):
            s.frame_set(i)
            render(f'{name}-{i:02}')
    else:
        render(name)


for name in args.names:
    main(name)
