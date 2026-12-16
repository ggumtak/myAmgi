"""Build an articulated twin of the studio pose without changing the source rig."""
from math import cos, exp, pi, sin

import bpy
from mathutils import Euler, Vector

from animals import make_animal
from studio import RIG, crown, curve, joint as pivot, obj
from wardrobe import scarf, wings
from export import select


def puppet(variant=False):
    make_animal('dragon', variant)
    root = RIG['Body']
    if not variant:
        crown(RIG['Head'], (.059, -.543, .786))
    scarf('dragon')
    wings('dragon')
    lid = pivot('Lid', RIG['Head'], (0, -.52, -.04))
    for s in (-1, 1):
        eye = RIG['Eye' + str(s)]
        curve('Lid arc', lid, [(s*x, eye.location.y+.74+d, z) for x,d,z in
                              [(.278,-.084,-.014),(.365,-.052,.038),(.458,-.009,-.012)]],
              .024, '27162f')
    joints = {**RIG}
    for slot in tuple(bpy.context.scene.objects):
        label = slot.name.partition('.')[0]
        if label == 'Bat wing':
            joints['Fan' + str(1 if slot.scale.x > 0 else -1)] = slot
        if label == 'Scarf':
            joints['Collar'] = slot
        if label == 'Scarf end':
            joints['Tip'] = slot
        if label == 'Angel wing':
            side = 1 if slot.scale.x > 0 else -1
            # Place the feather roots behind the shoulder and sweep the tips
            # above the membrane. The badge stays on the outer feather.
            slot.parent = root
            slot.location = (side*.008-.19, .97, .598)
            slot.rotation_euler.z = .103
            slot.scale.x *= .968
            for feather in slot.children:
                if feather.name.startswith('Feather'):
                    for vertex in feather.children[0].data.vertices:
                        weight = max(0, 1 - vertex.index//32 / 13)**2
                        vertex.co.y -= (.56+feather.location.y)*weight
                        vertex.co.x += (side*.15)*weight
            joints['Back' + str(side)] = slot

    bpy.context.view_layer.update()
    arm = obj('Rig', bpy.data.armatures.new('Rig'), None, (0, 0, 0))
    select(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    bones = arm.data.edit_bones
    mapping = {joint: key.replace('-1', 'L').replace('1', 'R') for key, joint in joints.items()}
    for joint, name in mapping.items():
        bone = bones.new(name)
        pin = joint.matrix_world.translation
        if name.startswith('Back'):
            pin = root.matrix_world @ Vector((.52 if name.endswith('R') else -.52, .39, .62))
        bone.head, bone.tail = pin, pin + Vector((0, .12, 0))
    for joint, name in mapping.items():
        if joint.parent:
            bones[name].parent = bones[mapping[joint.parent]]
    bpy.ops.object.mode_set(mode='OBJECT')
    groups = {name: [] for name in ('base', 'top', 'wrap', 'pair')}
    meshes = [o for o in bpy.context.scene.objects if o.type in ('MESH', 'CURVE')]
    for item in meshes:
        joint = item.parent
        while joint not in mapping:
            joint = joint.parent
        name = mapping[joint]
        group = ('top' if name == 'Tiara' else 'wrap' if name in ('Collar', 'Tip')
                 else 'pair' if name.startswith('Back') else 'base')
        groups[group].append((item, name))
    return arm, groups


def skin(mesh, arm):
    mesh.parent = arm
    mod = mesh.modifiers.new('Skin', 'ARMATURE')
    mod.object = arm


def pose(arm, clip, t):
    """All displacements are around the studio joint origins, in Blender axes."""
    for bone in arm.pose.bones:
        bone.location = (0, 0, 0)
        bone.rotation_quaternion = (1, 0, 0, 0)
        bone.scale = (1, 1, 1)
    bones = arm.pose.bones

    def turn(name, x=0, y=0, z=0):
        bones[name].rotation_quaternion = Euler((x, y, z)).to_quaternion()

    def shift(name, x=0, y=0, z=0):
        bones[name].location = (x, y, z)

    def bump(center, span):
        return exp(-((t-center)/span)**2)

    pulse = sin(pi*t)**2
    fan = tilt = blink = tips = 0
    if clip == 'p0':
        # A single breath. Feet remain planted through the exhale.
        bones['Body'].scale.z = 1 + .023*pulse
        shift('Head', z=.016*pulse)
        turn('Head', -.052*pulse, .027*pulse)
        blink, fan, tips = bump(.76, .065), .053*pulse, .069*pulse
    elif clip == 'p1':
        rise = bump(.45, .153) - .51*bump(.204, .092) - .22*bump(.716, .09)
        nod = sin(4*pi*t)*sin(pi*t)
        shift('Body', z=.142*rise)
        turn('Head', .095*nod-.132*pulse, .156*pulse, .103*pulse)
        turn('Tip', -.255*pulse, -.13*nod)
        blink = min(1, 1.45*bump(.41, .195))
        fan, tilt, tips = .416*pulse, .163*nod, .28*rise
        for sign, side in [(-1, 'L'), (1, 'R')]:
            turn('Paw'+side, -.53*pulse, -sign*(.768*pulse+.32*nod))
            turn('Foot'+side, -.151*rise, sign*.182*pulse)
    elif clip == 'p2':
        step, bob = sin(2*pi*t), sin(2*pi*t)**2
        shift('Body', .045*step, z=.067*bob)
        turn('Body', y=.069*step)
        turn('Head', .056*cos(4*pi*t), -.122*step, -.057*step)
        turn('Tip', -.127-.116*bob, -.128*step)
        fan, tilt, tips = .085+.138*bob, -.088*step, .162*bob
        for sign, side in [(-1, 'L'), (1, 'R')]:
            wave = sign*step
            # Cancel the pelvis bounce and roll at the supporting foot.
            lift = .228*max(0, wave) - .062*max(0, -wave)
            shift('Foot'+side, y=-wave*.172, z=lift-.067*bob)
            turn('Foot'+side, .352*wave)
            shift('Paw'+side, -sign*.057, -.242, -.017)
            turn('Paw'+side, -.836, sign*.807)
    elif clip == 'p3':
        draw, ease = bump(.242, .145), bump(.534, .146)
        shift('Head', 0, .03*draw-.102*ease, .072*draw-.123*ease)
        turn('Head', -.191*draw+.339*ease, -.083*pulse, .129*ease)
        turn('Tip', -.173*ease)
        fan, tilt, tips = .396*draw-.179*ease, .189*ease, .198*draw
        blink = bump(.474, .087) + .62*bump(.81, .042)
        for sign, side in [(-1, 'L'), (1, 'R')]:
            turn('Paw'+side, -.336*pulse, sign*.532*pulse)
    shut = min(1., max(0., (blink-.48)*2.6))
    shift('Lid', -.045*shut, -.215*shut, -.015*shut)
    for sign, side in [(-1, 'L'), (1, 'R')]:
        bones['Eye'+side].scale.z = max(.06, 1-1.08*blink)
        shift('Eye'+side, y=.157*shut)
        turn('Ear'+side, tilt, sign*(tilt-.3*tips))
        turn('Fan'+side, .12*fan, -sign*fan*.45, -sign*.64*fan)
        turn('Back'+side, .19*tips, -sign*tips*.26, sign*tips)


def actions(arm):
    scene = bpy.context.scene
    arm.animation_data_create()
    for clip, count in [('p0', 32), ('p1', 20), ('p2', 16), ('p3', 36)]:
        action = bpy.data.actions.new(clip)
        arm.animation_data.action = action
        for frame in range(0, count+1, 2):
            pose(arm, clip, frame/count)
            for bone in arm.pose.bones:
                for prop in ('location', 'rotation_quaternion', 'scale'):
                    bone.keyframe_insert(data_path=prop, frame=frame+1)
        for channel in action.fcurves:
            for key in channel.keyframe_points:
                key.interpolation = 'LINEAR'
        track = arm.animation_data.nla_tracks.new()
        track.name = clip
        track.strips.new(clip, 1, action)
        track.mute = True
        arm.animation_data.action = None
    pose(arm, 'p0', 0)
    scene.frame_set(1)
