"""Pone el modelo con huesos en la pose detectada en una imagen.

Uso: blender --background --python pose.py -- <carpeta del modelo>
Lee rigged.blend y pose.json (los 33 puntos 3D de MediaPipe Pose); escribe posed.glb, posed.fbx,
posed.blend, pose_front.png y pose_side.png.
"""
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import posing  # noqa: E402

model_dir = common.args()[0]
landmarks = common.read_json(os.path.join(model_dir, 'pose.json'))['landmarks']
bpy.ops.wm.open_mainfile(filepath=os.path.join(model_dir, 'rigged.blend'))
rig = bpy.data.objects['Esqueleto']
body = bpy.data.objects['Cuerpo']

posing.apply(rig, posing.to_blender(landmarks))
# Apoya el punto más bajo en el suelo.
posing.move(rig, Vector((0, 0, -posing.bounds(body)[0].z)))

# La pose se guarda como una animación de un fotograma para que viaje en GLB y FBX.
scene = bpy.context.scene
scene.frame_start = scene.frame_end = 1
for bone in rig.pose.bones:
    bone.rotation_mode = 'QUATERNION'
for bone in rig.pose.bones:
    bone.keyframe_insert('rotation_quaternion', frame=1)
    bone.keyframe_insert('location', frame=1)
scene.frame_set(1)
posing.export(model_dir, 'posed', rig, body, common, os)

common.setup_render()
lo, hi = posing.bounds(body)
center = (lo + hi) / 2
size = hi - lo
scale = max(size.x, size.y, size.z) * 1.15
# Vista igual a la de la cámara de la foto, y otra girada para comprobar la profundidad.
common.render_view(os.path.join(model_dir, 'pose_front.png'), (0, -1, 0), center, scale)
common.render_view(os.path.join(model_dir, 'pose_side.png'), (1, -0.35, 0.15), center, scale)
print('FRAMEREF_OK')
