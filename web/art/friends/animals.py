"""Original sculpt recipes for the 24 additional myAmgi friends."""
from math import cos, pi, sin

from catalog import ADDITIONS
from sculpt import PINK, SIDES, Toy, bird_foot, hooves, sweep, toes, tuft
from studio import (
    CREAM, INK, RIG, ROSE, TAU, WHITE, ball, camera, crown, curve,
    leaf, lights, mat, obj, shape, star,
)


def puppy(royal):
    t = Toy(royal, [('ffc875','aa592e'), ('9cdafa','5875cc')], bib=WHITE)
    t.limbs(foot=WHITE)
    for s in SIDES:
        ear = t.ear(s,.792,.435,-.31,y=-.03)
        ball('Spaniel ear', ear, (0,-.045,-.342), (.294,.244,.573), t.dark,
             power=.86, taper=-.235, n=56)
    t.patch('Dapple', -.392,.028,.298,.366,t.dark,turn=-.31,taper=.09)
    t.eyes(lift=.032)
    t.blush(lift=.024)
    y = t.muzzle(.326,.226,color=WHITE)
    ball('Open mouth',t.head,(0,y+.012,-.289),(.118,.037,.109),INK)
    ball('Tongue',t.head,(0,y-.013,-.336),(.087,.029,.096),'fc6779',power=.84)
    t.nose(y,-.132,.124)
    t.grin(y-.012,-.127,.166)
    sweep('Wag',t.tail(),[(0,0,0,.09),(.381,0,.067,.126),(.551,0,.28,.137),
                         (.576,0,.518,.118),(.477,0,.668,.006)],t.coat,[(2.25,WHITE)])
    return t, 2.91


def shoulder(t, arm):
    # A small stationary joint keeps a short forearm connected at full reach.
    x = arm.location.x
    ball('Shoulder',t.root,(1.102*x,-.361,.681),(.167,.192,.158),t.coat)


def tiny_paws(t, s, foot, arm):
    shoulder(t,arm)
    ball('Slipper',foot,(0,0,-.04),(.192,.217,.21),CREAM)
    toes(foot,PINK,.097,-.041)
    ball('Short arm',arm,(s*.045,-.121,-.159),(.162,.175,.24),t.coat,(.31,s*.37,0))
    ball('Mitten',arm,(-s*.003,-.21,-.249),(.139,.116,.152),CREAM)


def incisors(parent, y, z):
    for s in SIDES:
        ball('Tooth',parent,(s*.045,y+.019,z-.009),(.041,.036,.064),WHITE,power=.49)


def hamster(royal):
    t = Toy(royal, [('f7a23a','ce6b24'), ('f4a5bf','c56797')],
            radii=(.956,.828,.755),height=1.419,taper=.169)
    t.limbs(build=tiny_paws,stance=.379,shoulder=.463)
    t.round_ears(.658,.573,.174,.179,y=-.112)
    t.patch('Blaze',0,.013,.211,.57,CREAM,taper=.46)
    for s in SIDES:
        ball('Full cheek pouch',t.head,(s*.674,-.401,-.245),(.51,.391,.378),
             CREAM,(0,-s*.18,s*.32),n=64)
        ball('Blush',t.head,(s*.722,-.794,-.14),(.132,.043,.072),ROSE,(.14,0,s*.26))
    y = t.muzzle(.489,.255,-.322)
    t.eyes(.37,.058,.022)
    t.nose(y,-.151,.078,'d05d5c')
    incisors(t.head,y-.009,-.299)
    t.grin(y-.018,-.134)
    return t, 2.73


def down(t, s, foot, arm):
    bird_foot(foot)
    ball('Downy wing',arm,(s*.171,-.057,-.143),(.191,.219,.387),t.coat,
         (.04,-s*.84,0),taper=-.18,n=48)


def chick(royal):
    t = Toy(royal, [('ffda3a','ffab16'), ('ff9979','f85b60')],
            radii=(.931,.815,.846),height=1.493,taper=.121,bib='fff5c5')
    t.limbs(build=down,stance=.328)
    for i, (x,a,h) in enumerate([(-.16,-.86,.209),(.006,-.28,.296),(.165,.626,.237)]):
        tuft(t.head,(x,.012,.828),a,(.109,.102,h),t.dark if i == 0 else t.coat)
    t.eyes(.354,-.048)
    t.blush(.542,-.196,color='ff805a')
    ball('Bill',t.head,(0,-.845,-.143),(.179,.152,.108),mat('ff9220','satin'),taper=-.19,n=48)
    ball('Bill lower',t.head,(0,-.836,-.21),(.132,.131,.076),'eb6323')
    t.crown = (.102,-.405,.728)
    return t, 2.98


def pig(royal):
    t = Toy(royal, [('ff9cab','a75362'), ('d4aeff','744581')],power=.792,bib='ffe6d8')
    t.limbs(build=hooves)
    for s in SIDES:
        ear = t.ear(s,.676,.577,.75,y=-.038)
        for k, shade in ((1,t.coat),(.67,'ee617e')):
            outline = [(-.303,-.116),(.29,-.116),(.189,.246),(.05,.422),(-.103,.457),(-.238,.21)]
            shape('Folded ear',ear,(0,-.131 if k<1 else 0,0),
                  [(x*k,z*k) for x,z in outline],.321*k,.097*k,shade)
        ball('Fold',ear,(s*.149,-.109,.263),(.149,.138,.246),t.coat,(.15,-s*.42,0),taper=.28)
    t.eyes(.423)
    t.blush(.602,-.219,color='fe607d')
    t.muzzle(.274,.183,-.163,'ff6d86',.193,.816)
    for s in SIDES:
        ball('Nostril',t.head,(s*.101,-.954,-.156),(.045,.024,.076),
             'a53755',(0,s*.079,s*.26))
    curve('Smile',t.head,[(x,t.front(x,z)-.013,z)
                         for x,z in [(-.116,-.365),(0,-.404),(.116,-.365)]],.018,INK)
    knots = [(0,0,0,.055),(.36,0,.095,.054),(.514,0,.29,.055),(.421,-.02,.454,.054),
             (.324,-.06,.388,.055),(.434,-.1,.27,.055),(.66,-.115,.36,.055),(.725,-.1,.46,.033)]
    tail = t.tail(.505,.19,.203)
    sweep('Corkscrew',tail,knots,t.coat)
    ball('Tail end',tail,knots[-1][:3],(.033,)*3,t.coat)
    return t, 2.91


def fleece(parent, center, radii, count, size, wool, phase=0):
    for i in range(count):
        a = TAU*i/count + phase
        x,y,z = center
        ball('Wool curl',parent,(x+radii[0]*sin(a),y,z+radii[1]*cos(a)),
             tuple(c*(1+.066*cos(5*a)) for c in size),wool,n=40)


def sheep(royal):
    wool = 'fffaf0' if not royal else 'ffacbf'
    t = Toy(royal, [('f6c79a','804535'), ('ffe1bb','a0585b')],
            radii=(.835,.798,.696),height=1.435,suit=wool,bib=wool)
    fleece(t.head,(0,.06,.049),(.844,.717),17,(.241,.368,.261),wool)
    fleece(t.root,(0,.03,.54),(.542,.344),11,(.212,.467,.211),wool)
    t.limbs(build=hooves)
    for s in SIDES:
        ear = t.ear(s,.819,.212,1.91,y=-.234)
        ball('Woolly ear',ear,(0,0,.22),(.181,.15,.34),t.coat,taper=.13)
        ball('Inner ear',ear,(0,-.086,.231),(.113,.086,.243),PINK)
    for x in (-.517,-.272,0,.272,.517):
        ball('Fringe',t.head,(x,-.366,.593-.18*abs(x)),(.237,.273,.231+.06*cos(x*11)),wool,n=48)
    t.eyes(.33,-.059)
    t.blush(.527,-.207)
    t.nose(-.797,-.166,.082,'83453c')
    t.grin(-.791,-.155,.114)
    t.crown = (.025,-.462,.786)
    return t, 2.96


def whiskers(t, x, z, length, *, muzzle=False):
    for s in SIDES:
        for k in (-1,1):
            y = -.82 if muzzle else t.front(x,z+k*.038)
            drop = .069 if muzzle else .015
            curve('Whisker',t.head,[(s*x,y,z+k*.038),
                                   (s*(x+length*.46),y+.023,z+k*.071-drop*.791),
                                   (s*(x+length),y+.119,z+k*.111-drop)],.013,t.dark)


def mouse(royal):
    t = Toy(royal, [('a3a9ca','675776'), ('ffb682','915452')],
            radii=(.877,.813,.76),taper=.038,bib=WHITE)
    t.limbs(build=tiny_paws,stance=.397,shoulder=.478)
    t.round_ears(.786,.607,.466,.459,depth=.212,inner='ff96ad')
    t.eyes(.345)
    t.blush(.532,-.179)
    y = t.muzzle(.277,.202,-.224,WHITE,.209)
    t.nose(y,-.151,.091,'e65b7e')
    incisors(t.head,y,-.307)
    t.grin(y-.026,-.152,.137)
    whiskers(t,.62,-.244,.41)
    tail = t.tail()
    curve('Pink tail',tail,[(0,0,0),(.393,.03,-.017),(.695,0,.084),
                           (.744,-.05,.328),(.598,-.073,.385),(.535,-.076,.317)],.041,'f28494')
    return t, 3.04


def panda(royal):
    t = Toy(royal, [('fffbec','3a3348'), ('cefff1','286384')],
            height=1.446,radii=(.992,.821,.797),taper=.119,bib=WHITE)
    t.limbs(t.dark,t.dark)
    t.round_ears(.657,.645,.286,.306,t.dark,None,y=.017)
    for s in SIDES:
        t.patch('Panda patch',s*.374,-.086,.229,.292,t.dark,turn=-s*.534)
    t.eyes(z=-.048,lift=.036,rim='bfaeb4' if not royal else 'b1dee4')
    t.blush(.613,-.224,.028)
    y = t.muzzle(.256,.194,-.224,WHITE,.117)
    t.nose(y,-.17,.093,'312335')
    t.grin(y-.004,-.156,.118)
    # The sprig and the cane at the opposite paw break up the round outline.
    sprig = obj('Bamboo',None,t.head,(-.761,-.274,.451),(-.174,-.229,-.31))
    leaf(sprig,(-.151,0,.061),.236,-1.333,'78c944')
    leaf(sprig,(-.022,-.008,.146),.209,.023,'afe638')
    ball('Leaf joint',sprig,(0,-.017,0),(.073,.049,.056),'4fa82a')
    bamboo(RIG['Paw1'], t.dark)
    return t, 2.87


def bamboo(arm, fur):
    cane = obj('Bamboo stem',None,arm,(.287,-.119,-.174),(.221,.819,.043))
    for z,h in [(-.188,.10),(0,.146),(.249,.146)]:
        ball('Bamboo cane',cane,(0,0,z),(.083,.083,h),'85cb4b',power=.346,n=40)
    for z in (-.123,.123,.35):
        ball('Bamboo node',cane,(0,0,z),(.094,.094,.026),'d8f57e',power=.617)
    leaf(cane,(-.09,0,.506),.218,-.525,'58c563')
    leaf(cane,(.117,-.013,.447),.194,.86,'b2e537')
    ball('Thumb',arm,(.236,-.19,-.156),(.144,.1,.124),fur,(.1,.5,0))


def koala(royal):
    t = Toy(royal, [('a7b8d1','443042'), ('c8a1f0','493460')],
            radii=(.951,.802,.793),power=.832,bib=WHITE)
    t.limbs(foot=WHITE)
    for s in SIDES:
        ear = t.ear(s,.916,.37,.25)
        ball('Fuzzy ear',ear,(0,0,0),(.414,.255,.437),t.coat,n=48)
        for j in range(7):
            a = -.24 + j*.498
            ball('Ruff',ear,(s*.339*sin(a),-.014,.363*cos(a)),
                 (.132,.177,.142),t.coat)
        ball('Ear lining',ear,(0,-.154,0),(.303,.138,.334),WHITE,n=48)
        ball('Ear blush',ear,(s*.002,-.212,.005),(.219,.103,.231),'ffc2b3',n=40)
    t.eyes(.394,-.047)
    t.blush(.569,-.198)
    ball('Koala nose',t.head,(0,-.798,-.039),(.153,.145,.214),mat(t.dark,'satin'),
         power=.823,taper=.152,n=56)
    t.smile(-.785,-.296,.116)
    return t, 2.965


def tapered_ears(t, x, z, w, h, tilt, *, rim=None, inside=PINK, y=0):
    for s in SIDES:
        ear = t.ear(s,x,z,tilt,y=y)
        ball('Ear',ear,(0,0,h*.36),(w,.191,h),rim or t.coat,
             power=.92,taper=.486,n=48)
        ball('Inner ear',ear,(0,-.115,h*.386),(w*.638,.108,h*.69),inside,
             power=.93,taper=.541,n=48)


def squirrel(royal):
    t = Toy(royal, [('f58a33','a33f22'), ('88e0c8','257d91')],
            radii=(.905,.796,.759),height=1.444,taper=.151)
    t.limbs(foot=CREAM)
    tapered_ears(t,.607,.547,.201,.363,.405,inside='ffbf9b')
    for s in SIDES:
        t.patch('Chipmunk stripe',s*.199,.548,.058,.161,t.dark,turn=s*.37)
        ball('Cheek pouch',t.head,(s*.504,-.406,-.343),(.428,.342,.294),
             CREAM,(0,-s*.08,s*.486),n=56)
        ball('Blush',t.head,(s*.557,-.708,-.199),(.119,.051,.069),ROSE,(-.356,0,s*.23))
    t.patch('Blaze',0,.484,.077,.231,CREAM,taper=-.34)
    t.eyes(.347,.012)
    y = t.muzzle(.423,.221,-.289,depth=.149)
    t.nose(y,-.135,.084)
    incisors(t.head,y,-.295)
    t.grin(y-.016,-.145)
    tail = t.tail(.366,.484,.29)
    # A large, turned-over plume. The pale stroke follows the outside of the curl.
    sweep('Plume',tail,[(0,0,0,.152),(.443,0,.077,.236),(.694,.02,.459,.291),
                        (.707,.032,.964,.348),(.48,.059,1.236,.318),
                        (.198,.046,1.19,.207),(.115,.03,.949,.005)],t.coat,flat=.89)
    sweep('Tail blaze',tail,[(.452,-.189,.053,.004),(.801,-.235,.485,.077),
                             (.803,-.247,.931,.103),(.54,-.198,1.307,.113),
                             (.307,-.175,1.376,.01)],CREAM,flat=.9)
    return t, 3.156


def raccoon(royal):
    t = Toy(royal, [('9c9cae','393049'), ('d593af','6c365e')],
            radii=(.993,.802,.779),taper=.155,bib=WHITE)
    t.limbs(t.dark,t.dark)
    tapered_ears(t,.716,.563,.268,.355,.782,rim=t.dark,inside=CREAM)
    t.patch('Bandit mask',0,-.054,.77,.145,t.dark)
    for s in SIDES:
        t.patch('Brow',s*.437,.156,.333,.124,WHITE,turn=s*.052)
        t.patch('Eye mask',s*.444,-.072,.376,.235,t.dark,turn=-s*.26,lift=.013)
    t.eyes(.399,-.068,.054,rim='ac95a9')
    t.blush(.612,-.244,.042)
    y = t.muzzle(.305,.218,-.255,WHITE,.183)
    t.nose(y,-.194,.111)
    t.grin(y,-.189)
    sweep('Ringed tail',t.tail(.4,.279,.227),
          [(0,0,0,.127),(.345,0,.066,.211),(.667,.016,.192,.247),
           (.881,.024,.406,.219),(1.005,.036,.613,.127),(1.039,.04,.704,.05),
           (1.043,.04,.722,.002)],
          t.dark,[(.73,t.coat),(1.47,t.dark),(2.09,t.coat),(2.74,t.dark)],flat=.933)
    return t, 3.19


def hedgehog(royal):
    t = Toy(royal, [('ffe0ad','773727'), ('ffd6cf','963f76')],
            radii=(.829,.793,.715),height=1.431,taper=.126)
    t.limbs(hand=t.coat,foot='eaa079' if not royal else 'ed8aa6')
    ball('Prickle mantle',t.head,(0,.195,.043),(1.112,.662,.97),t.dark,n=64)
    for layer, count, radius, col in [(0,15,1.019,t.dark),(1,13,.883,'ac5b2e' if not royal else 'd7638d')]:
        for i in range(count):
            a = (i-(count-1)/2)*4.46/(count-1)
            if layer == 1:
                a += .047
            x = sin(a)*radius
            z = cos(a)*radius*.861+.053
            ball('Rounded quill',t.head,(x,.077-.235*layer,z),
                 (.166,.233,.275-.051*layer),col,(0,a,0),taper=.531,n=40)
    t.round_ears(.707,.254,.168,.178,y=-.337)
    t.eyes(.322,-.054)
    t.blush(.507,-.183,color='f87e74')
    y = t.muzzle(.244,.179,-.198,CREAM,.29)
    t.nose(y,-.148,.108,'311f2a')
    t.grin(y-.006,-.145,.121)
    return t, 3.12


def clam_paws(t, s, foot, arm):
    shoulder(t,arm)
    ball('Hindpaw',foot,(0,0,-.009),(.216,.252,.26),t.dark)
    toes(foot,t.dark,.117,.063)
    ball('Arm',arm,(-s*.036,-.14,-.177),(.177,.208,.306),t.coat,(.32,s*.565,0))
    ball('Clasp',arm,(-s*.172,-.302,-.263),(.141,.162,.152),t.dark)


def otter(royal):
    t = Toy(royal, [('c47a43','79422e'), ('72b9c7','355477')],
            radii=(.943,.81,.754),height=1.438,taper=.029)
    t.limbs(build=clam_paws,stance=.394,shoulder=.441)
    t.round_ears(.879,.24,.179,.192,inner=t.dark,y=-.054,depth=.144)
    t.patch('Cream chin',0,-.354,.674,.283,CREAM)
    for s in SIDES:
        ball('Whisker pad',t.head,(s*.156,-.792,-.229),(.231,.153,.174),CREAM,n=48)
        for x,z in ((.194,-.197),(.254,-.239),(.174,-.26)):
            ball('Freckle',t.head,(s*x,-.94+.17*(x-.178),z),(.019,.014,.018),t.dark,n=20)
    t.eyes(.394,-.017)
    t.blush(.578,-.178,.023)
    t.nose(-.932,-.133,.139)
    t.grin(-.939,-.141,.139)
    sweep('River tail',t.tail(),[(0,0,0,.145),(.31,0,.019,.17),(.612,0,.077,.146),
                               (.821,0,.25,.085),(.889,0,.413,.002)],t.coat,flat=1.25)
    # The shell stays in the lap when one paw waves.
    shell = obj('Scallop',None,t.root,(0,-.681,.328),(.13,0,0))
    for i in range(-2,3):
        a = i*.439
        ball('Shell flute',shell,(.128*sin(a),.012*abs(i),.128*cos(a)),(.072,.049,.159),
             '48c9df' if i%2 else '90ecf2',(0,a,0),taper=-.31)
    ball('Pearl',shell,(0,-.041,.016),(.068,.055,.067),mat(WHITE,'satin'))
    return t, 2.97


def owl_wings(t, s, foot, arm):
    bird_foot(foot)
    ball('Wing',arm,(s*.19,-.081,-.156),(.212,.193,.399),t.dark,(0,-s*.611,0),n=48)
    for k in range(3):
        ball('Pinion',arm,(s*(.126+.101*k),-.168,-.269+.068*k),
             (.108,.096,.221),t.coat,(0,-s*.782,0),taper=-.331)


def owl(royal):
    t = Toy(royal, [('b77151','733e47'), ('5961af','342f6c')],
            radii=(.974,.814,.829),height=1.48,power=.807,taper=.041)
    t.limbs(build=owl_wings,stance=.308)
    for s in SIDES:
        ear = t.ear(s,.71,.624,.759)
        tuft(ear,(s*.04,0,.109),.331*s,(.172,.185,.464),t.dark)
        tuft(ear,(s*.04,-.105,.085),.29*s,(.137,.147,.372),t.coat)
        t.patch('Facial disc',s*.359,-.019,.433,.468,CREAM,turn=s*.229,depth=.052)
        ball('Chest feather',t.root,(s*.142,-.641,.523),
             (.061,.029,.096),t.coat,(0,-s*.588,s*.21),taper=-.219)
    ball('Chest feather',t.root,(0,-.626,.395),(.061,.033,.091),t.coat,taper=-.3)
    t.eyes(.36,.008,.143,scale=1.34)
    for s in SIDES:
        eye = RIG[f'Eye{s}']
        ball('Iris',eye,(0,.077,0),(.233,.072,.247),'f9a527',n=56)
        ball('Chestnut rim',eye,(0,.028,0),(.19,.054,.209),t.dark,n=56)
    t.blush(.59,-.235,.05)
    ball('Hooked beak',t.head,(0,-.895,-.176),(.116,.122,.154),
         mat('ff9f19','satin'),(.19,0,0),taper=-.428,n=48)
    return t, 3.035


def deer(royal):
    t = Toy(royal, [('eea056','814332'), ('ff9caa','9a4658')],
            radii=(.91,.795,.808),taper=.041)
    t.limbs(build=hooves,stance=.42)
    tapered_ears(t,.79,.411,.209,.401,1.18,inside='ffb393',y=-.024)
    for s in SIDES:
        fork = obj('Antler',None,t.head,(s*.435,.013,.563))
        curve('Velvet antler',fork,[(0,0,0),(s*.096,.008,.293),(s*.253,.011,.468),
                                   (s*.285,.009,.679)],.087,t.dark)
        curve('Tine',fork,[(s*.141,.012,.376),(s*.046,.012,.489),
                          (s*.032,0,.613)],.064,t.dark)
        curve('Tine',fork,[(s*.252,0,.474),(s*.433,.006,.487),
                          (s*.484,.006,.563)],.061,t.dark)
        for x,z,r in ((.471,.347,.071),(.306,.459,.061),(.615,.205,.054)):
            t.patch('Dapple',s*x,z,r,r*1.136,WHITE)
    t.eyes(.378,-.056)
    t.blush(.575,-.195)
    t.patch('Bib',0,-.368,.637,.341,CREAM,taper=.377)
    y = t.muzzle(.277,.21,-.249,CREAM,.176)
    t.nose(y,-.162,.113,'362633')
    t.grin(y-.002,-.161)
    return t, 3.235


def alpaca_legs(t, s, foot, arm):
    shoulder(t,arm)
    hooves(t,s,foot,arm)
    for k in range(3):
        ball('Cuff',arm,(s*(.04+k*.073),-.135,-.204+.049*k),(.109,.119,.116),t.coat)


def alpaca(royal):
    t = Toy(royal, [('fff0d6','a36a53'), ('c6a6f2','704a8f')],
            radii=(.782,.695,.647),height=1.814,taper=.087,bib=WHITE)
    ball('Neck',t.root,(0,-.034,1.092),(.445,.42,.692),t.coat,n=48)
    t.limbs(build=alpaca_legs,stance=.428)
    tapered_ears(t,.572,.478,.149,.492,.313,inside='ffab9c')
    for s in SIDES:
        for i in range(3):
            ball('Fleece',t.root,(s*(.339+.038*i),-.123,.798+.16*i),(.161,.226,.159),t.coat)
        for k in range(3):
            ball('Side curl',t.head,(s*(.635+.038*k),-.103,-.258+.169*k),
                 (.188,.279,.195),t.coat)
    fleece(t.head,(0,-.11,.564),(.466,.108),8,(.233,.352,.217),t.coat)
    ball('Topknot',t.head,(0,-.255,.619),(.277,.31,.261),t.coat,n=48)
    t.eyes(.322,-.013)
    t.blush(.513,-.151)
    y = t.muzzle(.296,.227,-.201,'ffd4ac',.176)
    t.nose(y,-.123,.081,'733c45')
    t.grin(y,-.115,.102)
    t.crown = (.021,-.429,.723)
    return t, 3.352


def paddles(t, s, foot, arm):
    ball('Flipper',arm,(s*.214,-.087,-.187),(.167,.193,.407),t.coat,
         (.12,-s*.828,0),taper=-.24,n=40)
    ball('Paddle',foot,(0,-.011,-.044),(.231,.233,.179),t.coat,
         (0,-s*.364,0),taper=.15,n=40)


def turtle(royal):
    t = Toy(royal, [('9dde62','1f9c68'), ('64e3de','276c9c')],
            radii=(.896,.767,.703),height=1.338,power=.811,taper=.048,bib='ffdb82')
    t.limbs(build=paddles,stance=.363)
    shell = obj('Carapace',None,t.root,(.115,.342,.735),(0,-.05,.239))
    ball('Shell',shell,(0,0,0),(1.081,.497,.719),t.dark,power=.843,n=64)
    for s in SIDES:
        for i in range(3):
            a = .612*(i-1)
            ball('Scute',shell,(s*.909*cos(a),-.222,.541*sin(a)),
                 (.178,.117,.211),'84c84a' if not royal else '3cbace',
                 (0,s*a,s*.648),power=.662,n=40)
    edge = [(1.07*cos(i*TAU/40),-.091,.716*sin(i*TAU/40)) for i in range(41)]
    rim = curve('Golden rim',shell,edge[:-1],.068,'f5bf48',ends=False)
    rim.data.splines[0].use_cyclic_u = True
    for i in range(2):
        z = .403+.166*i
        curve('Plastron',t.root,[(-.229,-.601,z),(0,-.65,z-.068),(.229,-.601,z)],.014,'de8b33')
    t.eyes(.364,.017)
    t.blush(.552,-.134)
    t.smile(-.771,-.136,.207)
    for s in SIDES:
        t.patch('Nostril',s*.071,-.052,.019,.026,t.dark)
        for x,z,r in ((.523,.301,.07),(.674,.197,.056),(.45,.184,.038)):
            t.patch('Speckle',s*x,z,r,r*.95,t.dark)
    return t, 2.795


def big_cat(t, nose_color):
    for s in SIDES:
        ball('Jowl',t.head,(s*.129,-t.ry,-.244),(.214,.136,.172),CREAM,n=48)
    t.eyes(.365,-.022)
    t.blush(.554,-.164)
    t.nose(-t.ry-.129,-.148,.106,nose_color)
    t.grin(-t.ry-.136,-.146,.135)


def tiger(royal):
    t = Toy(royal, [('ffa126','633031'), ('fff9ed','4a496f')],taper=.104)
    t.limbs(foot=WHITE)
    t.round_ears(.701,.564,.261,.273,color=t.dark,inner=CREAM)
    for s in SIDES:
        t.patch('Brow',s*.349,.208,.113,.054,CREAM,turn=-s*.199)
        for i in range(2):
            t.patch('Cheek stripe',s*(.748+.06*i),.172-i*.172,.163,.059,
                    t.dark,turn=-s*.477,taper=.12)
        for i in range(2):
            ball('Sleeve stripe',RIG[f'Paw{s}'],(s*(.219-.058*i),-.052,-.166+.111*i),
                 (.106,.173,.042),t.dark,(0,-s*.493,0))
    for i in (-1,0,1):
        t.patch('Bengal stripe',i*.197,.513+.032*abs(i),.069,.214-.084*abs(i),
                t.dark,turn=i*.325,taper=-.357)
    big_cat(t,'823338')
    tail = t.tail(.417,.21,.241)
    sweep('Tiger tail',tail,[(0,0,0,.112),(.411,0,.024,.136),(.712,0,.218,.132),
                           (.79,0,.53,.132),(.743,.017,.839,.137),(.717,.017,.945,.092),
                           (.707,.017,.984,.002)],t.coat,
          [(1.28,t.dark),(1.727,t.coat),(2.29,t.dark),(2.735,t.coat),
           (3.282,t.dark),(3.717,t.coat),(4.395,t.dark)])
    return t, 3.061


def lion(royal):
    t = Toy(royal, [('ffc44d','d25922'), ('ffbcd6','9455b6')],
            radii=(.863,.808,.752),height=1.505)
    t.limbs(foot=CREAM)
    fleece(t.head,(0,.045,.026),(.913,.813),14,(.303,.379,.323),t.dark,pi/14)
    t.round_ears(.723,.559,.217,.235,inner='fc876c',y=-.249)
    for i in (-1,0,1):
        tuft(t.head,(i*.152,-.456,.647-.03*abs(i)),2.611-i*.112,(.119,.153,.209),t.dark)
    big_cat(t,'6e322a')
    tail = t.tail(.397,.202,.242)
    curve('Lions tail',tail,[(0,0,0),(.475,.024,.031),(.75,.02,.146),(.826,.014,.39)],
          .063,t.coat)
    tuft(tail,(.853,.01,.471),.371,(.152,.121,.279),t.dark)
    t.crown = (.094,-.419,.848)
    return t, 3.114


def redpanda(royal):
    t = Toy(royal, [('ef6033','673036'), ('a179ec','482963')],
            radii=(.937,.81,.749),height=1.444,taper=.126)
    t.limbs(t.dark,t.dark)
    tapered_ears(t,.686,.56,.296,.481,.582,rim=CREAM,inside=t.dark)
    for s in SIDES:
        t.patch('Eyebrow',s*.359,.235,.111,.092,CREAM,turn=s*.326,taper=.2)
        for i in (-1,1):
            tuft(t.head,(s*(.789+i*.027),-.278,-.235+i*.084),s*(1.786-i*.301),
                 (.179,.246,.332),CREAM)
        t.patch('Tear mark',s*.46,-.196,.104,.224,t.dark,turn=-s*.23)
        t.patch('White streak',s*.693,-.213,.187,.231,CREAM,turn=s*.501)
    t.eyes(.346,-.048,.034)
    t.blush(.608,-.219,.036)
    y = t.muzzle(.275,.221,-.25,CREAM,.196)
    t.nose(y,-.193,.104,t.dark)
    t.grin(y,-.189)
    band = 'ffae56' if not royal else 'f9afe2'
    sweep('Striped brush',t.tail(.337,.316,.271),
          [(0,0,0,.178),(.434,0,.071,.241),(.796,0,.241,.267),
           (.974,.01,.53,.232),(1.008,.017,.793,.149),(.977,.018,.944,.054),
           (.965,.018,.973,.002)],
          band,[(.688,t.coat),(1.223,band),(1.823,t.coat),(2.311,band),(2.856,t.coat),(3.58,band)])
    return t, 3.203


def sloth_legs(t, s, foot, arm):
    ball('Foot',foot,(0,0,-.04),(.228,.241,.193),t.dark)
    ball('Forearm',arm,(s*.179,-.108,-.122),(.189,.223,.407),t.dark,
         (.203,-s*.592,0),power=.822,n=48)
    for k in (-1,0,1):
        x = s*(.344+k*.074)
        z = -.362+k*.041
        sweep('Curled claw',arm,[(x,-.202,z,.039),(x,-.263,z-.104,.036),
                                (x-s*.028,-.326,z-.139,.018),(x-s*.047,-.368,z-.139,.003)],CREAM)
        ball('Toenail',foot,(k*.074,-.201,-.068),(.033,.057,.082),CREAM,(.315,0,0))


def sloth(royal):
    t = Toy(royal, [('a87957','684141'), ('72bdaf','386578')],
            radii=(.991,.82,.812),height=1.464,taper=.036,tilt=-.199)
    t.limbs(build=sloth_legs,stance=.402)
    t.patch('Chin',0,-.213,.674,.401,CREAM,depth=.023)
    for s in SIDES:
        t.patch('Mask',s*.304,-.011,.481,.552,CREAM,turn=-s*.229,lift=.022,depth=.023)
        t.patch('Eye stripe',s*.472,-.103,.331,.168,t.dark,turn=s*.525,lift=.047)
    for x in (-.136,.023,.162):
        tuft(t.head,(x,0,.761),.712+1.45*x,(.106,.168,.178),t.coat)
    t.eyes(.346,-.015,.078,rim='b58468' if not royal else '82bcb0')
    t.blush(.528,-.278,.071)
    t.nose(-.883,-.102,.102,'47272e')
    curve('Smile',t.head,[(x,t.front(x,z)-.05,z)
                         for x,z in [(-.217,-.236),(0,-.301),(.217,-.236)]],.019,INK)
    return t, 2.828


def seal_flippers(t, s, foot, arm):
    ball('Haunch',foot,(0,.077,-.04),(.311,.248,.198),t.coat,(.07,s*.431,0))
    ball('Fore flipper',arm,(s*.08,-.152,-.267),(.161,.153,.461),t.coat,
         (-.156,-s*.619,0),taper=.21,n=48)
    for k in (-1,1):
        ball('Flipper tip',arm,(s*.319+k*.059,-.198,-.587),
             (.072,.107,.122),t.coat,(0,-s*.637,0))


def seal(royal):
    t = Toy(royal, [('f2f7ff','647ca6'), ('ffcbe2','ad5282')],
            radii=(.906,.789,.779),height=1.398,taper=.048,bib=WHITE)
    t.limbs(build=seal_flippers,stance=.332,shoulder=.396)
    tail = t.tail(.363,.173,.293)
    sweep('Seal tail',tail,[(0,0,0,.312),(.282,0,-.004,.277),(.543,0,.041,.139),
                           (.662,0,.176,.116)],t.coat)
    for i in (-1,1):
        a = .496+i*.567
        ball('Hind flipper',tail,(.667+.167*sin(a),0,.136+.168*cos(a)),
             (.137,.155,.298),t.coat,(0,a,0),taper=-.184,n=48)
    for s in SIDES:
        ball('Muzzle',t.head,(s*.122,-.758,-.211),(.199,.162,.152),WHITE,n=48)
        for x,z,r in ((.624,.316,.051),(.731,.147,.04),(.576,.211,.029)):
            t.patch('Spot',s*x,z,r,r*.94,'b8c8e1' if not royal else 'f294bf')
    t.eyes(.35,-.025)
    t.blush(.552,-.16)
    t.nose(-.91,-.129,.107,t.dark)
    t.grin(-.92,-.117,.125)
    whiskers(t,.211,-.278,.574,muzzle=True)
    return t, 2.975


def capybara_feet(t, s, foot, arm):
    ball('Foot',foot,(0,.005,-.027),(.213,.241,.191),t.dark)
    toes(foot,t.dark,.108,.002)
    ball('Foreleg',arm,(s*.057,-.046,-.176),(.169,.169,.278),t.coat,(.17,-s*.19,0))
    ball('Palm',arm,(s*.087,-.098,-.343),(.154,.175,.127),t.dark)


def capybara(royal):
    t = Toy(royal, [('cd8549','7e4837'), ('ffcc73','af5851')],
            radii=(.944,.812,.772),power=.662,taper=.087,bib='f3bd85')
    t.limbs(build=capybara_feet,stance=.36)
    t.round_ears(.724,.642,.156,.189,color=t.dark,inner=t.coat,turn=.52,y=-.024)
    t.eyes(.489,-.042,scale=.916)
    t.blush(.616,-.233,color='ff977c')
    y = t.muzzle(.411,.281,-.188,t.dark,depth=.232,power=.684)
    for s in SIDES:
        ball('Nostril',t.head,(s*.096,y,-.131),(.055,.027,.036),
             '412231',(0,-s*.315,0))
    curve('Mouth',t.head,[(0,y,-.168),(0,y-.012,-.274)],.015,INK)
    curve('Mouth',t.head,[(-.118,y,-.277),(0,y-.007,-.268),(.118,y,-.277)],.016,INK)
    if not royal:
        ball('Tangerine',t.head,(.036,-.039,.919),(.251,.236,.201),
             mat('ff8c14','satin'),power=.87,n=48)
        leaf(t.head,(.178,-.053,1.114),.156,1.248,'65b737')
        curve('Stem',t.head,[(.036,-.037,1.075),(-.003,-.04,1.17)],.021,'517b36')
    return t, 3.042


def unicorn(royal):
    t = Toy(royal, [('fff8f7','ec789b'), ('b29bfd','7464d6')],taper=.084,bib='ffe3ed')
    hair = ['ff79af','ffc86c','61dbd4','ac83ff'] if not royal else ['66ebe8','71a8ff','fc90ce','fff599']
    t.limbs(build=hooves,stance=.426)
    tapered_ears(t,.579,.606,.202,.394,.395,inside='ffb4c2')
    tail = t.tail(.457,.138,.177)
    for i, col in enumerate(hair):
        sweep('Rainbow tail',tail,[
            (0,.021*i,.109*i,.119),(.434,.01*i,.021+.117*i,.13),
            (.764-.062*i,.013*i,.117+.112*i,.125),
            (.924-.093*i,.012*i,.309+.087*i,.101),
            (1.003-.097*i,.01*i,.548+.075*i,.004)],col)
    for i in range(3):
        x = .68+i*.071
        sweep('Mane',t.head,[(x,.142,.646,.099),(x+.137,.159,.474,.161),
                             (x+.207,.22,.065,.159),(x+.241,.222,-.202,.138),
                             (x+.106,.227,-.473+.047*i,.003)],hair[2-i])
    for i in range(3):
        x = .269*i
        sweep('Forelock',t.head,[(.349-x,-.189,.733,.124),(.251-x*.808,-.432,.68,.168),
                                 (.135-x*.683,-.622,.541,.147),(-.007-x*.724,-.696,.403,.083),
                                 (-.096-x*.763,-.698,.378,.002)],hair[2-i])
    horn = obj('Spiral horn',None,t.head,(0,-.262,.765),(-.042,-.119,0))
    sweep('Horn',horn,[(0,0,0,.152),(0,0,.211,.119),(0,0,.439,.072),
                       (0,0,.616,.019),(0,0,.628,.003)],mat('ffb115','metal'))
    spiral = []
    for k in range(77):
        u = k/76
        r = .151-.115*u
        a = u*TAU*3.1
        spiral.append((r*sin(a),-r*cos(a),.041+.498*u))
    curve('Gilt spiral',horn,spiral,.022,mat('ffe987','metal'))
    t.eyes(.377,-.021)
    t.blush(.568,-.196)
    y = t.muzzle(.335,.199,-.21,'ffbdc9' if not royal else 'ffe5cc',.162)
    for s in SIDES:
        ball('Nostril',t.head,(s*.114,y+.014,-.167),(.026,.026,.041),'ac536a')
    t.smile(y,-.252,.104)
    star(t.head,(.582,-.588,.176),.102,'ffbf29',(-.116,.166,.462))
    t.crown = (-.377,-.518,.678)
    return t, 3.338


def dragon_wing(parent, s, skin, lining):
    wing = obj('Bat wing',None,parent,(s*.552,.351,.569),(0,0,.203))
    wing.scale.x = s
    outline = [(-.121,-.088),(.052,-.104),(.208,.019),(.36,.039),(.529,-.061),
               (.584,.146),(.738,.202),(.947,.159),(.884,.477),
               (.688,.723),(.461,.875),(.154,.49)]
    shape('Wing membrane',wing,(0,0,0),outline,.097,.042,lining)
    for pts in [[(0,0),(.195,.56),(.481,.871),(.756,.608),(.936,.185)],
                [(.481,.85),(.564,.418),(.525,-.036)]]:
        curve('Wing spar',wing,[(x,-.04,z) for x,z in pts],.049,skin)


def dragon(royal):
    t = Toy(royal, [('38ceaf','13768b'), ('9367df','4a3793')],
            radii=(.936,.792,.796),height=1.444,bib='ffe78a')
    accent = 'ffb231' if not royal else 'ff85b0'
    t.limbs(foot=t.coat)
    for s in SIDES:
        dragon_wing(t.root,s,t.dark,accent)
        ear = t.ear(s,.759,.319,1.171)
        tuft(ear,(0,0,.174),0,(.216,.158,.352),t.coat)
        tuft(ear,(0,-.127,.194),0,(.129,.056,.246),t.dark)
        sweep('Horn',t.head,[(s*.47,0,.551,.159),(s*.587,.004,.795,.142),
                             (s*.627,.041,1.039,.093),(s*.568,.028,1.189,.003)],
              mat('ffbc36','metal'),[(1.256,mat('ffe99a','satin'))])
        t.patch('Temple scale',s*.533,.221,.072,.062,t.dark)
        t.patch('Temple scale',s*.667,.134,.047,.043,t.dark)
    for i in range(3):
        tuft(t.head,(0,-.48+.233*i,.672+.115*i),-.115*i,
             (.118,.166,.172),accent)
    t.eyes(.369)
    t.blush(.553,-.187)
    y = t.muzzle(.357,.211,-.225,'ffefad',.21)
    for s in SIDES:
        ball('Nostril',t.head,(s*.128,y+.022,-.175),(.044,.037,.046),t.dark)
        tuft(t.head,(s*.141,y+.016,-.351),s*2.973,(.041,.038,.075),WHITE)
    t.smile(y,-.267,.171)
    for i in range(2):
        z = .405+.151*i
        curve('Belly scale',t.root,[(-.25,-.6,z),(0,-.651,z-.066),(.25,-.6,z)],.015,'ef9830')
    t.crown = (.059,-.543,.786)
    return t, 3.321


def make_animal(kind, royal):
    toy, scale = RECIPES[kind](royal)
    if royal:
        crown(toy.head, toy.crown)
        scale = max(scale,3.03)
    camera(scale*.48,scale*1.055)
    lights()


RECIPES = {fn.__name__: fn for fn in (
    puppy, hamster, chick, pig, sheep, mouse,
    panda, koala, squirrel, raccoon, hedgehog,
    otter, owl, deer, alpaca, turtle,
    tiger, lion, redpanda, sloth, seal, capybara,
    unicorn, dragon,
)}
assert set(RECIPES) == set(ADDITIONS)
