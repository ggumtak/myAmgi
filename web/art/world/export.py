"""Build local, self-contained assets with Blender 4.3, Cycles and gltfpack."""
import argparse
import json
import os
from pathlib import Path
import struct
import subprocess
import sys

import bpy

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / 'friends')]

import studio
from catalog import ALL


def studio_scene(options):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    studio.RIG.clear()
    studio.MATS.clear()
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    if options.device == 'optix':
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'OPTIX'
        prefs.refresh_devices()
        for device in prefs.devices:
            device.use = device.type == 'OPTIX'
        if not any(d.use for d in prefs.devices):
            raise RuntimeError('No OptiX device. Try --device cpu.')
        scene.cycles.device = 'GPU'
    scene.cycles.samples = options.samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = scene.cycles.glossy_bounces = 2
    scene.render.film_transparent = True
    scene.render.resolution_percentage = 100
    scene.render.fps = 24
    scene.render.use_persistent_data = True
    scene.view_settings.view_transform = 'Khronos PBR Neutral'
    scene.view_settings.exposure = -.28
    scene.world = bpy.data.worlds.new('Softbox')
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes['Background'].inputs
    sky[0].default_value = (.85, .88, 1, 1)
    sky[1].default_value = .33
    return scene


def render(path, size):
    scene = bpy.context.scene
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.filepath = str(path)
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    bpy.ops.render.render(write_still=True)


def select(*items):
    bpy.ops.object.select_all(action='DESELECT')
    for item in items:
        item.select_set(True)
    bpy.context.view_layer.objects.active = items[0]


def omit_rest_tracks(path, output):
    """Keep constant poses if they differ from rest, e.g. two paws gripping the book."""
    data = path.read_bytes()
    length, = struct.unpack_from('<I', data, 12)
    src = json.loads(data[20:20+length])
    binary = data[20+length:]
    rest = dict(translation=(0.,)*3, rotation=(0., 0., 0., 1.), scale=(1.,)*3)

    def at_rest(channel, sampler):
        target = channel['target']
        node = src['nodes'][target['node']]
        key = target['path']
        initial = node.get(key, rest[key])
        track = src['accessors'][sampler['output']]
        block = src['bufferViews'][track['bufferView']]
        if track['componentType'] != 5126 or sampler.get('interpolation', 'LINEAR') not in ('LINEAR', 'STEP'):
            return False
        size = len(initial)
        offset = 8 + block.get('byteOffset', 0) + track.get('byteOffset', 0)
        stride = block.get('byteStride', 4*size)
        for frame in range(track['count']):
            v = struct.unpack_from('<'+'f'*size, binary, offset + frame*stride)
            if max(abs(a-b) for a, b in zip(initial, v)) > 1e-6:
                return False
        return True

    for animation in src['animations']:
        channels, samplers = [], []
        for channel in animation['channels']:
            sampler = animation['samplers'][channel['sampler']]
            if not at_rest(channel, sampler):
                channel['sampler'] = len(samplers)
                samplers.append(sampler)
                channels.append(channel)
        animation.update(channels=channels, samplers=samplers)
    chunk = json.dumps(src, separators=(',', ':')).encode()
    chunk += b' ' * (-len(chunk) % 4)
    header = struct.pack('<4sIII4s', b'glTF', 2, 20+len(chunk)+len(binary), len(chunk), b'JSON')
    output.write_bytes(header + chunk + binary)


def export(options, name, nodes, *, animated=False, flags=()):
    src = options.work / (name + '.glb')
    dst = options.out / src.name
    select(*nodes)
    bpy.ops.export_scene.gltf(
        filepath=str(src), export_format='GLB', use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True,
        export_vertex_color='ACTIVE', export_all_vertex_colors=True,
        export_animations=animated, export_force_sampling=True, export_anim_slide_to_zero=True,
        export_optimize_animation_keep_anim_armature=False, export_armature_object_remove=True,
        export_skins=animated, export_morph=False, export_shared_accessors=True,
    )
    # Validate the actual buffers before meshopt as well. The Khronos CLI
    # doesn't yet decompress the meshopt streams in the distribution file.
    for path in (src, dst):
        if path == dst:
            pack_input = src
            if animated:
                # Blender keys every bone in every clip. Prune tracks per clip
                # before gltfpack removes the resulting unreferenced data.
                pack_input = options.work / (name + '.tracks.glb')
                omit_rest_tracks(src, pack_input)
            subprocess.run([options.pack, '-i', pack_input, '-o', dst, '-cc', '-ce', 'ext', '-kn',
                            '-vp', '12', '-vt', '12', '-vn', '7', '-af', '0', *flags], check=True)
        report = subprocess.run([options.validator, '-o', '-t', path], stdout=subprocess.PIPE)
        (options.work / (path.stem + ('.packed' if path == dst else '') + '.json')).write_bytes(report.stdout)
        issues = json.loads(report.stdout)['issues']
        print(path.name, path.stat().st_size, 'bytes,', issues['numErrors'], 'errors,',
              issues['numWarnings'], 'warnings', flush=True)
        report.check_returncode()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('jobs', nargs='+', choices=['figure', 'poses', 'room', 'furnish', 'buttons', 'kit', 'registration', 'all'])
    parser.add_argument('--cast', default='all', help='쉼표로 구분한 모형 이름')
    parser.add_argument('--reuse', action='store_true', help='이미 렌더링한 포즈를 다시 묶기')
    parser.add_argument('--work', type=Path, default=HERE.parents[2] / '.proof' / 'studio')
    parser.add_argument('--out', type=Path, default=HERE.parents[1] / 'src' / 'game' / 'world' / 'assets')
    parser.add_argument('--device', choices=['optix', 'cpu'], default='cpu')
    parser.add_argument('--samples', type=int, default=96)
    parser.add_argument('--pack', default=os.getenv('GLTFPACK', 'gltfpack'))
    parser.add_argument('--validator', default=os.getenv('GLTF_VALIDATOR', 'gltf_validator'))
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    args.work, args.out = args.work.resolve(), args.out.resolve()
    if args.work == args.out:
        parser.error('Intermediate and distribution paths must differ')
    for path in (args.work, args.out):
        path.mkdir(exist_ok=True, parents=True)
    kinds = [*ALL, 'reader'] if args.cast == 'all' else args.cast.split(',')
    if not all(kind in ALL + ['reader'] for kind in kinds):
        parser.error('알 수 없는 모형')
    for job in ('figure', 'poses', 'room', 'furnish', 'buttons', 'kit', 'registration'):
        if job in args.jobs or 'all' in args.jobs:
            if job in ('figure', 'poses'):
                for kind in kinds:
                    print(job, kind, flush=True)
                    __import__(job).build(args, kind)
            else:
                __import__(job).build(args)


if __name__ == '__main__':
    main()
