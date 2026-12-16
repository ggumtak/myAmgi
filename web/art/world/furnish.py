"""책방 소품의 원점은 바닥. 한 바퀴 돌려 찍은 뒤 같은 메시의 빛을 굽는다."""
from math import cos, pi, sin

import bpy
import numpy as np

from export import export, render, studio_scene
import images
import props
from nook import CREAM, CORAL, HONEY, MAPLE, MOSS, OAK, PECAN, SLOPE, box, ellipse, lathe, line
from room import merge
from studio import ball, camera, lights, mat, obj, star, shape

RED, INK, JADE = 'e74344', '28547a', '28ada1'


def bow(parent,pos,scale=1):
    node = obj('Bow',None,parent,pos)
    node.scale = (scale,)*3
    for s in (-1,1):
        ball('Bow',node,(s*.153,0,.056),(.151,.069,.117),RED,(0,-.36*s,0),.8,n=12)
        box(node,(s*.104,0,-.107),(.096,.064,.281),RED,.02,(0,-s*.487,0))
    ball('Tie',node,(0,-.06,0),(.089,)*3,CORAL,n=12)


def tulip(root):
    box(root,(0,0,.055),(.807,.52,.1),INK,.041)
    box(root,(0,0,.115),(.745,.471,.041),CREAM,.019)
    box(root,(0,0,.452),(.054,.042,.667),MOSS,.018)
    for side in (-1,1):
        shape('Fold',root,(side*.173,0,.365),[(-.047,-.27),(.086,-.111),(.021,.237),(-.084,.011)],
              .055,.02,JADE if side==1 else '729b48',(0,side*.711,0))
    shape('Petals',root,(0,0,.937),[(-.374,.225),(-.142,.076),(0,.302),(.148,.074),(.372,.241),
          (.305,-.154),(.102,-.31),(-.125,-.31),(-.329,-.101)],.083,.02,RED)
    shape('Center',root,(0,-.057,.891),[(-.247,.147),(.043,.089),(.327,.164),(.205,-.202),(-.121,-.265)],
          .056,.014,'ff9768')
    star(root,(.032,-.109,.858),.143,CREAM)


def stamp(root):
    box(root,(-.09,0,.121),(1.04,.836,.23),'725096',.09,(0,0,-.1))
    box(root,(-.09,0,.242),(.894,.711,.06),CREAM,.03,(0,0,-.1))
    lathe(root,(.047,0,0),[(.327,.268),(.362,.307),(.354,.434),(.283,.464),(.178,.467),
          (.126,.521),(.125,.729),(.158,.796)],RED,24)
    ellipse(root,(.047,0,.39),.349,.349,.025,HONEY,segments=20)
    ball('Knob',root,(.047,0,.869),(.284,.284,.236),RED,n=20)
    ball('Pad',root,(.047,-.261,.873),(.105,.031,.071),CREAM,n=12)
    for a in (-.88,0,.88):
        ball('Toe',root,(.047+.127*sin(a),-.218,.87+.127*cos(a)),(.045,.034,.048),CREAM,n=10)


def cushion(root):
    ball('Pouf',root,(0,0,.26),(.932,.771,.263),JADE,power=.68,n=28)
    ellipse(root,(0,0,.248),.928,.77,.029,'a3ffe0',segments=36)
    for i in range(6):
        a = i*pi/3
        ball('Petal',root,(.332*cos(a),.31*sin(a),.489),(.292,.165,.058),CREAM,
             (0,.08,a),n=12)
    ball('Button',root,(0,0,.505),(.214,.214,.077),HONEY,n=16)


def cart(root,count=1,ribbon=False):
    w = .657 if count==1 else .813
    box(root,(0,0,.341),(w*2,.904,.176),OAK,.068)
    for s in (-1,1):
        box(root,(0,s*.416,.545),(w*2,.117,.365),RED,.058)
        box(root,(0,s*.421,.706),(w*2+.062,.141,.079),HONEY,.038)
        box(root,(s*(w-.059),0,.541),(.133,.81,.337),CORAL,.042)
        for sign in (-1,1):
            node = obj('Wheel',None,root,(sign*(w-.205),s*.496,.219),(-pi/2*s,0,0))
            lathe(node,(0,0,0),[(.16,-.083),(.215,-.05),(.218,.048),(.164,.087)],INK,16)
            ball('Hub',node,(0,0,.092),(.109,.109,.039),HONEY,n=12)
    for i in range(count):
        x = (i-(count-1)/2)*.741
        ball('Seat',root,(x,0,.483),(.476 if count==1 else .332,.31,.119),JADE,n=12)
        star(root,(x,-.49,.541),.125,CREAM)
    for y in (-.192,.192):
        line(root,[(w,y,.521),(w+.165,y,.951)],.041,PECAN)
    box(root,(w+.17,0,.964),(.159,.683,.159),JADE,.079)
    if ribbon:
        bow(root,(w+.088,-.352,.911),.823)


def mushroom(root):
    lathe(root,(0,0,0),[(.382,.01),(.447,.046),(.446,.121),(.326,.166),(.274,.206)],MOSS,24)
    lathe(root,(0,0,0),[(.241,.127),(.301,.22),(.283,.344),(.191,.606),(.188,.938),(.227,1.1)],
          'ffe2a8',24)
    ball('Light',root,(0,0,1.063),(.682,.682,.157),mat('ffe77e','light'),n=24)
    lathe(root,(0,0,0),[(.652,1.036),(.73,1.071),(.735,1.172),(.669,1.341),(.528,1.494),
          (.35,1.606),(.164,1.652),(.015,1.655)],'ed4c33',36)
    for i in range(9):
        a = i*2*pi/9
        ball('Dot',root,(.674*sin(a),-.674*cos(a),1.29),(.105,.038,.119),CREAM,(-.403,0,a),n=12)
    for i in range(5):
        a = i*2*pi/5 + .409
        ball('Dot',root,(.343*sin(a),-.343*cos(a),1.588),(.113,.047,.115),CREAM,(-1.06,0,a),n=12)
    line(root,[(.452,-.079,1.035),(.452,-.079,.624)],.019,PECAN)
    ball('Pull',root,(.452,-.079,.577),(.08,.08,.106),RED,n=12)


def case(root):
    box(root,(0,.243,.626),(1.633,.137,1.16),PECAN)
    for s in (-1,1):
        box(root,(s*.785,0,.626),(.134,.688,1.137),OAK,.052)
        for sign in (-1,1):
            ball('Foot',root,(s*.656,sign*.216,.106),(.124,.105,.101),PECAN,n=10)
    for z in (.174,1.126):
        box(root,(0,0,z),(1.794,.792,.147),MAPLE,.067)
    box(root,(0,0,.386),(1.408,.692,.271),OAK,.057)
    ball('Pull',root,(0,-.353,.398),(.167,.101,.094),HONEY,n=12)
    for i,c in enumerate([JADE,INK,HONEY,CORAL,'ac7494','97c960']):
        x,h = -.579+.221*i, (.54,.47,.515,.419,.452,.501)[i]
        node = obj('Spine',None,root,(x,-.049,.487+h/2),(0,.185 if i==5 else 0,0))
        box(node,(0,0,0),(.21,.516,h),c,.034)
        box(node,(0,-.265,h*.259),(.163,.027,.048),CREAM,.011)
    star(root,(.568,-.301,.821),.091,CREAM)


def bell(root,ribbon=False):
    lathe(root,(0,0,0),[(.504,.016),(.536,.059),(.537,.133),(.462,.187),(.325,.193)],INK,24)
    lathe(root,(0,0,0),[(.41,.179),(.482,.225),(.352,.316),(.335,.551),
          (.312,.632),(.215,.754),(.089,.789)],mat('ffba28','metal'),32)
    ellipse(root,(0,0,.241),.454,.454,.027,CREAM,segments=24)
    lathe(root,(0,0,0),[(.079,.726),(.069,.918)],PECAN,12)
    ball('Knob',root,(0,0,.937),(.19,.19,.096),RED,n=18)
    star(root,(0,-.34,.526),.119,CREAM)
    if ribbon:
        bow(root,(.155,-.217,.799),.926)


def spread(root):
    # 둥근 양장 표지 사이로 종이가 조금씩 겹친다.
    desk = obj('Story',None,root,(0,0,.197),(.39,0,0))
    for s in (-1,1):
        panel = obj('Leaf',None,desk,(0,0,0),(0,-s*.135,0))
        box(panel,(s*.427,0,.027),(.872,1.096,.093),INK,.042)
        box(panel,(s*.409,0,.124),(.804,1.013,.137),'ebbb7a',.043)
        box(panel,(s*.415,0,.186),(.808,1.023,.058),CREAM,.027)
        for i,w in enumerate((.534,.62,.425)):
            box(panel,(s*(.107+.5*w),-.154-i*.099,.22),(w,.045,.014),
                'cb8e63' if i else MOSS,.006)
    box(desk,(0,-.075,.174),(.064,1.209,.044),CORAL,.014)
    for s in (-1,1):
        sky = obj('Sky',None,desk,(0,0,0),(0,-s*.135,0))
        box(sky,(s*.411,.214,.219),(.636,.392,.011),'c4ede3',.006)
        ball('Hill',sky,(s*.525,.112,.226),(.177,.079,.018),MOSS,n=12)
        ball('Hill',sky,(s*.297,.093,.227),(.161,.064,.028),JADE,n=12)
        if s<0:
            ball('Sun',sky,(-.285,.296,.243),(.106,.106,.024),HONEY,n=18)
        else:
            for j in (-1,0,1):
                ball('Cloud',sky,(.452+j*.103,.291-.045*abs(j),.244),(.094,.083,.041),CREAM,n=12)


def parcel(root):
    base = obj('Parcel',None,root,(0,0,.412),(-.26,0,0))
    box(base,(0,0,0),(1.06,.467,.779),JADE,.053)
    box(base,(0,0,.314),(1.107,.497,.164),'56d1c4',.035)
    box(base,(0,0,.005),(.132,.516,.816),RED,.033)
    box(base,(0,0,0),(1.084,.504,.124),RED,.023)
    bow(base,(0,-.269,.354),1.105)
    star(base,(.332,-.236,-.169),.127,CREAM)


def build(args):
    scene = studio_scene(args)
    lights()
    camera(.68,2.32,SLOPE)
    nodes = []
    for label, make in [('f0',stamp),('f1',cushion),('f2',cart),('f3',mushroom),('f4',case),
                        ('f5',bell),('f6',lambda root:bell(root,True)),
                        ('f7',lambda root:cart(root,2)),('f8',lambda root:cart(root,2,True)),
                        ('f9',tulip),('f11',spread),('f12',parcel),('f10',None)]:
        root = obj('Prop',None,None,(0,0,0)) if make else props.folio()
        if make:
            make(root)
        atlas = np.zeros((384,384,4),np.float32)
        for k in range(4):
            root.rotation_euler.z = -.18+k*pi/2
            path = args.work / f'{label}-{k}.png'
            if not (args.reuse and path.is_file()):
                render(path,384)
            x,y = k%2*192,k//2*192
            atlas[y:y+192,x:x+192] = images.resize(images.read(path),192)
        images.write(args.out / f'{label}.webp',atlas,91)
        scene.view_settings.view_transform = 'Khronos PBR Neutral'
        scene.view_settings.exposure = -.28
        if not make:
            break
        root.rotation_euler.z = 0
        bpy.context.view_layer.update()
        node = merge(label,[root],False)
        node.hide_render = True
        nodes.append(node)
    for node in nodes:
        node.hide_render = False
    export(args,'a2',nodes, flags=('-kv','-vtf','-vt','14','-si','0.53','-se','0.008'))
