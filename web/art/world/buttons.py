"""종이와 나무로 만든 책방 단추."""
from math import pi
import numpy as np

import images
from nook import CORAL, CREAM, HONEY, MAPLE, MOSS, OAK, box, line
from studio import ball, camera, lights, mat, obj, shape, star
from export import render, studio_scene

PINE, RED, GOLD = '168c83', 'eb4652', 'ffa921'


def storefront(root):
    box(root,(0,0,.681),(1.51,.83,1.26),'ffbb48',.098)
    box(root,(-.263,-.44,.714),(.705,.046,.647),PINE,.023)
    box(root,(-.263,-.47,.759),(.508,.043,.443),'b5effb',.021)
    box(root,(-.263,-.528,.415),(.903,.181,.137),CREAM,.059)
    box(root,(.411,-.453,.536),(.471,.117,.879),MOSS,.051)
    ball('Knob',root,(.295,-.554,.551),(.08,)*3,GOLD)
    for i in range(5):
        x=(i-2)*.356
        color=(RED if i%2==0 else CREAM)
        box(root,(x,-.325,1.341),(.372,.781,.177),color,.074,(.604,0,0))
        ball('Scallop',root,(x,-.66,1.071),(.186,.117,.164),color,power=.88)
    star(root,(0,-.21,1.521),.28,GOLD,(-.19,.11,0))


def brush(root):
    board=obj('Color',None,root,(-.144,.01,.808),(-.268,.257,0))
    ball('Palette',board,(0,0,0),(.747,.235,.761),MAPLE,power=.85)
    for x,z,color in [(-.485,.085,PINE),(-.275,.434,RED),(.21,.482,CREAM),(-.183,-.397,GOLD)]:
        ball('Paint',board,(x,-.223,z),(.17,.101,.176),color)
    ball('Thumb',board,(.231,-.205,-.146),(.139,.071,.183),OAK)
    handle=obj('Grip',None,root,(.409,-.516,.786),(0,.473,0))
    box(handle,(0,0,-.236),(.235,.216,1.073),PINE,.098)
    box(handle,(0,0,.305),(.384,.296,.296),CREAM,.064)
    ball('Paint',handle,(0,0,.646),(.237,.178,.343),CORAL,taper=.513)


def bean(root):
    seed=obj('Token',None,root,(0,0,.891),(-.18,.44,.34))
    ball('Bean',seed,(0,0,0),(.675,.451,.861),mat(GOLD,'metal'),power=.965)
    line(seed,[(.168,-.357,.566),(-.126,-.423,.192),(-.144,-.414,-.236),(.025,-.339,-.562)],.064,'d27418',True)
    line(seed,[(-.29,-.293,.565),(-.409,-.311,.376),(-.485,-.272,.16)],.059,CREAM,True)
    star(root,(.573,-.419,1.486),.279,CREAM)


def letter(root):
    case=obj('Cover',None,root,(0,0,.814),(-.158,-.123,.164))
    box(case,(0,0,0),(1.675,.455,1.212),CREAM,.141)
    for s in [-1,1]:
        line(case,[(s*.687,-.22,.492),(s*.297,-.245,.097),(0,-.239,-.079)],.038,MAPLE)
    ball('Seal',case,(0,-.317,-.057),(.296,.165,.297),RED)
    star(case,(0,-.485,-.03),.206,GOLD)
    for s in [-1,1]:
        ball('Feather',case,(s*.76,0,.448),(.145,.131,.456),'fffdf5',(0,s*.619,0))
        ball('Feather',case,(s*.818,0,.216),(.13,.111,.313),CREAM,(0,s*1.158,0))


def keepsake(root):
    box(root,(0,0,.935),(1.523,.506,1.58),CORAL,.138)
    box(root,(0,-.261,.926),(1.295,.186,1.397),CREAM,.092)
    box(root,(0,-.357,1.041),(1.139,.099,.971),PINE,.038)
    shape('Flag',root,(.427,-.431,.477),[(-.16,-.29),(0,-.145),(.16,-.29),(.16,.22),(-.16,.22)],
          .066,.031,GOLD)
    star(root,(-.06,-.452,1.094),.493,GOLD,(-.05,.141,0))


def build(args):
    out=np.zeros((128,640,4),np.float32)
    for i,make in enumerate([storefront,brush,bean,letter,keepsake]):
        studio_scene(args)
        node=obj('Button',None,None,(0,0,0),(0,0,-.207))
        make(node)
        lights()
        camera(.91,2.37,.259)
        path=args.work/f'i{i}.png'
        render(path,324)
        out[:,i*128:i*128+128]=images.resize(images.read(path),128)
    images.write(args.out/'icons.webp',out,89)
