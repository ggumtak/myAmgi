"""Five removable costumes, fitted on the actual still rig with Cycles holdouts."""
from contextlib import contextmanager
from math import cos, pi

import bpy

from sculpt import SIDES, sweep
from studio import RIG, WHITE, ball, curve, mat, obj, shape, star, surface


# Head-local x, y, z, tilt and scale. Leave flowers, berries, tufts, horns and
# the tangerine in place, fastening each piece to an unoccupied part of the head.
# The last column is the height of the neck wrap in body coordinates.
#                    ribbon                             beret                       neck
FIT = {
    'bunny':    (( .482,-.42,.676, .29,.96), (-.011,-.218,.754, .09,.84), .734),
    'bear':     (( .58,-.49,.565, .43,.96), (-.103,-.23,.734,-.16,.94), .734),
    'cat':      ((-.585,-.46,.536,-.41,.93), (-.248,-.245,.739,-.21,.9), .734),
    'frog':     (( .628,-.472,.814,.35,.831),( .063,-.177,.663, .15,.88), .754),
    'fox':      ((-.578,-.48,.58,-.32,.93), (-.223,-.25,.749,-.19,.92), .743),
    'penguin':  (( .548,-.457,.527,.48,.93), (-.216,-.364,.817,-.27,.836), .7),
    'puppy':    (( .649,-.442,.437,.493,.99),(-.163,-.215,.753,-.19,.98), .72),
    'hamster':  (( .526,-.476,.512,.27,.92), (-.12,-.266,.696,-.187,.95), .68),
    'chick':    (( .478,-.472,.562,.427,.94),(-.288,-.263,.762,-.3,.969), .72),
    'pig':      (( .537,-.481,.581,.383,.94),(-.069,-.223,.745,-.12,.965), .701),
    'sheep':    (( .613,-.621,.532,.461,1),  (-.178,-.325,.918,-.181,.982), .735),
    'mouse':    (( .612,-.397,.537,.354,1),  (-.028,-.253,.734,-.1,.896), .735),
    'panda':    (( .514,-.456,.54,.343,.94), ( .158,-.252,.748,.205,.907), .682),
    'koala':    (( .681,-.41,.508,.375,.99), (-.172,-.231,.744,-.206,.965), .723),
    'squirrel': ((-.49,-.467,.536,-.359,.95),(-.164,-.282,.724,-.136,.941), .707),
    'raccoon':  (( .533,-.49,.552,.377,.965),(-.142,-.249,.735,-.143,.976), .724),
    'hedgehog': (( .563,-.481,.536,.427,.989),(-.208,-.296,.92,-.228,1.06), .702),
    'otter':    (( .543,-.499,.511,.441,.952),(-.176,-.236,.708,-.249,1), .702),
    'owl':      (( .579,-.475,.614,.379,.935),(-.153,-.26,.77,-.169,.967), .712),
    'deer':     (( .736,-.319,.523,.306,.85),( .021,-.321,.764,-.097,.806), .72),
    'alpaca':   (( .545,-.438,.47,.391,.914),(-.054,-.357,.782,-.11,.828), 1.126),
    'turtle':   (( .479,-.527,.499,.432,.95),(-.157,-.23,.65,-.249,.972), .654),
    'tiger':    (( .611,-.412,.545,.388,.914),(-.169,-.24,.747,-.179,.964), .724),
    'lion':     (( .739,-.487,.454,.56,1.023),(-.195,-.322,.965,-.214,1.023), .729),
    'redpanda': ((-.588,-.427,.565,-.313,.951),(-.161,-.228,.697,-.15,.938), .71),
    'sloth':    (( .555,-.518,.55,.316,.946),(-.157,-.265,.757,-.31,.966), .694),
    'seal':     (( .516,-.441,.516,.42,.92), (-.155,-.234,.728,-.212,.98), .662),
    'capybara': (( .617,-.444,.602,.279,.93),(-.498,-.347,.731,-.439,.82), .705),
    'unicorn':  (( .632,-.524,.558,.365,.931),(-.498,-.402,.708,-.382,.771), .72),
    'dragon':   (( .667,-.397,.465,.461,.891),(-.369,-.357,.739,-.296,.791), .691),
}


def pin(kind, index):
    x,y,z,tilt,scale = FIT[kind][index]
    pitch = -.513 if index == 0 else -.123
    pin = obj('Pin',None,RIG['Head'],(x,y,z),(pitch,tilt,.52*x))
    pin.scale = (scale,)*3
    return pin


def ribbon(kind):
    pinning = pin(kind,0)
    ball('Ribbon clip',pinning,(0,.093,0),(.076,.135,.071),'b71b4c')
    for s in SIDES:
        ball('Silk loop',pinning,(s*.187,0,.022),(.155,.099,.189),
             mat('ff3b75','satin'),(0,s*1.404,0),power=.808,taper=-.274,n=48)
        ball('Pinch',pinning,(s*.131,-.087,.01),(.057,.021,.022),
             'ce1951',(0,-s*.087,0))
        shape('Ribbon tail',pinning,(s*.083,-.013,-.128),
              [(-.08,-.149),(0,-.096),(.08,-.149),(.063,.095),(-.062,.095)],
              .085,.021,'e61751',(0,-s*.458,0))
    ball('Knot',pinning,(0,-.061,0),(.113,.091,.12),mat('f31b60','satin'),power=.808)
    star(pinning,(0,-.156,0),.098,'ffd34a',(0,-.113,0))


def hat(kind):
    seat = pin(kind,1)
    ball('Band',seat,(0,0,.011),(.446,.374,.093),'123777',power=.633,n=64)
    ball('Piping',seat,(0,0,.042),(.449,.389,.026),mat('ffd245','metal'),power=.613,n=64)
    ball('Beret',seat,(-.053,.002,.172),(.543,.432,.201),
         mat('3863da','satin'),(0,-.07,0),power=.76,taper=.117,n=64)
    ball('Stem',seat,(-.136,0,.37),(.065,.061,.099),'16449d',(0,-.27,0))
    star(seat,(.141,-.418,.189),.127,'ffcf36',(-.173,.133,.245))


def scarf(kind):
    h = FIT[kind][2]
    scale = .814 if kind == 'alpaca' else 1
    scarf = obj('Scarf',None,RIG['Body'],(0,-.064,h))
    scarf.scale = (scale,)*3
    berry, cream = 'ec3047','ffecbf'
    over_scarf = kind in ('fox','penguin','frog')
    over_bow = kind in ('bunny','bear','cat')
    width = .713 if over_scarf else .68
    ball('Lower fold',scarf,(0,-.053,-.011),(width,.751,.164 if over_bow else .142),berry,
         (0,.038,0),power=.75,n=72)
    ball('Fold',scarf,(0,-.073,.078),(.722 if over_scarf else .698,.745,.119),
         'ff4b4a',(0,-.024,0),power=.82,n=72)
    end = obj('Scarf end',None,scarf,(.15,-.786,-.031))
    if over_scarf:
        # A thin lining follows the existing scarf under both folds. This also
        # covers the far shoulder and the sliver beside the old tassel.
        ball('Lining',RIG['Body'],(0,-.063,.787),(.699,.654,.156),berry,n=64)
        ball('Lining tip',RIG['Body'],(.306,-.63,.574),(.127,.08,.226),
             berry,(0,-.48,.23),power=.72)
        end.location.x = .232
        end.location.z = -.009
    elif kind == 'otter':
        end.location.x = .285
        end.rotation_euler.y = -.334
        end.scale = (.94,1,.746)
    else:
        end.scale = (.908,1,.874)
    sweep('Scarf fringe',end,[(0,.02,.05,.136),(.074,-.011,-.055,.149),
                             (.185,.008,-.17,.151),(.251,.057,-.282,.143),
                             (.274,.083,-.331,.115),(.293,.106,-.374,.045),
                             (.296,.109,-.384,.002)],
          berry,[(2.06,cream),(2.472,berry),(2.758,cream),(3.012,berry)],flat=.618)
    star(end,(0,-.094,.016),.108,'ffda53',(.031,.153,.15))


def cape(kind, n=96, m=32):
    # This pleated panel sits behind both arms and any tail. The wavy gold
    # piping and the star pins follow the same surface as the cloth.
    # Move both star pins towards the hem to clear wide tails and the shell.
    broad = kind in ('turtle','squirrel','fox','raccoon','redpanda','otter',
                     'tiger','cat','puppy','lion','unicorn','seal')
    high = kind in ('fox','turtle','squirrel','raccoon','redpanda','dragon','unicorn','seal')
    height = 1.528 if high else 1.217
    span, flare = (.479,.262) if broad else (.473,.399) if high else (.451,.56)
    width = bpy.context.scene.camera.data.ortho_scale * span

    def drape(u, v, lift=0):
        hem = (.008 if broad else .068) + .056*cos(5*pi*u) + .024*u*u
        x = width*u*(.462+.538*v**flare)
        y = .937-.277*u*u+(.043+.064*v)*cos(5*pi*u)-lift
        z = height*(1-v) + v*hem + .118*(1-u*u)*(1-v)
        return x,y,z

    verts = [drape(2*i/n-1,j/m) for j in range(m+1) for i in range(n+1)]
    faces = []
    for j in range(m):
        for i in range(n):
            k = j*(n+1)+i
            faces.append((k,k+n+1,k+n+2,k+1))
    panel = surface('Royal cape',None,(0,0,0),verts,faces,mat('d71a46','satin'))
    panel.modifiers.new('Lining','SOLIDIFY').thickness = .035
    gold = mat('ffc03a','metal')
    curve('Hem',None,[drape(i/36,.943,.003) for i in range(-36,37)],.029,gold)
    u,v,r = (.895,.828,.091) if broad else (.854,.726,.1)
    if kind == 'otter':
        u,v,r = .814,.515,.096
    for s in SIDES:
        curve('Braid',None,[drape(s,j/25,.017) for j in range(26)],.026,gold)
        star(None,drape(u*s,v,.046),r,'ffdf5b',(.035,-s*.135,-s*.122))


def wings(kind, fitted=False):
    up = {'fox':.329,'turtle':.434,'squirrel':.695,'raccoon':.12,'redpanda':.215,
          'dragon':.642,'unicorn':.12,'tiger':.115,'koala':-.071,'puppy':-.052,
          'hamster':-.158}.get(kind,0)
    width = bpy.context.scene.camera.data.ortho_scale*(.471 if up > 0 or kind == 'puppy' else .454)
    # Keep the roots near the shoulders when spreading the tips above a high tail.
    drop = up if up >= .3 else 0
    # Some stars sit on a higher feather, clear of a whisker, ear or bamboo leaf.
    badge = {'squirrel':(1.084,1.181),'tiger':(1.097,1.21),'fox':(1.077,1.064),
             'cat':(1.207,1.212),'puppy':(1.189,.966),'panda':(1.158,1.094),
             'seal':(1.104,.988),'redpanda':(1.178,1.169)}.get(kind)
    for s in SIDES:
        wing = obj('Angel wing',None,None,(0,.967,.075+up))
        wing.scale.x = s*width/1.404
        if kind in ('dragon','lion','squirrel','turtle'):
            wing.scale.z = 1.099
        for i in range(4):
            x = (1.298,1.381,1.355,1.225)[i]
            z = 1.661-.347*i
            feather = obj('Feather',None,wing,(0,-i*.067,0))
            # 옆에서 볼 때도 몸에 닿도록 깃대만 등 쪽으로 휘어 준다.
            base = [(.407,0,.58-drop,.092),(.759,0,.679-.05*i-.613*drop,.191)]
            if fitted:
                base = [(.164,-.775+i*.067,.58-drop,.103),(.685,-.236,.679-.05*i-.613*drop,.18)]
            sweep('Quill',feather,[*base,
                                  (x-.198,0,z-.332+.094*i-.185*drop,.177),
                                  (x-.048,0,z-.116+.031*i,.089),
                                  (x,0,z,.002)],
                  ('c4eaff',WHITE,'91d9ff','4faff2')[i],flat=.653)
        for j in range(3):
            ball('Covert',wing,(.91+.055*j,-.235-.03*j,.986-.162*j-.3*drop),
                 (.116,.084,.334-j*.048),('9fe9fa','d7f7ff',WHITE)[j],
                 (0,.824+.335*j-.53*drop,0),taper=.281,n=40)
        x,z = badge or (1.04,.851)
        y = -.296 if badge else -.371
        if badge or drop:
            ball('Wing pin',wing,(x,y+.122,z),(.042,.136,.042),'ffbe24')
        star(wing,(x,y,z),.115,'ffbe24',(0,.183,0))


PIECES = {'ribbon':ribbon, 'scarf':scarf, 'hat':hat, 'cape':cape, 'wings':wings}


@contextmanager
def dress(kind, item, shadow=False):
    """Either cut the body out of the garment, or let only its shadow reach the body."""
    existing = set(bpy.data.objects)
    body = [ob for ob in existing if ob.type in ('MESH','CURVE')]
    try:
        PIECES[item](kind)
        if shadow:
            for ob in set(bpy.data.objects) - existing:
                ob.visible_camera = False
        else:
            for ob in body:
                ob.is_holdout = True
        yield
    finally:
        for ob in body:
            ob.is_holdout = False
        for ob in set(bpy.data.objects) - existing:
            bpy.data.objects.remove(ob, do_unlink=True)
