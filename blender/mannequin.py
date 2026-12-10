"""Genera un maniquí humanoide sencillo en pose T, sin huesos.

Uso: blender --background --python mannequin.py -- <salida.glb>
Mide 1,75 m y mira hacia -Y (el frente en Blender).
"""
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

out = common.args()[0]
common.empty_scene()
parts = []


def ellipsoid(center, radii):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, location=center)
    o = bpy.context.object
    o.scale = radii
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    parts.append(o)


def limb(a, b, r1, r2):
    """Segmento cónico con extremos redondeados entre dos puntos."""
    a, b = Vector(a), Vector(b)
    axis = b - a
    bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=r1, radius2=r2, depth=axis.length, location=(a + b) / 2)
    o = bpy.context.object
    o.rotation_euler = axis.to_track_quat('Z', 'Y').to_euler()
    parts.append(o)
    ellipsoid(a, (r1, r1, r1))
    ellipsoid(b, (r2, r2, r2))


# Cabeza y cuello
ellipsoid((0, -0.005, 1.63), (0.095, 0.105, 0.12))
ellipsoid((0, -0.105, 1.61), (0.015, 0.02, 0.02))  # nariz: indica hacia dónde mira
limb((0, 0, 1.43), (0, 0, 1.56), 0.052, 0.047)
# Tronco
ellipsoid((0, 0, 1.30), (0.165, 0.11, 0.17))
limb((0, 0, 1.05), (0, 0, 1.28), 0.11, 0.125)
ellipsoid((0, 0, 0.97), (0.15, 0.11, 0.11))

for side in (1, -1):
    # Brazo
    limb((side * 0.10, 0, 1.40), (side * 0.19, 0, 1.40), 0.065, 0.058)
    limb((side * 0.19, 0, 1.40), (side * 0.47, 0, 1.40), 0.052, 0.038)
    limb((side * 0.47, 0, 1.40), (side * 0.72, 0, 1.40), 0.039, 0.027)
    ellipsoid((side * 0.795, 0, 1.40), (0.085, 0.045, 0.022))
    # Pierna
    limb((side * 0.095, 0, 0.93), (side * 0.11, 0, 0.51), 0.082, 0.052)
    limb((side * 0.11, 0, 0.51), (side * 0.12, 0.01, 0.09), 0.054, 0.034)
    ellipsoid((side * 0.12, -0.055, 0.04), (0.05, 0.125, 0.04))

common.select_only(*parts)
bpy.ops.object.join()
body = bpy.context.object
body.name = 'Maniqui'
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# Funde todas las piezas en una sola superficie cerrada.
body.data.remesh_voxel_size = 0.011
bpy.ops.object.voxel_remesh()
smooth = body.modifiers.new('suavizar', 'SMOOTH')
smooth.iterations = 4
smooth.factor = 0.6
bpy.ops.object.modifier_apply(modifier=smooth.name)
bpy.ops.object.shade_smooth()

bpy.ops.export_scene.gltf(filepath=out, export_format='GLB')
print('FRAMEREF_OK')
