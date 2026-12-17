"""같은 인형을 움직이는 입체 무대와 그림 포즈용 연기."""
from math import cos, exp, pi, sin

from mathutils import Euler

# 숨, 고개 기울기, 쓰다듬었을 때의 높이, 손짓, 보폭, 좌우 흔들림, 발높이, 귀, 꼬리
NOTES = {
    'bunny':     (23,  6, 23, 'hop',    20,  3, 27, 36,  0),
    'bear':      (34, -7,  6, 'hug',    17, 10, 15,  8,  0),
    'cat':       (19, 14,  4, 'rub',    21,  5, 18, 22, 27),
    'frog':      (32, -5, 28, 'high',   24,  2, 30,  0,  0),
    'fox':       (21,-12, 12, 'bow',    18,  6, 20, 21, 21),
    'penguin':   (24,  9,  9, 'flap',   10, 17, 17,  0,  0),
    'puppy':     (29, 14, 15, 'wag',    19,  7, 23, 41, 68),
    'hamster':   (30, -6,  5, 'cheeks', 12,  8, 13, 13,  0),
    'chick':     (38, -9, 17, 'flap',   10,  9, 15,  0,  0),
    'pig':       (33,  8,  7, 'sniff',  14, 10, 16, 18, 40),
    'sheep':     (37,-13,  5, 'rub',    16,  8, 20, 15,  0),
    'mouse':     (18, 15, 11, 'cheeks', 14,  4, 17, 24, 32),
    'panda':     (34,  7,  6, 'hug',    15, 12, 14, 12,  0),
    'koala':     (32,-14,  3, 'clasp',  12, 11, 13, 16,  0),
    'squirrel':  (19, 12, 19, 'hop',    18,  3, 22, 19, 27),
    'raccoon':   (24, -6,  9, 'clasp',  15,  7, 18, 17, 25),
    'hedgehog':  (27, -8,  6, 'bow',    10,  8, 14, 13,  0),
    'otter':     (28, 15, 12, 'clasp',  18, 12, 16, 18, 31),
    'owl':       (33, 16, 10, 'flap',   13,  5, 16,  6,  0),
    'deer':      (18,-12, 13, 'bow',    23,  5, 25, 30,  7),
    'alpaca':    (22,  9,  5, 'sniff',  22,  6, 24, 16,  0),
    'turtle':    (27, -4,  3, 'bow',    12, 12, 11,  0,  0),
    'tiger':     (26,  8, 16, 'high',   23,  7, 25, 22, 34),
    'lion':      (38, -8, 10, 'pride',  22,  9, 21, 15, 23),
    'redpanda':  (29, 11, 17, 'high',   18,  8, 23, 23, 28),
    'sloth':     (41,-17,  2, 'hug',    11,  5, 13,  0,  0),
    'seal':      (35, 10, 13, 'clap',   15, 13, 10,  0, 31),
    'capybara':  (39,  5,  3, 'rub',    14, 12, 12, 12,  0),
    'unicorn':   (20,-11, 20, 'pride',  23,  4, 29, 19, 29),
    'dragon':    (23,  7, 14, 'flap',   17,  7, 23, 26,  0),
    'reader':    (24, -9, 12, 'sniff',  19,  9, 20,  0, 27),
}


def pose(arm, kind, clip, t):
    bones = arm.pose.bones
    for bone in bones:
        bone.location = (0, 0, 0)
        bone.rotation_quaternion = (1, 0, 0, 0)
        bone.scale = (1, 1, 1)

    def turn(name, x=0, y=0, z=0):
        if name in bones:
            bones[name].rotation_quaternion = Euler((x, y, z)).to_quaternion()

    def shift(name, x=0, y=0, z=0):
        if name in bones:
            bones[name].location = (x, y, z)

    def bump(center, span):
        if t <= 0 or t >= 1:
            return 0
        return exp(-((t-center)/span)**2)

    breath, lean, height, style, stride, rock, foot, ears, tail = NOTES[kind]
    pulse = sin(pi*t)**2
    beat = sin(2*pi*t)
    wave = sin(4*pi*t)*sin(pi*t)
    quick = sin(6*pi*t)*pulse
    pitch = roll = yaw = rise = fan = blink = tilt = sweep = 0
    lift = fold = reach = paw_wave = 0
    if clip == 'p0':
        bones['Body'].scale.z = 1 + .001*breath*pulse
        shift('Head', z=.0006*breath*pulse)
        pitch, roll, yaw = -.002*breath*pulse, .006*lean*pulse, .003*lean*beat
        blink, fan = bump(.63+.005*lean, .071), .053*pulse
        tilt, sweep, lift = .0023*ears*wave, .004*tail*beat, .042*pulse
    elif clip == 'p1':
        peak = .52 if kind in ('sloth', 'bear', 'turtle') else .42 if style in ('hop', 'high') else .45
        jump = bump(peak, .156) - .17*bump(.21, .086) - .09*bump(.72, .073)
        rise = .01*height*jump
        pitch, roll, yaw = .083*wave-.12*pulse, lean*.013*pulse, lean*.008*pulse
        blink = min(1, 1.52*bump(peak, .176))
        fan, tilt, sweep = .47*pulse, .012*ears*wave, .012*tail*quick
        lift, fold = .53*pulse, -.76*pulse-.26*wave
        if style == 'hug':
            lift, fold, reach = 1.1*pulse, 1.12*pulse, .125*pulse
        elif style == 'hop':
            rise += .082*bump(.74, .083)
            tilt, fold = -.54*wave, -.46*beat*pulse
        elif style == 'rub':
            roll, yaw = lean*.021*pulse, .36*wave
            shift('Head', .099*wave, -.042*pulse, -.046*pulse)
            lift, fold = .26*pulse, .12*pulse
        elif style == 'high':
            paw_wave = .88*pulse+.36*quick
        elif style == 'bow':
            pitch = .246*pulse-.21*wave
            lift, fold = .33*pulse, .37*pulse
        elif style == 'flap':
            fold -= .56*quick
        elif style == 'wag':
            tilt, roll, paw_wave = -.31*pulse-.4*quick, .215*wave, .58*pulse
        elif style in ('cheeks', 'clasp', 'clap'):
            lift, fold = 1.014*pulse, (.53 if style == 'cheeks' else 1.2)*pulse+.27*quick
            reach = (.22 if style == 'cheeks' else .13)*pulse
        elif style == 'sniff':
            pitch, yaw, fold = -.167*pulse+.12*quick, .19*wave, 0
        elif style == 'pride':
            pitch, roll, lift = -.31*pulse, .11*wave, .97*pulse
    elif clip == 'p2':
        step, bob = beat, beat**2
        hopping = kind in ('frog', 'bunny', 'squirrel')
        sway = .01*rock*step
        rise = .0061*foot*bob if hopping else .0031*foot*bob
        shift('Body', .66*sway, z=rise)
        turn('Body', y=sway, z=.021*step)
        pitch, roll, yaw = .0019*breath*cos(4*pi*t), -1.47*sway, -.003*stride*step
        fan, tilt, sweep = .085+.196*bob, -.006*ears*step, .0067*tail*step
        lift, fold, reach = .836, .807, .163
        for sign, side in [(-1, 'L'), (1, 'R')]:
            swing = sign*step
            ground = .46*sway*sign
            progress = .01*foot*max(0, swing)
            if hopping:
                progress, swing = .004*foot*bob + .094*max(0, swing), .55*step
            shift('Foot'+side, y=-swing*stride*.01, z=progress+ground-rise)
            turn('Foot'+side, .35*swing)
    elif clip == 'p3':
        prep, hit, settle = bump(.242, .145), bump(.534, .146), bump(.79, .16)
        blink = bump(.64, .082)
        tilt, sweep = .008*ears*wave, .01*tail*wave
        if kind == 'bunny':
            rise, pitch, tilt, lift = .36*hit-.032*prep, -.215*hit, .7*wave, 1.05*pulse
            fold = -.48*hit
        elif kind == 'bear':
            lift, fold, reach = .91*pulse, 1.18*pulse, .155*pulse
            pitch, yaw = .28*hit, .29*wave
        elif kind == 'cat':
            roll, yaw, sweep = .21*prep, -.61*hit+.35*settle, -.37*beat
            paw_wave, lift = .74*hit, .54*hit
        elif kind == 'frog':
            rise, pitch, fold = .38*prep+.23*settle, .25*wave, -.93*pulse
            lift, paw_wave = .56*pulse, .58*quick
        elif kind == 'fox':
            yaw, roll, sweep = -.4*pulse, -.16*hit, -.66*pulse
            lift, fold, paw_wave = .98*pulse, .93*pulse, .34*wave
        elif kind == 'penguin':
            roll, yaw, fold, rise = .22*wave, -.34*wave, -.91*pulse, .053*abs(wave)
            shift('FootR', z=.082*prep)
            shift('FootL', z=.082*hit)
        elif kind == 'puppy':
            shift('Head', .08*wave, -.07*hit, .116*hit)
            tilt, lift, paw_wave, roll = .41*quick, .66*pulse, .82*pulse+.34*quick, -.29*hit
        elif kind == 'hamster':
            pitch, roll, yaw = .22*pulse, .24*wave, .32*wave
            lift, fold, reach = 1.14*pulse, .77*pulse+.28*quick, .198*pulse
        elif kind == 'chick':
            rise, pitch, fold, paw_wave = .128*hit, -.16*prep+.32*hit, -.65*pulse, .47*quick
        elif kind == 'pig':
            shift('Head', .08*beat, -.115*pulse, -.103*pulse+.034*quick)
            pitch, yaw, tilt = .29*pulse-.144*quick, .27*beat, .23*quick
        elif kind == 'sheep':
            pitch, blink, roll = .22*hit, pulse*1.2, -.3*hit
            lift, fold, paw_wave = .86*pulse, .88*pulse, .31*quick
        elif kind == 'mouse':
            shift('Head', .135*wave, -.194*pulse, -.08*pulse)
            pitch, tilt, yaw = .24*pulse, .43*quick, -.26*wave
        elif kind == 'panda':
            pitch, fold, lift, reach = .24*pulse, 1.3*prep-.87*hit, .86*pulse, .13*pulse
        elif kind == 'koala':
            lift, fold, reach, yaw = 1.03*pulse, 1.19*pulse, .19*pulse, .226*wave
            shift('PawR', z=.156*wave)
        elif kind == 'squirrel':
            pitch, sweep, rise, paw_wave = .31*abs(wave), -.43*wave, .13*hit, .61*wave
            lift, fold = .81*pulse, .92*pulse
        elif kind == 'raccoon':
            roll, yaw, lift, reach, fold = .23*wave, .236*pulse, .893*pulse, .15*pulse, 1.13*pulse
            paw_wave = .433*quick
        elif kind == 'hedgehog':
            shift('Head', 0, .051*prep, -.16*prep+.05*hit)
            pitch, tilt, lift, paw_wave = -.23*hit+.282*prep, .32*hit, .75*hit, -.88*hit
        elif kind == 'otter':
            pitch, roll, sweep = -.33*pulse, .27*wave, .49*wave
            lift, reach, fold = .96*pulse, .066*pulse, .73*pulse+.34*quick
        elif kind == 'owl':
            yaw, roll, blink = 1.06*prep-.86*hit, .22*hit, bump(.28,.061) + bump(.79,.081)
            fold = -.93*pulse
        elif kind == 'deer':
            pitch, yaw, rise, tilt = -.24*prep+.32*hit, -.34*hit, .14*prep, .52*wave
            shift('FootL', y=-.15*hit, z=.217*hit)
        elif kind == 'alpaca':
            shift('Head', .077*hit, z=.275*pulse)
            pitch, yaw, lift, fold = -.29*pulse, .29*beat, 1.49*pulse, -.37*pulse
        elif kind == 'turtle':
            shift('Head', y=.18*prep-.12*hit, z=-.141*prep+.123*hit)
            pitch, roll, lift, fold = -.25*hit, .19*beat, .46*pulse, .72*pulse
        elif kind == 'tiger':
            pitch, roll, lift, paw_wave = -.28*prep+.3*hit, .18*hit, 1.14*prep+.47*hit, .81*pulse
            shift('PawR', y=-.13*hit, z=.14*prep-.19*hit)
        elif kind == 'lion':
            pitch, yaw, lift, fold = -.36*hit, .25*wave, 1.12*pulse, -1.24*hit
            bones['Body'].scale.z = 1+.072*hit
        elif kind == 'redpanda':
            roll, lift, fold, paw_wave = .15*wave, 1.12*pulse, .99*pulse, .28*quick
            for sign, side in [(-1,'L'), (1,'R')]:
                shift('Paw'+side, .118*quick, -.16*pulse, sign*.118*wave)
        elif kind == 'sloth':
            lift, fold, pitch, blink = 1.37*(prep+hit), .58*pulse, -.205*prep+.34*settle, hit
            shift('Head', z=.066*prep-.173*settle)
        elif kind == 'seal':
            lift, fold, reach = .94*pulse, 1.07*pulse+.68*quick, .18*pulse
            pitch, rise, sweep = -.17*pulse, .105*abs(quick), -.48*pulse
        elif kind == 'capybara':
            roll, pitch, tilt = -.24*hit, -.106*pulse+.13*wave, .27*quick
            blink, fold, lift = 1.23*pulse, -.69*pulse, .42*pulse
        elif kind == 'unicorn':
            pitch, yaw, roll = -.32*prep+.32*hit, .42*wave, -.19*pulse
            rise, lift, fold = .155*prep, .77*pulse, -.71*hit
        elif kind == 'dragon':
            shift('Head', 0, .03*prep-.102*hit, .072*prep-.123*hit)
            pitch, roll, yaw = -.191*prep+.339*hit, -.083*pulse, .129*hit
            fan, tilt = .396*prep-.179*hit, .189*hit
            blink = bump(.474, .087) + .62*bump(.81, .042)
            lift, fold = .336*pulse, .532*pulse
        else:
            pitch, yaw, roll = .216*pulse, .29*wave, .125*settle

    if clip != 'p2':
        shift('Body', z=rise)
    turn('Head', pitch, roll, yaw)
    turn('Tail', .25*sweep, -.46*sweep, sweep)
    shut = min(1., max(0., (blink-.43)*2.65))
    for sign, side in [(-1, 'L'), (1, 'R')]:
        bones['Eye'+side].scale.z = max(.05, 1-1.08*blink)
        shift('Eye'+side, y=.19*shut)
        shift('Lid'+side, y=-.19*shut)
        turn('Ear'+side, tilt, sign*(tilt-.086*pulse))
        turn('Fan'+side, .12*fan, -sign*fan*.45, -sign*.64*fan)
        if kind != 'reader':
            turn('Paw'+side, -lift-sign*paw_wave*.46, sign*fold-paw_wave)
            if reach:
                shift('Paw'+side, -sign*reach*.31, -reach, -.011*pulse)
        if clip == 'p1':
            turn('Foot'+side, -.417*rise, sign*height*.009*pulse)
