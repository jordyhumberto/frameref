"""Convierte los 33 puntos 3D de MediaPipe Pose en giros de los huesos del modelo."""
import math

import bpy
from mathutils import Matrix, Vector

SIDES = {
    #      hombro codo muñeca meñique índice cadera rodilla tobillo punta
    'L': (11, 13, 15, 17, 19, 23, 25, 27, 31),
    'R': (12, 14, 16, 18, 20, 24, 26, 28, 32),
}
NOSE, EAR_L, EAR_R = 0, 7, 8


def to_blender(landmarks):
    """MediaPipe: x a la derecha de la imagen, y hacia abajo, z alejándose de la cámara.
    Blender: la cámara mira hacia +Y y Z es arriba."""
    return [Vector((p['x'], p['z'], -p['y'])) for p in landmarks]


def basis(lateral, up):
    """Orientación a partir del eje izquierda-derecha (X) y el eje vertical (Z) del cuerpo."""
    z = up.normalized()
    x = (lateral - z * lateral.dot(z)).normalized()
    return Matrix((x, z.cross(x), z)).transposed()


def apply(rig, P):
    """Pone el esqueleto en la pose dada por los puntos P (ya en coordenadas de Blender)."""

    def mid(a, b):
        return (P[a] + P[b]) / 2

    def orient(name, rotation):
        """Aplica a un hueso un giro completo respecto de su posición de reposo."""
        bpy.context.view_layer.update()
        bone = rig.pose.bones[name]
        rest = bone.bone.matrix_local.to_3x3()
        bone.matrix = Matrix.Translation(bone.head) @ (rotation @ rest).to_4x4()

    def aim(name, target):
        """Gira un hueso lo mínimo necesario para que apunte hacia `target`."""
        if target.length < 1e-6:
            return
        bpy.context.view_layer.update()
        bone = rig.pose.bones[name]
        current = bone.matrix.to_3x3()
        turn = (current @ Vector((0, 1, 0))).rotation_difference(target.normalized())
        bone.matrix = Matrix.Translation(bone.head) @ (turn.to_matrix() @ current).to_4x4()

    for bone in rig.pose.bones:
        bone.matrix_basis.identity()

    spine_up = (mid(11, 12) - mid(23, 24)).normalized()
    orient('hips', basis(P[23] - P[24], spine_up))
    aim('spine', spine_up)
    orient('chest', basis(P[11] - P[12], spine_up))

    # Cabeza: las orejas dan el eje lateral y la nariz hacia dónde mira.
    lateral = (P[EAR_L] - P[EAR_R]).normalized()
    forward = P[NOSE] - mid(EAR_L, EAR_R)
    forward = (forward - lateral * forward.dot(lateral)).normalized()
    # La nariz queda algo por debajo de las orejas: se compensa para que la cabeza no cabecee.
    forward = Matrix.Rotation(math.radians(-15), 3, lateral) @ forward
    head_up = lateral.cross(-forward).normalized()
    aim('neck', spine_up.lerp(head_up, 0.5))
    orient('head', basis(lateral, head_up))

    for side, (shoulder, elbow, wrist, pinky, index, hip, knee, ankle, toe) in SIDES.items():
        aim('upper_arm.' + side, P[elbow] - P[shoulder])
        aim('forearm.' + side, P[wrist] - P[elbow])
        aim('hand.' + side, mid(pinky, index) - P[wrist])
        aim('thigh.' + side, P[knee] - P[hip])
        aim('shin.' + side, P[ankle] - P[knee])
        aim('foot.' + side, P[toe] - P[ankle])
    bpy.context.view_layer.update()


def bounds(body):
    """Caja que ocupa la malla ya deformada."""
    evaluated = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    world = evaluated.matrix_world
    cos = [world @ v.co for v in evaluated.data.vertices]
    return (Vector([min(c[i] for c in cos) for i in range(3)]),
            Vector([max(c[i] for c in cos) for i in range(3)]))


def move(rig, offset):
    """Desplaza todo el cuerpo moviendo el hueso de la cadera."""
    hips = rig.pose.bones['hips']
    hips.matrix = Matrix.Translation(offset) @ hips.matrix
    bpy.context.view_layer.update()


def export(model_dir, name, rig, body, common, os):
    """Guarda .blend, .glb y .fbx con la pose o animación actual."""
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(model_dir, name + '.blend'), compress=True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(model_dir, name + '.glb'), export_format='GLB',
                              export_rest_position_armature=False)
    common.select_only(rig, body)
    bpy.ops.export_scene.fbx(
        filepath=os.path.join(model_dir, name + '.fbx'), use_selection=True,
        object_types={'ARMATURE', 'MESH'}, add_leaf_bones=False, path_mode='COPY', embed_textures=True,
        bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False, bake_anim_simplify_factor=0.0,
    )
