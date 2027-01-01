"""Builds the globe of the overview: a mesh of the continents, and a still picture that is
shown until the 3D view has started.

    blender -b --factory-startup --python blender/globe.py

Land outlines: Natural Earth 1:110m (public domain).
"""

import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from studio import PUBLIC, material, render, reset, sun  # noqa: E402

GRID = 6  # degrees between points, so that flat triangles follow the curve of the sphere
TOP, BOTTOM = 1.009, 0.99
# Must match `HOME`, `FOV` and `DISTANCE` in src/app/ui/globe-scene.ts.
HOME = (18, 15)
FOV, DISTANCE = 28, 4.45


def on_sphere(lon, lat, radius=1.0):
    a, b = math.radians(lon), math.radians(lat)
    return Vector((math.cos(b) * math.cos(a), math.cos(b) * math.sin(a), math.sin(b))) * radius


def inside(x, y, rings):
    """Even-odd rule, so holes count as outside."""
    hit = False
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if (y1 > y) != (y2 > y) and x < x1 + (y - y1) / (y2 - y1) * (x2 - x1):
                hit = not hit
    return hit


def flat_land():
    """All land as even triangles on a plane of longitude and latitude."""
    bm = bmesh.new()
    for feature in json.loads((HERE / "land.geojson").read_text())["features"]:
        rings = feature["geometry"]["coordinates"]
        points, edges = [], []
        for ring in rings:
            first = len(points)
            for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                # Long straight stretches, as along the date line, need points in between too.
                steps = max(1, math.ceil(max(abs(x2 - x1), abs(y2 - y1)) / GRID))
                points += [
                    Vector((x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps))
                    for i in range(steps)
                ]
            count = len(points) - first
            edges += [(first + i, first + (i + 1) % count) for i in range(count)]
        coast = points[:]
        for row, y in enumerate(range(-90 + GRID // 2, 90, GRID)):
            for x in range(-180 + GRID // 2 * (row % 2), 180, GRID):
                p = Vector((x, y))
                if inside(x, y, rings) and min((p - c).length for c in coast) > GRID * 0.45:
                    points.append(p)
        verts, _, faces, *_ = delaunay_2d_cdt(points, edges, [], 1, 1e-5)
        made = [bm.verts.new((*v, 0)) for v in verts]
        for face in faces:
            x, y = sum((verts[i] for i in face), Vector((0, 0))) / 3
            if inside(x, y, rings):
                bm.faces.new([made[i] for i in face])
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    return bm


def is_seam(e):
    """The date line and the pole cut through land, but are not coasts."""
    a, b = (v.co for v in e.verts)
    return (abs(a.x) > 179.99 and abs(b.x) > 179.99) or (a.y < -89.99 and b.y < -89.99)


def build_land():
    bm = flat_land()
    coast = [e for e in bm.edges if e.is_boundary and not is_seam(e)]
    for v in bm.verts:
        v.co = on_sphere(v.co.x, v.co.y, TOP)
    for f in bm.faces:
        f.normal_update()
        if f.normal.dot(f.calc_center_median()) < 0:
            f.normal_flip()
        f.smooth = True
    walls = bmesh.ops.extrude_edge_only(bm, edges=coast)["geom"]
    for v in (g for g in walls if isinstance(g, bmesh.types.BMVert)):
        v.co = v.co.normalized() * BOTTOM
    for f in (g for g in walls if isinstance(g, bmesh.types.BMFace)):
        f.smooth = True
    for e in coast:
        e.smooth = False
    mesh = bpy.data.meshes.new("land")
    bm.to_mesh(mesh)
    bm.free()
    # Light the top like a perfect sphere, so that the grid does not show. Zero keeps the normal.
    normals = [Vector()] * len(mesh.loops)
    for face in mesh.polygons:
        corners = [mesh.vertices[mesh.loops[i].vertex_index].co for i in face.loop_indices]
        if min(c.length for c in corners) > 1:
            for i, c in zip(face.loop_indices, corners):
                normals[i] = c.normalized()
    mesh.normals_split_custom_set(normals)
    land = bpy.data.objects.new("land", mesh)
    bpy.context.collection.objects.link(land)
    return land


def export(land):
    bpy.ops.object.select_all(action="DESELECT")
    land.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(HERE / "out" / "land.glb"),
        use_selection=True,
        export_materials="NONE",
        export_texcoords=False,
        export_yup=True,
    )
    print("LAND", len(land.data.vertices), "vertices", len(land.data.polygons), "faces")


def picture(land, sea, ground):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=1)
    sky = bpy.context.scene.world.node_tree.nodes["Background"].inputs
    sky[0].default_value, sky[1].default_value = (1, 1, 1, 1), 0.5
    ocean = bpy.context.object
    bpy.ops.object.shade_smooth()
    ocean.data.materials.append(material("sea", sea, 0.75))
    land.data.materials.clear()
    land.data.materials.append(material("land", ground, 0.8))
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    bpy.context.collection.objects.link(camera)
    camera.location = on_sphere(*HOME, DISTANCE)
    camera.rotation_euler = (-camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.angle = math.radians(FOV)
    bpy.context.scene.camera = camera
    lights = [sun(camera, (-0.6, 0.8, 1), 1.75), sun(camera, (0.8, -0.2, 0.6), 0.35)]
    render(PUBLIC / "globe.webp", 720)
    for o in (ocean, camera, *lights):
        bpy.data.objects.remove(o)


if __name__ == "__main__":
    reset()
    (HERE / "out").mkdir(exist_ok=True)
    land = build_land()
    export(land)
    picture(land, "#1c2f6e", "#5a73bd")
