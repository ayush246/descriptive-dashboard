"""Renders the small objects that stand for each feed, and the ones on empty pages.

    blender -b --factory-startup --python blender/objects.py            # all of them
    blender -b --factory-startup --python blender/objects.py -- tram    # only some
"""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from studio import PUBLIC, material, render, reset, sun  # noqa: E402

COLOURS = {
    "blue": "#2f7fe0",
    "deep": "#1d57a8",
    "sky": "#9cc6f7",
    "white": "#f3f6fa",
    "grey": "#c3cedd",
    "warm": "#f2a33a",
}


def paint(o, colour):
    o.data.materials.append(bpy.data.materials.get(colour) or material(colour, COLOURS[colour]))
    return o


def soften(o, width, segments=4):
    m = o.modifiers.new("bevel", "BEVEL")
    m.width, m.segments, m.limit_method = width, segments, "ANGLE"
    for face in o.data.polygons:
        face.use_smooth = True
    o.modifiers.new("normals", "WEIGHTED_NORMAL")
    return o


def box(size, at, colour, bevel=0.06, turn=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at, rotation=turn)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False)
    return paint(soften(o, min(bevel, min(size) * 0.49)), colour)


def disc(radius, height, at, colour, bevel=0.05, turn=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=96, radius=radius, depth=height, location=at, rotation=turn
    )
    return paint(soften(bpy.context.object, bevel), colour)


def ball(radius, at, colour):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=radius, location=at)
    bpy.ops.object.shade_smooth()
    return paint(bpy.context.object, colour)


def ring(radius, thick, at, colour, turn=(0, 0, 0), stretch=1.0):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=radius, minor_radius=thick, major_segments=96, minor_segments=24,
        location=at, rotation=turn,
    )
    o = bpy.context.object
    o.scale.x = stretch
    bpy.ops.object.shade_smooth()
    return paint(o, colour)


def curve(points, colour, closed=False, smooth=False, at=(0, 0, 0), **settings):
    data = bpy.data.curves.new("curve", "CURVE")
    data.dimensions = "2D" if settings.get("extrude") else "3D"
    if data.dimensions == "2D":
        data.fill_mode = "BOTH"
    data.resolution_u = 16
    data.bevel_resolution = 6
    data.use_fill_caps = True
    for name, value in settings.items():
        setattr(data, name, value)
    line = data.splines.new("NURBS" if smooth else "POLY")
    line.points.add(len(points) - 1)
    for p, xyz in zip(line.points, points):
        p.co = (*xyz, *[0] * (3 - len(xyz)), 1)
    line.use_cyclic_u = closed
    if smooth:
        line.order_u = 4
        line.use_endpoint_u = True
    o = bpy.data.objects.new("curve", data)
    o.location = at
    bpy.context.collection.objects.link(o)
    return paint(o, colour)


def plate(points, thick, at, colour, bevel=0.04):
    """A flat shape that stands up and faces the viewer. `points` are right and up."""
    o = curve(points, colour, closed=True, at=at, extrude=thick / 2, bevel_depth=bevel)
    o.rotation_euler.x = math.pi / 2
    return o


def tube(points, thick, colour, smooth=False):
    return curve(points, colour, smooth=smooth, bevel_depth=thick)


# ---- The objects. The viewer is at -Y, a little to the right and above. ----


def coins():
    for i in range(4):
        disc(0.62, 0.17, (-0.42 + 0.03 * (i % 2), 0.2, i * 0.19), "warm" if i == 3 else "blue")
    disc(0.42, 0.03, (-0.39, 0.2, 0.67), "white", 0.01)
    for i in range(2):
        disc(0.5, 0.16, (0.62 - 0.03 * i, -0.35, i * 0.18), "sky")


def message():
    box((1.7, 0.5, 1.15), (0, 0, 0.3), "blue", 0.24)
    plate([(-0.5, -0.1), (0.05, -0.1), (-0.5, -0.65)], 0.3, (0, 0, -0.1), "blue", 0.05)
    for x in (-0.45, 0, 0.45):
        ball(0.13, (x, -0.27, 0.3), "white")


def book():
    for side in (-1, 1):
        box((1.0, 1.4, 0.09), (side * 0.5, 0, 0.13), "blue", 0.04, (0, -side * 0.24, 0))
        box((0.92, 1.28, 0.17), (side * 0.47, 0, 0.26), "white", 0.05, (0, -side * 0.24, 0))
        for i in range(3):
            box((0.6, 0.07, 0.03), (side * 0.5, 0.35 - i * 0.3, 0.36), "sky", 0.01, (0, -side * 0.24, 0))
    box((0.13, 0.5, 0.03), (0.72, -0.5, 0.42), "warm", 0.01, (0, -0.24, 0))


def tram():
    box((0.85, 2.0, 1.1), (0, 0, 0.72), "blue", 0.16)
    box((0.87, 2.02, 0.16), (0, 0, 0.36), "white", 0.02)
    box((0.62, 0.06, 0.45), (0, -0.99, 0.92), "sky", 0.03)
    for y in (-0.6, 0, 0.6):
        box((0.06, 0.46, 0.42), (0.415, y, 0.92), "sky", 0.03)
    for x in (-0.26, 0.26):
        disc(0.08, 0.06, (x, -1.0, 0.5), "warm", 0.02, (math.pi / 2, 0, 0))
    box((0.6, 1.5, 0.14), (0, 0, 0.12), "deep", 0.04)
    box((0.4, 0.7, 0.12), (0, 0, 1.32), "grey", 0.05)
    for x in (-0.3, 0.3):
        box((0.07, 2.5, 0.06), (x, 0, 0), "grey", 0.02)


def links():
    ring(0.5, 0.17, (-0.45, 0, 0), "blue", (math.pi / 2 - 0.55, 0, 0), 1.35)
    ring(0.5, 0.17, (0.55, 0, 0), "warm", (math.pi / 2 + 0.75, 0, 0), 1.35)


def cloud():
    ball(0.52, (0.5, 0.45, 0.72), "warm")
    for x, z, r in ((-0.62, 0.02, 0.4), (-0.12, 0.27, 0.56), (0.45, 0.1, 0.44), (0.0, -0.05, 0.38)):
        ball(r, (x, -0.1, z), "white")
    for x, z in ((-0.5, -0.62), (0.0, -0.72), (0.48, -0.6)):
        ball(0.1, (x, -0.1, z), "blue")


def wind():
    def gust(z, left, right, turn, colour, y):
        r = 0.27 * abs(turn)
        up = 1 if turn > 0 else -1
        arc = [
            (right + r * math.sin(a), y, z + up * (r - r * math.cos(a)))
            for a in [i * math.radians(235) / 14 for i in range(15)]
        ]
        tube([(left, y, z), (left / 2, y, z), *arc], 0.105, colour, True)

    gust(0.22, -1.0, 0.35, 1.15, "blue", 0)
    gust(-0.05, -0.75, 0.72, 0.95, "sky", -0.1)
    gust(-0.32, -0.95, 0.2, -1.05, "blue", 0)


def quake():
    for i, (r, colour) in enumerate(((1.0, "sky"), (0.7, "blue"), (0.4, "deep"))):
        disc(r, 0.16, (0, 0, i * 0.14), colour, 0.04)
    line = [(-0.95, 0.75), (-0.5, 0.75), (-0.27, 1.3), (0.06, 0.42), (0.32, 1.02), (0.48, 0.75), (0.95, 0.75)]
    tube([(x, 0, z + 0.1) for x, z in line], 0.075, "warm")


def power():
    disc(0.95, 0.2, (0, 0.12, -0.95), "blue", 0.06)
    bolt = [(0.2, 1.05), (-0.62, -0.12), (-0.06, -0.12), (-0.24, -0.95), (0.62, 0.28), (0.06, 0.28)]
    plate(bolt, 0.24, (0, 0.05, 0.15), "warm", 0.06)


def exchange():
    def arrow(way, z, colour):
        shape = [(-0.95, -0.14), (0.25, -0.14), (0.25, -0.42), (0.95, 0), (0.25, 0.42), (0.25, 0.14), (-0.95, 0.14)]
        points = [(x * way, y * way) for x, y in shape]
        plate(points, 0.26, (0, 0, z), colour, 0.05)

    arrow(1, 0.5, "blue")
    arrow(-1, -0.5, "warm")


def news():
    box((1.35, 0.2, 1.75), (0, 0, 0), "white", 0.05)
    box((0.3, 0.16, 1.3), (0.78, 0.03, -0.2), "grey", 0.05)
    box((1.05, 0.05, 0.22), (0, -0.11, 0.62), "blue", 0.02)
    box((0.48, 0.05, 0.5), (-0.28, -0.11, 0.16), "warm", 0.02)
    for i in range(3):
        box((0.44, 0.04, 0.08), (0.3, -0.11, 0.36 - i * 0.2), "grey", 0.01)
    for i in range(3):
        box((1.05, 0.04, 0.08), (0, -0.11, -0.28 - i * 0.2), "grey", 0.01)


def shop():
    box((1.6, 1.0, 1.05), (0, 0.1, 0), "white", 0.05)
    for i in range(5):
        x = -0.72 + i * 0.36
        box((0.36, 0.62, 0.12), (x, -0.55, 0.56), "blue" if i % 2 == 0 else "white", 0.04, (0.55, 0, 0))
        disc(0.18, 0.1, (x, -0.79, 0.36), "blue" if i % 2 == 0 else "white", 0.03, (math.pi / 2, 0, 0))
    box((1.7, 1.1, 0.14), (0, 0.1, 0.72), "deep", 0.04)
    box((0.42, 0.08, 0.72), (0.42, -0.41, -0.16), "warm", 0.03)
    box((0.68, 0.08, 0.42), (-0.3, -0.41, -0.05), "sky", 0.03)
    box((2.0, 1.7, 0.12), (0, 0, -0.56), "grey", 0.05)


def sheet():
    box((1.3, 0.16, 1.7), (0, 0, 0), "white", 0.05)
    box((1.0, 0.05, 0.16), (0, -0.09, 0.6), "grey", 0.02)
    for x, h, colour in ((-0.36, 0.45, "sky"), (0, 0.75, "blue"), (0.36, 0.98, "warm")):
        box((0.24, 0.16, h), (x, -0.13, -0.62 + h / 2), colour, 0.04)


def board():
    box((2.0, 1.3, 0.14), (0, 0, -0.6), "grey", 0.06)
    for x, h, colour in ((-0.66, 0.5, "sky"), (-0.22, 0.85, "blue"), (0.22, 0.65, "blue"), (0.66, 1.2, "warm")):
        box((0.32, 0.32, h), (x, 0.2, -0.52 + h / 2), colour, 0.06)
    disc(0.26, 0.12, (-0.55, -0.35, -0.47), "deep", 0.04)
    box((0.7, 0.24, 0.1), (0.4, -0.35, -0.48), "white", 0.04)


def tasks():
    box((1.4, 0.16, 1.85), (0, 0.06, 0), "blue", 0.1)
    box((1.16, 0.1, 1.5), (0, -0.05, -0.08), "white", 0.04)
    box((0.56, 0.22, 0.24), (0, -0.04, 0.86), "warm", 0.07)
    for i in range(3):
        z = 0.4 - i * 0.45
        if i < 2:
            tube([(-0.44, -0.14, z), (-0.35, -0.14, z - 0.09), (-0.18, -0.14, z + 0.12)], 0.045, "blue")
        else:
            box((0.24, 0.08, 0.24), (-0.31, -0.1, z), "sky", 0.04)
        box((0.56, 0.05, 0.1), (0.2, -0.1, z), "grey", 0.02)


OBJECTS = {
    "live-crypto": coins,
    "live-bluesky": message,
    "live-wiki": book,
    "live-transit": tram,
    "live-bitcoin": links,
    "feed-weather": cloud,
    "feed-air": wind,
    "feed-quakes": quake,
    "feed-power": power,
    "feed-fx": exchange,
    "feed-news": news,
    "sample": shop,
    "file": sheet,
    "board": board,
    "tasks": tasks,
}


def frame():
    """Points the camera so that whatever was built fills the picture."""
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    bpy.context.collection.objects.link(camera)
    camera.data.type = "ORTHO"
    away = Vector((0.52, -1, 0.5)).normalized()
    camera.rotation_euler = away.to_track_quat("Z", "Y").to_euler()
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    to_camera = camera.matrix_world.to_3x3().inverted()
    seen = []
    for o in bpy.context.scene.objects:
        if o.type not in ("MESH", "CURVE"):
            continue
        whole = o.evaluated_get(graph)
        mesh = whole.to_mesh()
        seen += [to_camera @ (whole.matrix_world @ v.co) for v in mesh.vertices]
        whole.to_mesh_clear()
    low = [min(p[i] for p in seen) for i in (0, 1)]
    high = [max(p[i] for p in seen) for i in (0, 1)]
    centre = Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, 20))
    camera.location = camera.matrix_world.to_3x3() @ centre
    camera.data.ortho_scale = max(high[0] - low[0], high[1] - low[1]) * 1.05
    bpy.context.scene.camera = camera
    return camera


if __name__ == "__main__":
    only = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    for name, build in OBJECTS.items():
        if only and not any(o in (name, build.__name__) for o in only):
            continue
        reset()
        build()
        camera = frame()
        sun(camera, (-0.55, 0.9, 0.8), 2.4)
        sun(camera, (0.9, 0.1, 0.5), 0.5)
        render(PUBLIC / f"{name}.webp", 256)
