"""Crea una animación a partir de las poses detectadas en un tramo de video.

Uso: blender --background --python animate.py -- <carpeta del modelo>
Lee rigged.blend y anim.json:
  { "fps": 10, "smoothing": 0.7, "travel": false,
    "frames": [ null | { "world": [[x, y, z] x 33], "hip": [x, y] } ] }
`hip` es la posición de la cadera en la imagen, en metros (y hacia abajo). `null` = no se detectó.
Escribe anim.blend, anim.glb, anim.fbx, anim_result.json y anim_preview/*.png.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import posing  # noqa: E402

PREVIEW_SIZE = 420

model_dir = common.args()[0]
data = common.read_json(os.path.join(model_dir, 'anim.json'))
frames = data['frames']
count = len(frames)
found = [i for i, f in enumerate(frames) if f]
if len(found) < 2:
    common.fail('Solo se detectó a la persona en %d frame(s): no alcanza para una animación' % len(found))


def values(i):
    """Todos los números de un frame detectado, en una sola lista."""
    return [c for point in frames[i]['world'] for c in point] + frames[i]['hip']


# Rellena los huecos interpolando entre los frames detectados vecinos.
track = []
for i in range(count):
    before = max((j for j in found if j <= i), default=found[0])
    after = min((j for j in found if j >= i), default=found[-1])
    t = 0 if after == before else (i - before) / (after - before)
    track.append([a + (b - a) * t for a, b in zip(values(before), values(after))])


def smooth(series, sigma):
    """Suavizado gaussiano en el tiempo de una lista de listas de números."""
    if sigma <= 0:
        return series
    radius = math.ceil(sigma * 3)
    out = []
    for i in range(len(series)):
        window = range(max(0, i - radius), min(len(series), i + radius + 1))
        weights = [math.exp(-((j - i) ** 2) / (2 * sigma ** 2)) for j in window]
        total = sum(weights)
        out.append([sum(w * series[j][k] for w, j in zip(weights, window)) / total
                    for k in range(len(series[i]))])
    return out


track = smooth(track, float(data.get('smoothing', 0.7)))

bpy.ops.wm.open_mainfile(filepath=os.path.join(model_dir, 'rigged.blend'))
rig = bpy.data.objects['Esqueleto']
body = bpy.data.objects['Cuerpo']
skin = next(m for m in body.modifiers if m.type == 'ARMATURE')
for bone in rig.pose.bones:
    bone.rotation_mode = 'QUATERNION'

# 1. Calcula la pose de cada frame y la guarda (sin deformar la malla mientras se mueven huesos).
poses, lows, highs = [], [], []
for row in track:
    skin.show_viewport = False
    posing.apply(rig, [Vector((row[k * 3], row[k * 3 + 2], -row[k * 3 + 1])) for k in range(33)])
    skin.show_viewport = True
    bpy.context.view_layer.update()
    lo, hi = posing.bounds(body)
    lows.append(lo)
    highs.append(hi)
    poses.append({b.name: (b.rotation_quaternion.copy(), b.location.copy()) for b in rig.pose.bones})

# 2. Decide dónde va el cuerpo en cada frame.
if data.get('travel'):
    # Escala del desplazamiento: largo de pierna del modelo respecto al de la persona.
    bones = rig.data.bones
    model_leg = bones['thigh.L'].length + bones['shin.L'].length
    legs = sorted((Vector(w[23]) - Vector(w[25])).length + (Vector(w[25]) - Vector(w[27])).length
                  for w in (frames[i]['world'] for i in found))
    ratio = model_leg / max(legs[len(legs) // 2], 1e-3)
    side = [(row[99] - track[0][99]) * ratio for row in track]
    rise = [-(row[100] - track[0][100]) * ratio for row in track]
    ground = -min(lo.z + r for lo, r in zip(lows, rise))
    offsets = [Vector((x, 0, r + ground)) for x, r in zip(side, rise)]
else:
    heights = smooth([[-lo.z] for lo in lows], 0.6)
    offsets = [Vector((0, 0, h[0])) for h in heights]

# 3. Escribe los fotogramas clave.
scene = bpy.context.scene
fps = float(data.get('fps', 24))
scene.render.fps = max(1, round(fps))
scene.render.fps_base = scene.render.fps / fps
scene.frame_start, scene.frame_end = 1, count
to_hips = rig.data.bones['hips'].matrix_local.to_3x3().inverted()
previous = {}
for frame, (pose, offset) in enumerate(zip(poses, offsets), start=1):
    for bone in rig.pose.bones:
        rotation, location = pose[bone.name]
        rotation = rotation.copy()
        if bone.name in previous:
            rotation.make_compatible(previous[bone.name])  # evita giros de 360° entre frames
        previous[bone.name] = rotation
        bone.rotation_quaternion = rotation
        bone.location = location + to_hips @ offset if bone.name == 'hips' else location
        bone.keyframe_insert('rotation_quaternion', frame=frame)
        bone.keyframe_insert('location', frame=frame)
scene.frame_set(1)
posing.export(model_dir, 'anim', rig, body, common, os)

# 4. Vista previa: cada fotograma desde la cámara de la foto y desde un lado, con cámara fija.
lo = Vector([min(l[i] + o[i] for l, o in zip(lows, offsets)) for i in range(3)])
hi = Vector([max(h[i] + o[i] for h, o in zip(highs, offsets)) for i in range(3)])
center = (lo + hi) / 2
size = hi - lo
scale = max(size.x, size.y, size.z) * 1.1
common.setup_render()
scene.render.resolution_x = scene.render.resolution_y = PREVIEW_SIZE
preview = os.path.join(model_dir, 'anim_preview')
os.makedirs(preview, exist_ok=True)
for frame in range(1, count + 1):
    scene.frame_set(frame)
    common.render_view(os.path.join(preview, 'front_%04d.png' % frame), (0, -1, 0), center, scale)
    common.render_view(os.path.join(preview, 'side_%04d.png' % frame), (1, -0.35, 0.15), center, scale)

common.write_json(os.path.join(model_dir, 'anim_result.json'), {
    'frames': count,
    'detected': len(found),
    'fps': fps,
})
print('FRAMEREF_OK')
