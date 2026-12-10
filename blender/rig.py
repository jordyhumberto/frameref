"""Crea el esqueleto a partir de las articulaciones, calcula los pesos y exporta el modelo.

Uso: blender --background --python rig.py -- <carpeta del modelo>
Lee work.blend y joints.json; escribe rigged.glb, rigged.fbx, rigged.blend,
rest.png, test.png y rig.json.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import intersect_point_line
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

model_dir = common.args()[0]
bpy.ops.wm.open_mainfile(filepath=os.path.join(model_dir, 'work.blend'))
body = bpy.data.objects['Cuerpo']
J = {name: Vector(p) for name, p in common.read_json(os.path.join(model_dir, 'joints.json')).items()}
lo, hi = common.bounds(body)
H = hi.z - lo.z

# (hueso, inicio, fin, padre, conectado al padre). Los padres van antes que los hijos.
waist = J['pelvis'].lerp(J['chest'], 0.45)
BONES = [
    ('hips', J['pelvis'], waist, None, False),
    ('spine', waist, J['chest'], 'hips', True),
    ('chest', J['chest'], J['neck'], 'spine', True),
    ('neck', J['neck'], J['head'], 'chest', True),
    ('head', J['head'], J['headTop'], 'neck', True),
]
for s in ('L', 'R'):
    clavicle = J['neck'].lerp(J['chest'], 0.2).lerp(J['shoulder.' + s], 0.2)
    BONES += [
        ('shoulder.' + s, clavicle, J['shoulder.' + s], 'chest', False),
        ('upper_arm.' + s, J['shoulder.' + s], J['elbow.' + s], 'shoulder.' + s, True),
        ('forearm.' + s, J['elbow.' + s], J['wrist.' + s], 'upper_arm.' + s, True),
        ('hand.' + s, J['wrist.' + s], J['hand.' + s], 'forearm.' + s, True),
        ('thigh.' + s, J['hip.' + s], J['knee.' + s], 'hips', False),
        ('shin.' + s, J['knee.' + s], J['ankle.' + s], 'thigh.' + s, True),
        ('foot.' + s, J['ankle.' + s], J['toe.' + s], 'shin.' + s, True),
    ]

armature = bpy.data.armatures.new('Esqueleto')
rig = bpy.data.objects.new('Esqueleto', armature)
bpy.context.scene.collection.objects.link(rig)
common.select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
for name, head, tail, parent, connected in BONES:
    bone = armature.edit_bones.new(name)
    if (tail - head).length < H * 0.005:
        common.fail('Hay dos puntos encima uno del otro (hueso "%s"). Sepáralos.' % name)
    bone.head, bone.tail = head, tail
    if parent:
        bone.parent = armature.edit_bones[parent]
        bone.use_connect = connected
bpy.ops.armature.select_all(action='SELECT')
bpy.ops.armature.calculate_roll(type='GLOBAL_NEG_Y')
bpy.ops.object.mode_set(mode='OBJECT')


def unweighted(obj):
    return [v.index for v in obj.data.vertices if sum(g.weight for g in v.groups) < 1e-4]


def auto_weights(obj):
    obj.vertex_groups.clear()
    obj.modifiers.clear()
    obj.parent = None
    common.select_only(obj, rig, active=rig)
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    return unweighted(obj)


method = 'auto'
missing = auto_weights(body)
total = len(body.data.vertices)

if len(missing) > total * 0.005:
    # El cálculo automático falla con mallas abiertas o hechas de varias piezas:
    # se calcula sobre una copia cerrada y se copian los pesos al modelo original.
    proxy = body.copy()
    proxy.data = body.data.copy()
    proxy.name = 'proxy'
    bpy.context.scene.collection.objects.link(proxy)
    proxy.vertex_groups.clear()
    proxy.modifiers.clear()
    proxy.parent = None
    if proxy.data.shape_keys:
        proxy.shape_key_clear()
    common.select_only(proxy)
    proxy.data.remesh_voxel_size = H / 140
    bpy.ops.object.voxel_remesh()
    proxy_missing = auto_weights(proxy)
    if len(proxy_missing) < len(proxy.data.vertices) * 0.5:
        method = 'proxy'
        tree = KDTree(len(proxy.data.vertices))
        weighted = [v for v in proxy.data.vertices if sum(g.weight for g in v.groups) >= 1e-4]
        for v in weighted:
            tree.insert(v.co, v.index)
        tree.balance()
        body.vertex_groups.clear()
        groups = {g.index: body.vertex_groups.new(name=g.name) for g in proxy.vertex_groups}
        for v in body.data.vertices:
            _, index, _ = tree.find(v.co)
            for g in proxy.data.vertices[index].groups:
                groups[g.group].add([v.index], g.weight, 'REPLACE')
    bpy.data.objects.remove(proxy, do_unlink=True)
    missing = unweighted(body)

def spread_from_neighbours(missing):
    """Los vértices sin peso copian el promedio de sus vecinos, para que no queden picos."""
    neighbours = {}
    for e in body.data.edges:
        a, b = e.vertices
        neighbours.setdefault(a, []).append(b)
        neighbours.setdefault(b, []).append(a)
    pending = set(missing)
    while pending:
        found = {}
        for index in pending:
            known = [n for n in neighbours.get(index, []) if n not in pending]
            if not known:
                continue
            weights = {}
            for n in known:
                for g in body.data.vertices[n].groups:
                    weights[g.group] = weights.get(g.group, 0) + g.weight / len(known)
            if sum(weights.values()) >= 1e-4:
                found[index] = weights
        if not found:
            break
        for index, weights in found.items():
            for group, weight in weights.items():
                body.vertex_groups[group].add([index], weight, 'REPLACE')
        pending -= found.keys()
    return sorted(pending)


if missing:
    missing = spread_from_neighbours(missing)

# Piezas sueltas sin ningún peso: se asignan al hueso más cercano.
fallback = len(missing)
if missing:
    for name, *_ in BONES:
        if name not in body.vertex_groups:
            body.vertex_groups.new(name=name)

    def distance(point, bone):
        head, tail = bone[1], bone[2]
        closest, factor = intersect_point_line(point, head, tail)
        closest = head if factor < 0 else tail if factor > 1 else closest
        return (point - closest).length

    for index in missing:
        co = body.data.vertices[index].co
        nearest = min(BONES, key=lambda b: distance(co, b))
        body.vertex_groups[nearest[0]].add([index], 1.0, 'REPLACE')
    if fallback > total * 0.5:
        method = 'cercania'

if body.parent is not rig:
    body.parent = rig
if not any(m.type == 'ARMATURE' for m in body.modifiers):
    body.modifiers.new('Esqueleto', 'ARMATURE').object = rig

bpy.ops.export_scene.gltf(filepath=os.path.join(model_dir, 'rigged.glb'), export_format='GLB')
common.select_only(rig, body)
bpy.ops.export_scene.fbx(
    filepath=os.path.join(model_dir, 'rigged.fbx'), use_selection=True,
    object_types={'ARMATURE', 'MESH'}, add_leaf_bones=False, path_mode='COPY', embed_textures=True,
)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(model_dir, 'rigged.blend'), compress=True)

# Imágenes de prueba: reposo y una pose con brazos, codos y rodillas doblados.
common.setup_render()
center = (0, 0, H * 0.57)
scale = max(hi.x - lo.x, H) * 1.36
three_quarter = (0.55, -1, 0.12)
common.render_view(os.path.join(model_dir, 'rest.png'), three_quarter, center, scale)


def rotate(bone_name, axis, degrees):
    """Gira un hueso alrededor de un eje del mundo que pasa por su base."""
    bpy.context.view_layer.update()
    bone = rig.pose.bones[bone_name]
    pivot = bone.head.copy()
    turn = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(degrees), 4, axis) @ Matrix.Translation(-pivot)
    bone.matrix = turn @ bone.matrix


rotate('upper_arm.L', 'Y', 60)    # brazo izquierdo hacia abajo
rotate('forearm.L', 'X', -50)     # codo hacia delante
rotate('upper_arm.R', 'Y', 20)    # brazo derecho arriba
rotate('forearm.R', 'Y', 75)      # codo doblado hacia arriba
rotate('thigh.L', 'X', -55)       # pierna izquierda adelante
rotate('shin.L', 'X', 75)         # rodilla doblada
rotate('head', 'Z', 20)
bpy.context.view_layer.update()
common.render_view(os.path.join(model_dir, 'test.png'), three_quarter, center, scale)

common.write_json(os.path.join(model_dir, 'rig.json'), {
    'bones': len(BONES),
    'vertices': total,
    'method': method,
    'fallbackVertices': fallback,
})
print('FRAMEREF_OK')
