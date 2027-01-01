"""What the scenes share: materials, light and render settings."""

from pathlib import Path

import bpy
from mathutils import Vector

PUBLIC = Path(__file__).resolve().parent.parent / "public" / "art"


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.8, 0.88, 1, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.55
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 96
    scene.cycles.use_denoising = True
    scene.cycles.seed = 1
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    use_gpu(scene)


def use_gpu(scene):
    """Falls back to the processor when there is no supported card."""
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        if any(d.type == kind for d in prefs.devices):
            for d in prefs.devices:
                d.use = d.type == kind
            scene.cycles.device = "GPU"
            return


def linear(hex_colour):
    parts = [int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in parts], 1)


def material(name, colour, roughness=0.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = linear(colour)
    shader.inputs["Roughness"].default_value = roughness
    return m


def sun(camera, direction, strength, angle=0.35):
    """A sun that shines from `direction` as seen by the camera: right, up, towards the viewer."""
    data = bpy.data.lights.new("sun", "SUN")
    data.energy = strength
    data.angle = angle
    light = bpy.data.objects.new("sun", data)
    bpy.context.collection.objects.link(light)
    bpy.context.view_layer.update()
    way = camera.matrix_world.to_3x3() @ Vector(direction)
    light.rotation_euler = way.to_track_quat("Z", "Y").to_euler()
    return light


def render(path, size, quality=86):
    scene = bpy.context.scene
    path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = quality
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
