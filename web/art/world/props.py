"""Free-standing pieces. Their origins are the contact points on the floor."""
from math import pi

from nook import CORAL, CREAM, HONEY, box
from studio import ball, obj, shape, star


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
