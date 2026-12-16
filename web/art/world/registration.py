"""조명 비교용 시료의 좌표. 내보낸 모형을 보기 전에 원본 카메라로 고정한다."""
import json
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

from catalog import ALL
from export import studio_scene
from poses import poses
import rig
import studio


def line_up(arm, kind, eyes):
    # 기본 자세에서 눈의 중심을 잡은 뒤 눈을 감아도 머리를 따라가게 한다.
    head = arm.pose.bones['Head']
    local = head.bone.matrix_local.inverted()
    points = [local @ v for v in eyes]
    result = []
    for clip, t, yaw in [('p0',0,0), *poses(kind)]:
        arm.rotation_euler.z = yaw
        rig.pose(arm, kind, clip, t)
        bpy.context.view_layer.update()
        world = arm.matrix_world @ head.matrix
        xy = [world_to_camera_view(bpy.context.scene, bpy.context.scene.camera, world @ p)
              for p in points]
        assert len(xy) == 2
        foot = world_to_camera_view(bpy.context.scene, bpy.context.scene.camera,
                                    arm.matrix_world @ arm.pose.bones['Body'].head)
        result.extend([round(min(p.x for p in xy)*1024), round(max(p.x for p in xy)*1024),
                       round((1-sum(p.y for p in xy)/2)*1024), round((1-foot.y)*1024)])
    return result


def build(args):
    data, anchors = {}, {}
    for kind in [*ALL, 'reader']:
        for royal in ([False] if kind == 'reader' else [False, True]):
            scene = studio_scene(args)
            scene.render.resolution_x = scene.render.resolution_y = 256
            arm, _, _ = rig.puppet(kind, royal)

            def point(v):
                u, v, _ = world_to_camera_view(scene, scene.camera, v)
                return [round(u*256), round((1-v)*256)]

            eyes, cheeks, nose, pins, lights, mouth = [], [], [], [], [], []
            for item, _ in rig.groups({}):
                name = item.name.partition('.')[0]
                if name == 'Chocolate eye':
                    eyes.append(point(item.matrix_world.translation))
                    pins.append(item.matrix_world.translation.copy())
                if name == 'Catchlight':
                    lights.append(point(item.matrix_world.translation))
                if name in ('Mouth', 'Smile', 'Open mouth'):
                    center = sum((Vector(c) for c in item.bound_box), Vector((0,0,0))) / 8
                    mouth.append(point(item.matrix_world @ center))
                if name in ('Rosy cheeks', 'Blush', 'Nose', 'Nostril', 'Bill', 'Beak'):
                    if len(item.data.vertices) == 625:
                        v = item.data.vertices[0].co
                    else:
                        v = Vector((0,0,0))
                    (cheeks if name in ('Rosy cheeks','Blush') else nose).append(point(item.matrix_world @ v))
            forehead = point(studio.RIG['Head'].matrix_world @ Vector((0,-.73,.233)))
            chest = point(studio.RIG['Body'].matrix_world @ Vector((0,-.65,.48)))
            data[kind+('-star' if royal else '')] = dict(eyes=eyes, cheeks=cheeks, nose=nose,
                                                        lights=lights, mouth=mouth, head=forehead, body=chest)
            if not royal:
                anchors[kind] = line_up(arm,kind,pins)
    (args.out / 'centers.json').write_text(json.dumps(anchors,separators=(',',':'))+'\n',encoding='utf-8')
    (args.work / 'marks.json').write_text(json.dumps(data), encoding='utf-8')
