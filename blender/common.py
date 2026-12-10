"""Utilidades compartidas por los scripts de Blender de FrameRef."""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

VIEW_SIZE = 1000


def args():
    """Argumentos que vienen después de '--' en la línea de comandos."""
    return sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def fail(message):
    print('FRAMEREF_ERROR: ' + message, flush=True)
    sys.exit(1)


def empty_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def write_json(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2)


def read_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def select_only(*objects, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objects[0]


def import_model(path):
    ext = os.path.splitext(path)[1].lower()
    if ext in ('.glb', '.gltf'):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    else:
        fail('Formato no soportado: ' + ext)


def merge_meshes(rotation_deg=0):
    """Une todas las mallas en una sola, con los pies en z=0 y centrada en x/y.

    Devuelve (objeto, tenia_huesos).
    """
    scene = bpy.context.scene
    bpy.context.view_layer.update()
    meshes = [o for o in scene.objects if o.type == 'MESH' and len(o.data.polygons)]
    if not meshes:
        fail('El archivo no contiene ninguna malla 3D')
    had_rig = any(o.type == 'ARMATURE' for o in scene.objects)

    # Fija la transformación de cada malla en sus vértices y descarta huesos anteriores.
    worlds = {o: o.matrix_world.copy() for o in meshes}
    for o in meshes:
        o.data = o.data.copy()
        o.parent = None
        o.modifiers.clear()
        o.vertex_groups.clear()
        o.data.transform(worlds[o], shape_keys=True)
        if worlds[o].determinant() < 0:
            o.data.flip_normals()
        o.matrix_world = Matrix.Identity(4)
    for o in list(scene.objects):
        if o not in meshes:
            bpy.data.objects.remove(o, do_unlink=True)

    select_only(*meshes)
    if len(meshes) > 1:
        bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = 'Cuerpo'

    if rotation_deg:
        body.data.transform(Matrix.Rotation(math.radians(rotation_deg), 4, 'Z'), shape_keys=True)
    lo, hi = bounds(body)
    offset = Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
    body.data.transform(Matrix.Translation(offset), shape_keys=True)
    weld(body, (hi - lo).length * 1e-5)
    return body, had_rig


def weld(obj, distance):
    """Une los vértices que están en el mismo sitio.

    GLB y FBX parten la malla en cada borde duro o costura de textura; sin soldarla, Blender la
    ve como miles de piezas sueltas y no puede repartir bien los pesos. Las texturas se conservan.
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=distance)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def bounds(obj):
    xs, ys, zs = zip(*((v.co.x, v.co.y, v.co.z) for v in obj.data.vertices))
    return Vector((min(xs), min(ys), min(zs))), Vector((max(xs), max(ys), max(zs)))


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x = scene.render.resolution_y = VIEW_SIZE
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    shading = scene.display.shading
    shading.light = 'STUDIO'
    shading.color_type = 'SINGLE'
    shading.single_color = (0.55, 0.57, 0.62)
    shading.show_cavity = True


def render_view(path, direction, center, ortho_scale):
    """Render ortográfico mirando al modelo desde `direction` (vector hacia la cámara)."""
    scene = bpy.context.scene
    data = bpy.data.cameras.new('cam')
    data.type = 'ORTHO'
    data.ortho_scale = ortho_scale
    data.clip_end = ortho_scale * 20
    cam = bpy.data.objects.new('cam', data)
    scene.collection.objects.link(cam)
    direction = Vector(direction).normalized()
    cam.location = Vector(center) + direction * ortho_scale * 4
    cam.rotation_euler = direction.to_track_quat('Z', 'Y').to_euler()
    scene.camera = cam
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(data)
