"""The stationary set. Dimensions and the lens are shared with both renderers."""
from math import cos, pi, sin

import bpy
from mathutils import Vector

from studio import TAU, area, ball, camera, curve, flower, mat, obj, rgb, shape, star, surface

WIDTH, HEIGHT, SLOPE = 8.8, 1.62, .42
OAK, PECAN, MAPLE = 'b96e49', '7d4035', 'e69a5c'
ECRU, CREAM, HONEY = 'ffdfa4', 'fff1c8', 'ffb634'
MOSS, SAGE, CORAL = '367266', '77bc98', 'ed6958'
BRASS = 'eb9b32'


def grain(tint, fabric=False):
    key = tint+(' cloth' if fabric else ' wood')
    found = bpy.data.materials.get(key)
    if found:
        return found
    base = mat(tint).copy()
    base.name = key
    nodes = base.node_tree.nodes
    link = base.node_tree.links.new
    shader = nodes['Principled BSDF']
    shader.inputs['Roughness'].default_value = .77 if fabric else .56
    coords = nodes.new('ShaderNodeTexCoord')
    scale = nodes.new('ShaderNodeVectorMath')
    scale.operation = 'MULTIPLY'
    scale.inputs[1].default_value = (48, 48, 48) if fabric else (1.5, 22, 18)
    link(coords.outputs['Generated'], scale.inputs[0])
    noise = nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3
    noise.inputs['Detail'].default_value = 3
    noise.inputs['Distortion'].default_value = .52
    link(scale.outputs[0], noise.inputs[0])
    mix = nodes.new('ShaderNodeMixRGB')
    mix.inputs[1].default_value = tuple(c*.71 for c in rgb(tint)[:3]) + (1,)
    mix.inputs[2].default_value = tuple(c*1.18 for c in rgb(tint)[:3]) + (1,)
    link(noise.outputs['Fac'], mix.inputs[0])
    link(mix.outputs[0], shader.inputs['Base Color'])
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = .135
    bump.inputs['Distance'].default_value = .025
    link(noise.outputs['Fac'], bump.inputs['Height'])
    link(bump.outputs[0], shader.inputs['Normal'])
    return base


def paper(bottom, top=None, power=1):
    material = bpy.data.materials.new('Paper')
    material.use_nodes = True
    nodes = material.node_tree.nodes
    link = material.node_tree.links.new
    surface = nodes.new('ShaderNodeEmission')
    surface.inputs['Strength'].default_value = power
    surface.inputs['Color'].default_value = rgb(bottom)
    if top:
        height = nodes.new('ShaderNodeSeparateXYZ')
        link(nodes.new('ShaderNodeTexCoord').outputs['Generated'], height.inputs[0])
        mix = nodes.new('ShaderNodeMixRGB')
        mix.inputs[1].default_value = rgb(bottom)
        mix.inputs[2].default_value = rgb(top)
        link(height.outputs['Z'], mix.inputs[0])
        link(mix.outputs[0], surface.inputs['Color'])
    link(surface.outputs[0],nodes['Material Output'].inputs[0])
    return material


def box(parent, pos, size, color, r=.035, rot=(0,0,0), name='Joinery'):
    x,y,z = (d*.5 for d in size)
    return shape(name, parent, pos, [(-x,-z),(x,-z),(x,z),(-x,z)], 2*y, min(r,x,y,z), color, rot)


def line(parent, points, radius, color, ends=False):
    # Bezier handles on the small turned details soften their silhouette.
    return curve('Cord', parent, points, radius, color, ends)


def ellipse(parent, pos, rx, ry, size, color, scallops=0, start=0, end=1, segments=80):
    x,y,z = pos
    points = []
    for i in range(segments+1):
        a = TAU*(start + (end-start)*i/segments)
        k = 1 + .022*cos(a*scallops) if scallops else 1
        points.append((x+rx*k*cos(a), y+ry*k*sin(a), z))
    return line(parent, points, size, color)


def lathe(parent, pos, profile, color, count=40, waves=0, fold=0, name='Turned'):
    verts, faces = [], []
    for j, (r,z) in enumerate(profile):
        for i in range(count):
            a = TAU*i/count
            radius = max(.0005, r + fold*cos(waves*a))
            verts.append((radius*cos(a),radius*sin(a),z))
            if j:
                k, m = (j-1)*count+i, (j-1)*count+(i+1) % count
                faces.append((k,m,m+count,k+count))
    faces.extend((tuple(reversed(range(count))), tuple(range(len(verts)-count,len(verts)))))
    return surface(name, parent, pos, verts, faces, color)


def pot(parent, at, size=1, color=CORAL, bloom=False):
    node = obj('Bud', None, parent, at)
    node.scale = (size,)*3
    lathe(node, (0,0,0), [(.135,.01),(.174,.028),(.20,.27),(.224,.28),(.228,.328),
                          (.216,.349),(.174,.35),(.181,.308)], color)
    ball('Soil',node,(0,0,.316),(.181,.18,.037),PECAN)
    ellipse(node,(0,0,.214),.191,.191,.012,CREAM)
    for i in range(9):
        a = i*2.4
        extent = .316-.024*i
        p = Vector((extent*cos(a), extent*sin(a), .515+.034*i))
        stem = Vector((0,0,.316))
        leaf = ball('Leaf',node, (stem+p)*.5, (.089,.055,(p-stem).length*.61),
                    ('4b9568','98bb60','388870','a6c969')[i%4], taper=-.2, n=16)
        leaf.rotation_euler = (p-stem).to_track_quat('Z','Y').to_euler()
    if bloom:
        for s in (-1,1):
            line(node, [(0,0,.4),(s*.072,-.04,.65),(s*.117,-.055,.842-.07*s)], .012,MOSS)
            flower(node,(s*.117,-.055,.842-.07*s), .12, CREAM if s==1 else 'ffc445',
                   'f89129', (-.2,s*.34,.23*s))


def boards(honey=False):
    floor = obj('Floor', None, None, (0,0,0))
    box(floor,(0,0,-.23),(8.4,10.8,.09),grain(PECAN),.012)
    for i in range(12):
        y = 3.715-.772*i
        split = (-2.45,1.19,-.56,2.06,-1.56)[i%5]
        color = (('e28b38','ffc258','efac48','eb9933') if honey else ('de9761','ecab71','e89f62','e39b61'))[i%4]
        for x1, x2 in ((-3.9,split),(split,3.9)):
            box(floor,((x1+x2)/2,y,-.087),(x2-x1-.006,.767,.17),grain(color),.022)
    pad = obj('Mat', None, None, (0,-1.023,.005))
    lathe(pad,(0,0,0),[(2.26,.0),(2.32,.016),(2.33,.047),(2.3,.07),(2.19,.083),(.01,.088)],
          grain('f3bc72',True),160,26,.042).scale.y = 1.25
    base = ball('Woven',pad,(0,0,.061),(2.21,2.76,.047),grain('ffe1a7', True),power=.5,n=96)
    base.scale.z = .92
    ellipse(pad,(0,0,.083),2.185,2.731,.036,'b96441',26,segments=260)
    ellipse(pad,(0,0,.103),2.039,2.548,.018,'faab58')
    for i in range(56):
        a = TAU*i/56
        x,y = 2.109*cos(a), 2.634*sin(a)
        ball('Stitch',pad,(x,y,.104),(.068,.019,.013),CREAM,(0,0,a+pi/2),n=12)
    for i in range(16):
        a = TAU*i/16+pi/16
        x,y = 1.89*cos(a),2.34*sin(a)
        shape('Inlay',pad,(x,y,.109),[(-.052,0),(0,-.107),(.052,0),(0,.107)],.01,.004,
              'e99564',(pi/2,0,a-pi/2))
    floor.scale.x = 1.26
    pad.scale.x = 1.32
    if honey == 2:
        for i in range(18):
            a = TAU*i/18
            x,y = 1.77*cos(a),2.21*sin(a)
            star(pad,(x,y,.132),.107,'fac057',(-pi/2,0,a))
        ellipse(pad,(0,0,.126),1.927,2.409,.028,'ffba42',18,segments=144)
    return floor,pad


def walls():
    shell = obj('Wall',None,None,(0,0,0))
    box(shell,(0,4.04,2.27),(8.4,.12,5.18),grain(PECAN),.012)
    wood = grain('ddb07c')
    for i in range(-8,9):
        box(shell,(i*.461,3.79,2.32),(.461,.198,4.9),grain('ffdaa4'),.021)
        box(shell,(i*.461,3.658,.626),(.455,.093,1.241),wood,.02)
    for z,h,c in [(.105,.19,OAK),(1.19,.16,MAPLE),(1.292,.047,PECAN)]:
        box(shell,(0,3.525,z),(7.86,.23,h),grain(c),.036)
    for side in [-1,1]:
        box(shell,(3.506*side,2.2,1.995),(.37,3.35,4.03),grain('b77556'),.094,
            (0,0,side*.114))
        box(shell,(3.234*side,3.43,2.12),(.218,.345,4.45),grain('cf875b'),.064)
    shell.scale.x = 1.302
    return shell


def arch(node, x,y,z,w,h,d,color, fillet=.04):
    verts = [(-w/2,0),(w/2,0)]
    verts.extend((w/2*cos(i*pi/32),h-w/2+w/2*sin(i*pi/32)) for i in range(33))
    return shape('Arch',node,(x,y,z),verts,d,fillet,color)


def linen(parent, side):
    root = obj('Linen',None,parent,(side*1.499, -.486, 4.023))
    verts, faces = [], []
    n,m = 48,36
    for j in range(m+1):
        v = j/m
        width = .177+.608*abs(v-.61)**1.224
        mid = side*(.148-.561*abs(v-.61)**1.19)
        for i in range(n+1):
            u = 2*i/n-1
            flute = cos(8*u+.3*v)
            x = mid + u*width
            y = -.174+.2*width*flute
            z = -v*2.46 + .064*flute*v + side*u*width*v*.32
            verts.append((x,y,z))
            if i and j:
                k = j*(n+1)+i
                faces.append((k-n-2,k-1,k,k-n-1))
    drape = surface('Valance',root,(0,0,0),verts,faces,grain('6eb8a4',True))
    drape.modifiers.new('Hem','SOLIDIFY').thickness = .025
    line(root, [(x,y-.012,z) for x,y,z in verts[-3*(n+1):-2*(n+1):2]], .016, CREAM)
    ball('Tie',root,(side*.148,-.17,-1.501),(.233,.122,.074),HONEY, power=.79)
    star(root,(side*.137,-.288,-1.51),.128,'ffd85b',(0,side*.2,0))


def window(night):
    pane = obj('Window',None,None,(-1.42,3.458,0))
    pane.scale = (1.16, 1, .944)
    arch(pane,0,0,1.146,3.88,2.878,.284,grain(PECAN))
    arch(pane,0,-.109,1.194,3.768,2.767,.237,grain(MAPLE))
    arch(pane,0,-.239,1.288,3.52,2.592,.07,grain('ffda92'))
    sky = paper('9671b7','253572') if night else paper('fff4c7','7acfe9',1.24)
    arch(pane,0,-.284,1.338,3.382,2.493,.025,sky,.008)
    # A miniature paper landscape within the reveal of the window.
    for i, (x,z,r) in enumerate([(-1.056,2.685,.186),(.433,3.002,.155),(.079,2.65,.109)]):
        if night:
            for j in range(5):
                star(pane,(x+.27*cos(j*2.4),-.306,z+.24*sin(j*2.4)),.042+.013*(j%2),
                     mat('ffe591','light'))
        else:
            for a,b,c in ((-.19,0,.66),(.17,0,.79),(0,.08,1.)):
                ball('Cloud',pane,(x+a*r/.185,-.308,z+b*r/.185),(r*c,.021,r*c*.69),
                     mat('fff0df','light'),n=20)
    if night:
        pts = [(.281*cos(a),.281*sin(a)) for a in [1.701+i*4.447/36 for i in range(37)]]
        pts.extend((.168+.213*cos(a),.168+.213*sin(a)) for a in [5.245-i*2.609/24 for i in range(25)])
        shape('Sky disk',pane,(-.231,-.342,3.292),pts,.024,.008,paper('ffeab1',power=1.76))
    else:
        ball('Sky disk',pane,(-.263,-.324,3.259),(.261,.021,.261),
             paper('ffb339','ffe177',1.34),n=48)
    for layer, tones in enumerate([('83cabc','364778'),('67b69f','275574'),('599177','21485b')]):
        baseline = 2.205-.208*layer
        pts = [(-1.687,1.342),(1.687,1.342)]
        for i in range(53):
            x = 1.687*(1-i/26)
            pts.append((x,baseline+.15*sin(3*x+layer*2.07)+.073*sin(x+layer)))
        shape('Hills',pane,(0,-.353-layer*.043,0),pts,.04,.01,tones[night])
    for x,z in [(-1.223,2.07),(-.954,1.949),(.794,1.923),(1.037,2.07),(1.226,1.92)]:
        for j in range(2):
            w = .166-j*.029
            shape('Tree',pane,(x,-.406-j*.027,z+.147*j),[(-w,-.14),(w,-.14),(0,.21)],
                  .04,.017,('245771' if night else '448f77'))
    for x, h in ((-.71,2.449),(.71,2.449)):
        box(pane,(x,-.47,1.339+h*.5),(.087,.097,h),grain(ECRU),.025)
    box(pane,(0,-.46,2.471),(3.39,.097,.096),grain(ECRU),.02)
    box(pane,(0,-.296,1.292),(4.024,.848,.167),grain(MAPLE),.059)
    box(pane,(0,-.33,1.21),(3.795,.608,.115),grain(OAK))
    pot(pane,(-.896,-.613,1.38),.917,'ef8561',True)
    for side in (-1,1):
        linen(pane,side)
        line(pane,[(side*.767,-.67,4.026),(side*1.857,-.67,4.026)],.047,grain(OAK))
        for x in (.754,1.862):
            ball('Finial',pane,(side*x,-.67,4.026),(.075,)*3,mat(HONEY,'metal'),n=18)
        for x in (.978,1.235,1.476,1.722):
            ball('Loop',pane,(side*x,-.676,3.989),(.052,.079,.119),SAGE,power=.696,n=16)
    for x,length in [(1.944,.58),(2.219,.361)]:
        line(pane,[(x,-.418,4.396),(x,-.418,4.396-length)],.011,BRASS)
        ball('Bead',pane,(x,-.418,4.563-length),(.04,)*3,mat(HONEY,'metal'),n=12)
        star(pane,(x,-.418,4.362-length),.126,mat('ffc33f','light'),(0,.22,.18))
    return pane


def round_window(night):
    pane = obj('Oriel',None,None,(-1.362,3.49,2.33))
    # 둥근 채광창 안에 종이로 오린 구름과 꽃밭을 겹친다.
    for depth,r,c in [(-.07,1.67,PECAN),(-.17,1.61,MAPLE),(-.217,1.521,ECRU),
                      (-.259,1.447,'ae6345')]:
        lathe(pane,(0,depth,0),[(r-.024,0),(r,.022),(r,.094),(r-.028,.12)],grain(c),96).rotation_euler.x=pi/2
    sky = paper('8c6fad','223679') if night else paper('fff4bf','83ddf2',1.22)
    circle = [(1.396*cos(TAU*i/96),1.396*sin(TAU*i/96)) for i in range(96)]
    shape('Air',pane,(0,-.389,0),circle,.019,.008,sky)
    ball('Disk',pane,(-.243,-.425,.728),(.257,.03,.257),
         paper('fff7c2' if night else 'ffb237','fff2c1',1.26),n=48)
    for x,z,s in [(-.84,.39,.202),(.684,.453,.229),(.22,.153,.132)]:
        if night:
            star(pane,(x,-.454,z),s*.56,mat('ffdc7e','light'))
        else:
            for dx,y,r in [(0,.016,.93),(-.89,-.07,.61),(.85,-.07,.673)]:
                ball('Cloud',pane,(x+dx*s,-.445,z+y),(r*s,.016,r*s*.704),
                     mat('ffe9d0','light'),n=22)
    for j, color in enumerate(['76b2a1','38877a','2b6e63']):
        begin = .015+.21*j
        edge = 1.386*cos(begin)
        outline = [(edge*(1-i/28),-1.386*sin(begin)+.15*sin(i*.114)*sin(i*.15+2*j)) for i in range(57)]
        outline.extend((1.386*cos(a),1.386*sin(a)) for a in
                       (pi+begin+(pi-2*begin)*i/50 for i in range(1,50)))
        shape('Meadow',pane,(0,-.47-.035*j,0),outline,.025,.01,color if not night else '335582')
    for x in [-.61,.61]:
        box(pane,(x,-.571,0),(.086,.097,2.57),grain(ECRU),.034)
    box(pane,(0,-.573,.076),(2.82,.085,.092),grain(ECRU),.036)
    box(pane,(0,-.38,-1.158),(3.263,.767,.147),grain(MAPLE),.061)
    pot(pane,(-1.049,-.615,-1.075),.916,CORAL,True)
    for side in (-1,1):
        for j in range(11):
            a = -.39+j*.174
            x,z = side*(1.851+.077*sin(j*4))*cos(a),1.85*sin(a)
            ball('Ivy',pane,(x,-.164,z),(.149,.083,.299),SAGE if j%2 else MOSS,(.1,side*(.79-j*.151),0),n=20)
            if j%4 == 2:
                flower(pane,(x,-.292,z),.152,'ffd178')
    return pane


def seat():
    root = obj('Seat',None,None,(-1.468,2.098,0),(0,0,.054))
    root.scale.x = 1.225
    for side in (-1,1):
        for y in (-.5,.5):
            lathe(root,(side*1.307,y,0),[(.084,.0),(.094,.064),(.099,.346),(.12,.46)],grain(OAK))
    box(root,(0,0,.463),(3.244,1.34,.472),grain(OAK),.096)
    for x in (-.742,.742):
        box(root,(x,-.674,.443),(1.423,.085,.314),grain(MAPLE),.05)
        ball('Handle',root,(x,-.752,.465),(.094,.074,.082),mat(BRASS,'metal'))
    box(root,(0,0,.724),(3.39,1.495,.163),grain(MAPLE),.054)
    box(root,(0,-.035,.888),(3.21,1.36,.316),grain('f18a63',True),.146)
    line(root,[(-1.618,.065,.895),(-1.603,-.572,.895),(-1.541,-.696,.895),
               (-.968,-.72,.895),(0,-.72,.895),(.968,-.72,.895),
               (1.541,-.696,.895),(1.603,-.572,.895),(1.618,.065,.895)],.018,CREAM)
    pillow = obj('Pillow',None,root,(-1.024,.155,1.357),(.117,-.23,-.081))
    ball('Case',pillow,(0,0,0),(.453,.27,.443),grain('ffc458',True),power=.697,n=36)
    flower(pillow,(0,-.249,.01),.273,CREAM,'ed883f')
    other = obj('Pillow',None,root,(-.155,.239,1.294),(.028,.225,.042))
    ball('Case',other,(0,0,0),(.483,.266,.348),grain('70bcaa',True),power=.715,n=32)
    for i in (-1,0,1):
        for j in (-1,1):
            ball('Tuft',other,(i*.23,-.258,j*.108),(.031,.022,.031),ECRU,n=14)
    return root


def volumes(parent, x,z, w,h, color, tilt, stamp):
    book = obj('Spine',None,parent,(x,-.057,z),(0,tilt,0))
    d = .651
    box(book,(0,0,h/2),(w-.034,d,h-.042),grain(CREAM),.015)
    box(book,(0,-d/2,h/2),(w,.115,h),color,.044)
    for side in (-1,1):
        box(book,((w-.023)*side/2,0,h/2),(.025,d,h),color,.011)
    for v in ([.137,.174,.78,.818] if stamp%3 == 0 else [.148,.835]):
        box(book,(0,-d/2-.056,h*v),(w*.881,.019,.022),ECRU,.009)
    if stamp%3 == 1:
        star(book,(0,-d/2-.071,h*.594),w*.354,'ffcc59')
    else:
        box(book,(0,-d/2-.062,h*.601),(w*.681,.018,h*.207),CREAM,.008)
        box(book,(0,-d/2-.075,h*.629),(w*.444,.009,.022),PECAN,.003)


def shelf():
    root = obj('Shelf',None,None,(2.393,2.395,0),(0,0,-.203))
    root.scale = (1.164,1,.938)
    box(root,(0,.4,1.466),(2.313,.192,2.897),grain('904c35'),.073)
    for s in (-1,1):
        box(root,(s*1.07,0,1.536),(.178,1.02,2.85),grain(OAK),.049)
        for y in (-.35,.35):
            ball('Foot',root,(s*.925,y,.151),(.178,.195,.166),grain(PECAN),power=.735,n=16)
    for i,z in enumerate((.274,1.144,2.013,2.93)):
        box(root,(0,0,z),(2.434 if i in (0,3) else 2.153,1.135,.172 if i in (0,3) else .112),
            grain('d3884c'),.05)
    for s in (-1,1):
        box(root,(s*.478,-.049,.678),(.913,.907,.628),grain('bd6b43'),.07)
        box(root,(s*.478,-.507,.68),(.437,.058,.214),mat(BRASS,'metal'),.027)
        box(root,(s*.478,-.541,.68),(.353,.027,.124),CREAM,.013)
    colors = ['e56457','de9650','5a9185','43798b','ffbe51','c05a4e','80b5a4','f5dd9f']
    for i,(x,w,h,c,t) in enumerate([(-.84,.221,.674,3,0),(-.593,.235,.6,6,0),(-.358,.211,.62,1,0),
                                     (-.137,.185,.711,0,0),(.074,.187,.589,7,0),(.307,.201,.691,2,0),
                                     (.58,.162,.587,5,-.21),(.805,.221,.708,4,0)]):
        volumes(root,x,1.205,w,h,colors[c],t,i)
    for i,(x,w,h,c,t) in enumerate([(-.84,.204,.724,0,0),(-.605,.23,.622,4,0),(-.38,.162,.732,6,0),
                                     (-.163,.182,.738,3,0),(.194,.195,.642,5,-.248)]):
        volumes(root,x,2.07,w,h,colors[c],t,i+1)
    for j, (w,c) in enumerate([(.626,2),(.55,1),(.563,7)]):
        layer = obj('Stack',None,root,(.651,.014,2.159+j*.158),(0,0,.088*(-1)**j))
        box(layer,(0,0,0),(w,.811,.154),colors[c],.029)
        box(layer,(0,-.216,0),(w-.068,.41,.088),CREAM,.017)
    pot(root,(.613,.035,3.025),1.077,'5b9989',True)
    for j,x in enumerate([-.734,-.429,-.124]):
        volumes(root,x,3.02,.265,(.53,.654,.489)[j],colors[j+3],(0,0,-.07)[j],j)
    return root


def set_up(night, side=1, round_pane=False, honey=False):
    scene = bpy.context.scene
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = .14 if night else .43
    camera(HEIGHT, WIDTH, SLOPE)
    roots = [*boards(honey), walls(), (round_window if round_pane else window)(night), seat(), shelf()]
    leaves = obj('Fern', None, None, (-3.787, 1.6, .035))
    pot(leaves,(0,0,0),1.244,'6d9f90',True)
    roots.append(leaves)
    if night:
        area('Blue hush',(-3.5,-2.3,5.5),221,4.58,(.36,.55,1), (0,.7,.5))
        area('Night light',(2.49*side,-.6,2.39),124,1.89,(1,.51,.206),(1*side,1,1))
        area('Moon',(-1.152,2.581,4.872),138,2.08,(.61,.762,1),(-.46,.1,.1))
    else:
        area('Window',(-2.1,2.48,4.962),306,2.6,(1,.87,.67),(-1.16,-.46,.08))
        area('Key',(-3.672,-3.88,6.454),467,4.56,(1,.89,.78),(0,1.54,.857))
        area('Fill',(4.85,-2.066,4.361),276,3.9,(.8,.9,1),(1,1.43,1.356))
        beam = bpy.data.lights.new('Ray', 'SUN')
        beam.energy = 2.78
        beam.angle = .048
        beam.color = (1,.87,.596)
        source = obj('Ray',beam,None,(-5,-2,6))
        source.rotation_euler = Vector((.88,.49,-1)).to_track_quat('-Z','Y').to_euler()
        for lo,hi in ((-18,-3.98),(-2.68,-2.465),(-1.299,18)):
            x = (lo+hi)/2 + 2.808
            mask = box(None,(-7.058+x*cos(.392),-3.655+x*sin(.392),8.0),
                       (hi-lo,19,.01),PECAN,.002,(0,0,.392))
            mask.visible_camera = mask.visible_diffuse = mask.visible_glossy = False
    return roots
