"""원본 조형의 관절을 같은 위치의 본과 연결한다."""
from math import pi, sin
from mathutils import Euler, Vector
import bpy

from animals import make_animal
from catalog import ADDITIONS
from export import select
from model import animal
from studio import RIG, curve, joint, obj
from motion import pose, NOTES


def sculpt(kind, royal=False):
    if kind in ADDITIONS:
        make_animal(kind, royal)
    else:
        animal(kind, royal)
    root = RIG['Body']
    for slot in list(bpy.context.scene.objects):
        if slot.name.startswith('Bat wing'):
            RIG['Fan' + str(1 if slot.scale.x > 0 else -1)] = slot
        if slot.name.startswith('Webbed foot'):
            side = 1 if slot.location.x > 0 else -1
            slot.parent = joint('Foot' + str(side), root, slot.location)
            slot.location = (0, 0, 0)
    for side in (-1, 1):
        eye = RIG['Eye' + str(side)]
        lid = joint('Lid' + str(side), eye.parent, eye.location + Vector((0, .172, 0)), eye.rotation_euler)
        curve('Lid arc', lid, [(-.09, -.034, -.009), (0, -.04, .043), (.09, -.034, -.009)], .024, '27162f')
    bpy.context.view_layer.update()
    return bpy.context.scene.camera.data.ortho_scale


def puppet(kind, royal=False):
    scale = sculpt(kind, royal)
    arm = obj('Rig', bpy.data.armatures.new('Rig'), None, (0, 0, 0))
    select(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    bones = arm.data.edit_bones
    mapping = {piece: key.replace('-1', 'L').replace('1', 'R') for key, piece in RIG.items()}
    for piece, name in mapping.items():
        bone = bones.new(name)
        pin = piece.matrix_world.translation
        bone.head, bone.tail = pin, pin + Vector((0, .12, 0))
    for piece, name in mapping.items():
        if piece.parent:
            bones[name].parent = bones[mapping[piece.parent]]
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm, mapping, scale


def groups(mapping, items=None):
    for item in list(bpy.context.scene.objects if items is None else items):
        if item.type in ('MESH', 'CURVE'):
            parent = item.parent
            while parent and parent not in mapping:
                parent = parent.parent
            yield item, mapping.get(parent, 'Body')


def bind_still(arm, parts):
    for item, name in parts:
        original = item.matrix_world.copy()
        item.parent = arm
        item.parent_type = 'BONE'
        item.parent_bone = name
        item.matrix_world = original


def skin(mesh, arm):
    mesh.parent = arm
    mod = mesh.modifiers.new('Skin', 'ARMATURE')
    mod.object = arm


LID_STROKE = .043


def fitted_pose(arm, kind, clip, t, padded):
    pose(arm, kind, clip, t)
    if clip == 'p2' and kind != 'reader':
        carry(arm, kind, t, padded)
    for sign, side in [(-1, 'L'), (1, 'R')]:
        # 입체용 눈꺼풀은 얼굴에 붙여 두고 눈동자가 사라질 때만 표면으로 꺼낸다.
        eye, lid = arm.pose.bones['Eye'+side], arm.pose.bones['Lid'+side]
        shut = -lid.location.y/.19
        eye_axis = RIG['Eye'+str(sign)].matrix_world.to_3x3()
        eye.location = eye_axis @ Vector((0, shut*(.36 if kind == 'owl' else .19), 0))
        lid.location = RIG['Head'].matrix_world.to_3x3() @ Vector((0, -shut*LID_STROKE, 0))
        if clip in ('p1', 'p3') and kind == 'lion':
            # 갈기를 젖힐 때 손끝이 털 속으로 사라지지 않도록 팔꿈치를 앞으로 내민다.
            arm.pose.bones['Paw'+side].location = Vector((-.024*sign, -.155, -.044))*sin(pi*t)**2


def carry(arm, kind, t, padded):
    """사선으로 앉은 인형의 몸통을 기준으로 양발 모두 손 아래로 지나가게 한다."""
    beat = sin(2*pi*t)
    body = RIG['Body'].rotation_euler.to_quaternion()
    height = NOTES[kind][6]
    if kind != 'alpaca':
        # 내민 팔이 턱을 파고들지 않도록 발을 디딜 때마다 고개를 살짝 든다.
        lift = .08 if kind in ('squirrel', 'fox') else .045
        arm.pose.bones['Head'].location.z = lift+.038*beat**2
    for sign, side in [(-1, 'L'), (1, 'R')]:
        swing = max(0, sign*beat)
        paw, foot = arm.pose.bones['Paw'+side], arm.pose.bones['Foot'+side]
        if kind in ('pig', 'deer', 'alpaca', 'sheep', 'unicorn'):
            pitch, roll, turn = -1.045-.46*swing, .61-.26*swing, .1+.305*swing
            paw.rotation_quaternion = Euler((pitch, sign*roll, -sign*turn)).to_quaternion()
            paw.location = (-sign*.044, -.141, .034+.054*swing)
            foot.location.z -= .0052*height*swing
        elif kind == 'sloth':
            pitch, roll, turn = -1.034-.17*swing, .64-.21*swing, .11+.15*swing
            paw.rotation_quaternion = Euler((pitch, sign*roll, -sign*turn)).to_quaternion()
            paw.location = (-sign*.044, -.141, -.019+.024*swing)
        elif padded:
            pitch, roll, turn = -1.13-.34*swing, .476-.242*swing, .28+.27*swing
            paw.rotation_quaternion = Euler((pitch, sign*roll, -sign*turn)).to_quaternion()
            paw.location = (-sign*(.065+.022*swing), -.128-.015*swing, .035+.059*swing)
            if kind not in ('frog', 'bunny', 'squirrel'):
                foot.location.x += sign*.032*swing
                foot.location.z -= .0062*height*swing
        else:
            if kind == 'chick':
                paw.rotation_quaternion = Euler((-.962, sign*.64, 0)).to_quaternion()
            if kind in ('capybara', 'otter', 'turtle'):
                paw.location.z += .032+.034*swing
            foot.location.z -= .004*height*swing
        for bone in (paw, foot):
            bone.location = body @ bone.location
            bone.rotation_quaternion = body @ bone.rotation_quaternion @ body.inverted()


def actions(arm, kind, padded):
    scene = bpy.context.scene
    arm.animation_data_create()
    for clip, count in [('p0', 32), ('p1', 20), ('p2', 16), ('p3', 36)]:
        action = bpy.data.actions.new(clip)
        arm.animation_data.action = action
        for frame in range(0, count+1, 2):
            fitted_pose(arm, kind, clip, frame/count, padded)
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
    pose(arm, kind, 'p0', 0)
    scene.frame_set(1)


def fit_joints(nodes, kind):
    """원본 자세에서는 가려지는 뒤꿈치와 어깨 안쪽을 관절 쪽으로 둥글게 늘린다."""
    from mathutils.bvhtree import BVHTree

    base = next(node.data for node in nodes if node.name == 'base')
    tree = BVHTree.FromPolygons([v.co for v in base.vertices], [list(f.vertices) for f in base.polygons])
    forward = RIG['Head'].matrix_world.to_3x3() @ Vector((0, 1, 0))
    turn = RIG['Body'].matrix_world.to_3x3()
    anchor = {
        'sloth': .126, 'capybara': .103, 'owl': .114, 'turtle': .134,
        'redpanda': .123, 'seal': .109, 'mouse': .076, 'hamster': .061,
    }.get(kind, .046)
    for node in nodes:
        if node.name not in ('arms', 'moving'):
            continue
        mesh = node.data
        normals = [None]*len(mesh.vertices)
        for corner in mesh.loops:
            normals[corner.vertex_index] = mesh.corner_normals[corner.index].vector.copy()
        for v in mesh.vertices:
            name = node.vertex_groups[v.groups[0].group].name
            s = 1 if name[-1] == 'R' else -1
            if name.startswith('Lid'):
                # 감은 눈이 옆에서 떠 보이지 않도록 실제 볼과 무늬 위에 눈꺼풀을 밀착한다.
                frame = RIG['Lid'+str(s)].matrix_world
                local = frame.inverted() @ v.co
                front = tree.ray_cast(v.co-forward, forward)[0]
                depth = local.y+.04-.006*(local.x/.09)**2
                v.co = front+forward*(depth-.011+LID_STROKE)
                continue
            if name.startswith('Paw'):
                point = RIG['Paw'+str(s)].matrix_world.translation + turn @ Vector((-.041*s, .077, .025))
                extend = (turn @ Vector((-.44*s, .85, .32))).normalized()*anchor
                radius = .366
            elif kind == 'penguin' and name.startswith('Foot'):
                point = RIG['Foot'+str(s)].matrix_world.translation + turn @ Vector((-.093*s, .107, .101))
                extend = Vector((-.014*s, .045, .093))
                radius = .274
            else:
                continue
            dist = v.co - point
            influence = max(0, 1-dist.length_squared/radius**2)
            if influence:
                v.co += influence**2*extend
                # 위치 변환의 역전치로 법선도 함께 바꿔 원래의 매끈한 음영을 유지한다.
                grad = dist*(-4*influence/radius**2)
                n = normals[v.index]
                if n is not None:
                    normals[v.index] = (n-grad*(n.dot(extend)/(1+grad.dot(extend)))).normalized()
        mesh.update()
        mesh.normals_split_custom_set_from_vertices([n or (0, 0, 0) for n in normals])
