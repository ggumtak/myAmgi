"""Free-standing pieces. Their origins are the contact points on the floor."""
from math import cos, pi, sin

from nook import BRASS, CORAL, CREAM, HONEY, MOSS, box, ellipse, lathe, line
from studio import ball, mat, obj, shape, star


def lamp():
    root = obj('Stand',None,None,(0,0,0))
    brass = mat(BRASS,'metal')
    lathe(root,(0,0,0),[(.33,.012),(.369,.048),(.365,.107),(.31,.145),(.147,.164),(.107,.212)],
          MOSS,32)
    ellipse(root,(0,0,.079),.366,.366,.018,HONEY,segments=24)
    lathe(root,(0,0,0),[(.103,.163),(.158,.231),(.107,.298),(.064,.387),(.063,1.474),
                         (.103,1.545)],brass,24)
    ball('Socket',root,(0,0,.49),(.105,.105,.132),'589881',n=16)
    ball('Bulb',root,(0,0,1.387),(.232,.232,.242),mat('ffdc85','light'),n=20)
    shade = mat('ffbc49')
    shade.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = (.96,.35,.03,1)
    shade.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = .52
    lathe(root,(0,0,0),[(.492,1.19),(.545,1.196),(.564,1.246),(.327,1.892),(.3,1.918),
                         (.241,1.925)],shade,96,16,.022)
    for z,r in ((1.223,.554),(1.867,.333)):
        ellipse(root,(0,0,z),r,r,.034,CREAM,16,segments=80)
    for i in range(5):
        angle = -.94+.47*i
        star(root,(.475*sin(angle),-.475*cos(angle),1.482),.079,mat('ffe999','light'),
             (-.345,.122,angle))
    lathe(root,(0,0,0),[(.134,1.919),(.134,1.952),(.08,1.966)],brass,20)
    ball('Button',root,(0,0,1.982),(.098,.098,.105),CORAL,n=20)
    line(root,[(-.236,-.122,1.405),(-.236,-.122,.941)],.012,brass)
    ball('Toggle',root,(-.236,-.122,.923),(.057,.057,.085),CORAL,taper=.18,n=16)
    return root


def folio():
    root = obj('Volume',None,None,(0,0,0))
    ink = '286082'
    box(root,(0,0,.118),(.859,.659,.133),CREAM,.032)
    box(root,(0,-.33,.099),(.835,.005,.017),'df9a51',.002)
    for z in (.047,.19):
        box(root,(0,0,z),(.928,.722,.056),ink,.024)
    box(root,(-.434,0,.119),(.115,.721,.196),'214369',.047)
    for s in (-1,1):
        box(root,(-.434,.261*s,.127),(.121,.036,.202),HONEY,.017)
        box(root,(.029,.283*s,.219),(.734,.022,.011),HONEY,.005)
        box(root,(.029+.356*s,0,.219),(.022,.559,.011),HONEY,.005)
        for sign in (-1,1):
            ball('Stud',root,(.029+.356*s,sign*.279,.223),(.031,.031,.014),CREAM,n=10)
    ball('Seal',root,(.038,0,.218),(.218,.218,.021),'fff2bc',n=28)
    star(root,(.038,0,.254),.171,'f6a021',(-pi/2,-.15,0))
    shape('Ribbon',root,(.242,-.321,.121),[(-.065,-.071),(.065,-.071),(.065,.207),(0,.155),
                                            (-.065,.207)],.027,.008,CORAL,(pi/2+.29,0,.056))
    return root
