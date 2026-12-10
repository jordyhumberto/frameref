"""Importa un modelo, genera las vistas de frente y perfil y propone dónde van las articulaciones.

Uso: blender --background --python prepare.py -- <carpeta del modelo> <archivo fuente> <giro en grados>
Escribe work.blend, front.png, side.png y prepare.json.
"""
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

model_dir, source, rotation = common.args()[:3]
common.empty_scene()
common.import_model(os.path.join(model_dir, source))
body, had_rig = common.merge_meshes(float(rotation))

lo, hi = common.bounds(body)
size = hi - lo
H = size.z
if H <= 0:
    common.fail('El modelo no tiene altura: prueba a exportarlo de pie')
half_width = size.x / 2
center = (0.0, 0.0, H / 2)
scale = max(size.x, size.y, size.z) * 1.12

coords = [v.co for v in body.data.vertices]


def depth_at(x, z, default=0.0):
    """Punto medio en profundidad de la malla alrededor de (x, z)."""
    for radius in (0.025, 0.05, 0.1):
        r2 = (radius * H) ** 2
        ys = [c.y for c in coords if (c.x - x) ** 2 + (c.z - z) ** 2 <= r2]
        if ys:
            return (min(ys) + max(ys)) / 2
    return default


def find_neck():
    """Altura de la parte más estrecha bajo la cabeza y del arranque de los hombros (o None)."""
    step = H / 150
    widths = [0.0] * 151
    for c in coords:
        i = int(c.z / step)
        widths[i] = max(widths[i], abs(c.x))
    head = narrow = 0.0
    narrow_i = None
    for i in range(150, int(150 * 0.4), -1):
        w = widths[i]
        if not w:
            continue
        if narrow_i is None:
            head = max(head, w)
            if head > H * 0.03 and w < head * 0.75 and i < 147:
                narrow, narrow_i = w, i
        elif w < narrow:
            narrow, narrow_i = w, i
        elif w > narrow * 1.6:
            return narrow_i * step, (i + 1) * step
    return None


def find_crotch():
    """Altura más baja con malla en el eje central: donde se juntan las piernas (o None)."""
    central = [c.z for c in coords if abs(c.x) < H * 0.012]
    z = min(central, default=0)
    return z if 0.3 * H < z < 0.62 * H else None


def find_hand(sign):
    """Punta de la mano: lo que más sobresale hacia ese lado."""
    side = [c for c in coords if c.x * sign > 0 and c.z > 0.25 * H]
    reach = max((c.x * sign for c in side), default=half_width)
    tip = [c for c in side if c.x * sign >= reach * 0.96]
    if not tip:
        return sign * half_width, 0.80 * H
    return sign * reach, sum(c.z for c in tip) / len(tip)


# Propuesta inicial a partir de la forma del modelo, con proporciones humanas como respaldo
# (el usuario la corrige).
joints = {}


def put(name, x, z, y=None):
    joints[name] = [round(x, 5), round(depth_at(x, z) if y is None else y, 5), round(z, 5)]


crotch = find_crotch() or 0.48 * H
pelvis_z = crotch + 0.06 * H
hip_z = crotch + 0.04 * H
neck = find_neck()
if neck and neck[1] > pelvis_z + 0.1 * H:
    narrow_z, neck_z = neck
    neck_z = min(neck_z, narrow_z - 0.005 * H)
    head_z = narrow_z + 0.25 * (narrow_z - neck_z) + 0.02 * H
else:
    neck_z, head_z = 0.825 * H, 0.875 * H
if neck_z > 0.84 * H:  # nadie tiene el cuello tan alto: la detección se confundió con la barbilla
    neck_z, head_z = 0.825 * H, 0.875 * H
head_z = min(head_z, 0.93 * H)
torso = neck_z - pelvis_z

put('pelvis', 0, pelvis_z)
put('chest', 0, pelvis_z + 0.65 * torso)
put('neck', 0, neck_z)
put('head', 0, head_z)
put('headTop', 0, 0.985 * H)

shoulder_x = min(0.11 * H, half_width * 0.5)
shoulder_z = pelvis_z + 0.91 * torso
knee_z = (hip_z + 0.055 * H) / 2
for side, sign in (('L', 1), ('R', -1)):
    hand_x, hand_z = find_hand(sign)
    # El brazo es la línea del hombro a la punta de la mano: sirve para pose T y pose A.
    for name, t in (('shoulder', 0), ('elbow', 0.43), ('wrist', 0.77), ('hand', 0.97)):
        put(name + '.' + side, sign * shoulder_x + (hand_x - sign * shoulder_x) * t,
            shoulder_z + (hand_z - shoulder_z) * t)
    put('hip.' + side, sign * 0.055 * H, hip_z)
    put('knee.' + side, sign * 0.063 * H, knee_z)
    put('ankle.' + side, sign * 0.068 * H, 0.055 * H)
    ankle = joints['ankle.' + side]
    put('toe.' + side, sign * 0.07 * H, 0.015 * H, y=max(lo.y * 0.85, ankle[1] - 0.09 * H))

common.setup_render()
common.render_view(os.path.join(model_dir, 'front.png'), (0, -1, 0), center, scale)
common.render_view(os.path.join(model_dir, 'side.png'), (1, 0, 0), center, scale)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(model_dir, 'work.blend'), compress=True)

common.write_json(os.path.join(model_dir, 'prepare.json'), {
    'view': {'center': list(center), 'scale': scale},
    'size': list(size),
    'vertices': len(coords),
    'hadRig': had_rig,
    'joints': joints,
})
print('FRAMEREF_OK')
