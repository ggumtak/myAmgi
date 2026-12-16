"""원본 조형의 관절을 같은 위치의 본과 연결한다."""
from mathutils import Vector
import bpy

from animals import make_animal
from catalog import ADDITIONS
from export import select
from model import animal
from studio import RIG, curve, joint, obj
from motion import pose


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


def actions(arm, kind):
    scene = bpy.context.scene
    arm.animation_data_create()
    for clip, count in [('p0', 32), ('p1', 20), ('p2', 16), ('p3', 36)]:
        action = bpy.data.actions.new(clip)
        arm.animation_data.action = action
        for frame in range(0, count+1, 2):
            pose(arm, kind, clip, frame/count)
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
