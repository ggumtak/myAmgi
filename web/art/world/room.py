"""A fixed lens lets the two renderers share the same stationary light bakes."""
from math import atan, cos, sin

import bpy
import numpy as np

import images
import nook
import props
import studio
from export import export, render, select, studio_scene


def merge(label, roots, static):
    parts = [part for root in roots for part in root.children_recursive if part.type in ('MESH','CURVE')]
    for part in parts:
        for mod in part.modifiers:
            if mod.type == 'BEVEL':
                mod.segments = 1 if static else 2
        if part.type == 'CURVE':
            part.data.resolution_u = 1
            part.data.bevel_resolution = 0
    graph = bpy.context.evaluated_depsgraph_get()
    verts, polys, colors = [], [], []
    for item in parts:
        if static and (item.type == 'CURVE' or sorted(item.dimensions)[1] < .152):
            continue
        baked = item.evaluated_get(graph)
        mesh = baked.to_mesh()
        matrix = item.matrix_world
        offset = len(verts)
        verts.extend(matrix @ v.co for v in mesh.vertices)
        for p in mesh.polygons:
            polys.append(tuple(i+offset for i in p.vertices))
            colors.append(tuple(mesh.materials[p.material_index].diffuse_color))
        baked.to_mesh_clear()
    node = studio.surface(label,None,(0,0,0),verts,polys,'ffffff')
    mesh = node.data
    paint = mesh.color_attributes.new(name='Paint',type='FLOAT_COLOR',domain='POINT')
    for poly, tint in zip(mesh.polygons, colors):
        for i in poly.vertices:
            paint.data[i].color = tint
    for item in parts:
        item.hide_render = True
    if static:
        # Keep the actual set volumes for ray hits and depth. Very fine
        # surface work and lighting are resolved by the stationary bake.
        mesh.validate()
        select(node)
        simplify = node.modifiers.new('Reduce','DECIMATE')
        simplify.ratio = min(1, 8500 / len(mesh.loop_triangles))
        bpy.ops.object.modifier_apply(modifier=simplify.name)
        mesh = node.data
        mesh.validate()
    else:
        # Broad diffuse, local occlusion and warm base pigment on the small pieces.
        select(node)
        light = mesh.color_attributes.new(name='Light',type='FLOAT_COLOR',domain='POINT')
        mesh.color_attributes.active_color = light
        values = np.empty((len(mesh.vertices),4),dtype=np.float32)
        paint = mesh.color_attributes['Paint']
        paint.data.foreach_get('color', values.ravel())
        energy = np.full((len(mesh.vertices),3),.32,np.float32)
        for mode, gain in [('DIRECT',.68),('INDIRECT',.82),('AO',.12)]:
            options = {'type':'AO'} if mode == 'AO' else {'type':'DIFFUSE','pass_filter':{mode}}
            bpy.ops.object.bake(target='VERTEX_COLORS', **options)
            layer = np.zeros_like(values)
            light.data.foreach_get('color',layer.ravel())
            energy += gain*layer[:,:3]
        lit = np.clip(energy*.8, .42, 1.3)
        values[:,:3] *= lit
        mesh.color_attributes.remove(light)
        mesh.color_attributes.active_color_index = 0
        mesh.color_attributes['Paint'].data.foreach_set('color',values.clip(0,1).ravel())
    aim, span = (nook.HEIGHT,nook.WIDTH) if label=='set' else (.68,2.32)
    uv = mesh.uv_layers.new(name='Lens')
    for loop in mesh.loops:
        x,y,z = mesh.vertices[loop.vertex_index].co
        if not static:
            angle = -.18
            x,y = x*cos(angle)-y*sin(angle), x*sin(angle)+y*cos(angle)
        h = (z-aim+nook.SLOPE*y)*cos(atan(nook.SLOPE))
        uv.data[loop.index].uv = (.5+x/span, .5+h/span*(4/3 if label == 'set' else 1))
    return node


def piece(args, index):
    studio_scene(args)
    studio.lights()
    item = props.folio()
    studio.camera(.121, 1.44, nook.SLOPE)
    item.rotation_euler = (.8 if index >= 2 else 0, 0, [-.223, -.223, 0, -.55, .55][index])
    path = args.work / f'r{index}.png'
    render(path, 448)
    images.write(args.out / f'r{index}.webp',images.resize(images.read(path),224),91)


def build(args):
    for i in (1, 2, 3, 4, 5, 6, 7, 0):
        scene = studio_scene(args)
        scene.render.use_persistent_data = False
        roots = nook.set_up(bool(i%2), round_pane=i in (2,3), honey=max(0,i//2-1))
        path = args.work / f'd{i}.png'
        scene.render.resolution_x = 1280
        scene.render.resolution_y = 960
        scene.render.filepath = str(path)
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGBA'
        if not (args.reuse and path.is_file()):
            bpy.ops.render.render(write_still=True)
        picture = images.read(path)
        picture = images._area(images._area(picture,720).swapaxes(0,1),960).swapaxes(0,1)
        if i >= 4:
            picture = picture[420:]
        images.write(args.out / f'd{i}.webp', picture, 86)
    fixed = merge('set',roots,True)
    fixed.hide_render = True
    for item in list(bpy.context.scene.objects):
        if item.type == 'LIGHT' or not item.visible_camera:
            item.hide_render = True
    studio.lights()
    book = merge('book',[props.folio()],False)
    fixed.hide_render = False
    export(args,'a1',[fixed, book], flags=('-kv','-vtf','-vt','14','-si','0.65','-se','0.004'))
    for i in range(1,5):
        piece(args,i)
