"""Noyau logo in tinted glass with the engines in orbit, rendered by Blender.

Usage: blender -b --factory-startup -P render.py -- <dark|light> <icons dir> <out dir> [frame step]
Existing frames are kept, so an interrupted render resumes.
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Vector

ARGS = sys.argv[sys.argv.index("--") + 1:]
THEME, ICONS, OUT = ARGS[:3]
STEP = int(ARGS[3]) if len(ARGS) > 3 else 1
LIGHT = THEME == "light"
WIDTH, HEIGHT, SAMPLES, FRAMES = 1440, 1280, 256, 300
TAU = 2 * math.pi

ARC_RADIUS, ARC_HALF_WIDTH, ARC_BEVEL = 1.48, 0.16, 0.075
ORBIT_TILT, ORBIT_RADII = Euler((-1.12, 0, 0.2)), (1.98, 2.36)
BEAD_RADIUS = 0.215
# Engine, start angle, orbit.
BEADS = (("claude", 2.75, 0), ("codex", 5.75, 0), ("gemini", 0.45, 1), ("opencode", 3.45, 1), ("copilot", 4.75, 1))
CAMERA = Vector((0, 0, 11.6))
HALF_FOV = math.radians(12.2)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def linear(hex_color, gain=1):
    channels = bytes.fromhex(hex_color)
    return tuple(gain * (((c / 255 + 0.055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92) for c in channels) + (1,)


def add_object(name, data, parent=None):
    item = bpy.data.objects.new(name, data)
    scene.collection.objects.link(item)
    item.parent = parent
    return item


def principled(name, **inputs):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes["Principled BSDF"]
    for key, value in inputs.items():
        shader.inputs[key.replace("_", " ")].default_value = value
    return material


def emission(name, color, strength=1):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    tree = material.node_tree
    tree.nodes.clear()
    shader = tree.nodes.new("ShaderNodeEmission")
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    shader.inputs[0].default_value = color
    shader.inputs[1].default_value = strength
    tree.links.new(shader.outputs[0], output.inputs[0])
    return material


def sphere(radius, material, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=radius)
    item = bpy.context.object
    bpy.ops.object.shade_smooth()
    item.data.materials.append(material)
    item.parent = parent
    return item


def arc(start, end, material, parent):
    """Flat ring segment with round ends, extruded and bevelled."""
    curve = bpy.data.curves.new("arc", "CURVE")
    curve.dimensions, curve.fill_mode = "2D", "BOTH"
    curve.extrude, curve.bevel_depth, curve.bevel_resolution = 0.07, ARC_BEVEL, 10
    half = ARC_HALF_WIDTH - ARC_BEVEL
    steps, cap_steps = 160, 24

    def at(angle, radius):
        return math.cos(angle) * radius, math.sin(angle) * radius

    def cap(angle, facing):
        x, y = at(angle, ARC_RADIUS)
        turns = [facing - math.pi * i / cap_steps for i in range(1, cap_steps)]
        return [(x + math.cos(turn) * half, y + math.sin(turn) * half) for turn in turns]

    outer = [at(start + (end - start) * i / steps, ARC_RADIUS + half) for i in range(steps + 1)]
    inner = [at(end + (start - end) * i / steps, ARC_RADIUS - half) for i in range(steps + 1)]
    points = outer + cap(end, end) + inner + cap(start, start + math.pi)
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    spline.use_cyclic_u = spline.use_smooth = True
    for target, point in zip(spline.points, points):
        target.co = (*point, 0, 1)
    curve.materials.append(material)
    return add_object("arc", curve, parent)


def area_light(location, size, energy, color=(1, 1, 1)):
    light = bpy.data.lights.new("area", "AREA")
    light.shape = "RECTANGLE"
    light.size, light.size_y = size
    light.energy, light.color = energy, color
    item = add_object("area", light)
    item.location = location
    item.rotation_euler = (-Vector(location)).to_track_quat("-Z", "Y").to_euler()
    item.visible_camera = False


# The logo: two glass arcs that spin, a lit core in a glass shell.
rig = add_object("rig", None)
spin = add_object("spin", None, rig)
arc_glass = principled("arc", Base_Color=linear("a8f04c" if LIGHT else "c6ff7d"), Roughness=0.14, IOR=1.46, Transmission_Weight=1, Coat_Weight=0.5, Coat_Roughness=0.03)
shell_glass = principled("shell", Base_Color=linear("dcffb0"), Roughness=0.12, IOR=1.36, Transmission_Weight=1, Coat_Weight=1, Coat_Roughness=0.04)
for start, side in ((90, 1), (-90, -1)):
    angle = math.radians(start + 35)
    arc(angle, angle - math.radians(120), arc_glass, spin).rotation_euler = Euler((0.13 * side, 0.08 * side, 0))
sphere(0.64, shell_glass, rig)

core = emission("core", (1, 1, 1, 1))
tree = core.node_tree
facing = tree.nodes.new("ShaderNodeLayerWeight")
ramp = tree.nodes.new("ShaderNodeValToRGB")
stops = ramp.color_ramp.elements
stops[0].color = linear("e4ffb8", 1.5 if LIGHT else 2.6)
stops[1].color = linear("4f9a1a", 0.4 if LIGHT else 0.16)
stops.new(0.28).color = linear("b4fb58", 1.15)
stops.new(0.62).color = linear("8fdc36", 0.75 if LIGHT else 0.5)
tree.links.new(facing.outputs["Facing"], ramp.inputs[0])
tree.links.new(ramp.outputs[0], tree.nodes["Emission"].inputs[0])
sphere(0.5, core, rig)

# Lights: the core lights the arcs, long soft boxes draw the edges of the glass.
glow = bpy.data.lights.new("glow", "POINT")
glow.energy, glow.color, glow.shadow_soft_size = 60 if LIGHT else 210, linear("b8ff5e")[:3], 0.62
glow_object = add_object("glow", glow, rig)
glow_object.visible_camera = glow_object.visible_transmission = glow_object.visible_glossy = False
area_light((-3.5, 5.5, 3), (6, 1.6), 330)
area_light((6, 2.5, -1.5), (0.6, 6), 260)
area_light((-6, -1, -2), (0.5, 6), 160, (0.85, 1, 0.75))
area_light((2, -6, 2), (5, 0.5), 70, (0.75, 1, 0.5))
area_light((-3, 4, 9), (7, 4), 120)
area_light((4, -4, 8), (2, 5), 60, (0.8, 1, 0.6))
world = bpy.data.worlds.new("world")
scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = linear("f6f7f4", 0.75) if LIGHT else (0.012, 0.016, 0.013, 1)

# Orbits, and one bead per engine with its mark facing the camera.
orbit_line = emission("orbit", linear("7fae4a" if LIGHT else "6f9450"), 0.9 if LIGHT else 0.42)
for radius in ORBIT_RADII:
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=0.0038, major_segments=400, minor_segments=8)
    ring = bpy.context.object
    ring.data.materials.append(orbit_line)
    ring.rotation_euler = ORBIT_TILT
    ring.visible_shadow = False
bead_material = principled("bead", Base_Color=linear("ffffff" if LIGHT else "64736b"), Roughness=0.4, Coat_Weight=0.8, Coat_Roughness=0.12)
beads = []
for engine, angle, orbit in BEADS:
    bead = sphere(BEAD_RADIUS, bead_material)
    bpy.ops.mesh.primitive_plane_add(size=0.225)
    mark = bpy.context.object
    material = emission(engine, (1, 1, 1, 1))
    tree = material.node_tree
    image = tree.nodes.new("ShaderNodeTexImage")
    image.image = bpy.data.images.load(os.path.abspath(f"{ICONS}/{engine}{'-light' if LIGHT else ''}.png"))
    mix = tree.nodes.new("ShaderNodeMixShader")
    clear = tree.nodes.new("ShaderNodeBsdfTransparent")
    shader = tree.nodes["Emission"]
    tree.links.new(image.outputs[0], shader.inputs[0])
    tree.links.new(image.outputs[1], mix.inputs[0])
    tree.links.new(clear.outputs[0], mix.inputs[1])
    tree.links.new(shader.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], tree.nodes["Material Output"].inputs[0])
    mark.data.materials.append(material)
    mark.visible_shadow = mark.visible_glossy = False
    beads.append((bead, mark, angle, ORBIT_RADII[orbit]))

lens = bpy.data.cameras.new("camera")
lens.sensor_fit, lens.sensor_height = "VERTICAL", 24
lens.lens = 12 / math.tan(HALF_FOV)
scene.camera = add_object("camera", lens)
scene.camera.location = CAMERA

scene.render.engine = "CYCLES"
preferences = bpy.context.preferences.addons["cycles"].preferences
preferences.compute_device_type = "OPTIX"
preferences.get_devices()
for device in preferences.devices:
    device.use = device.type == "OPTIX"
cycles = scene.cycles
cycles.device, cycles.samples, cycles.seed = "GPU", SAMPLES, 3
cycles.use_denoising, cycles.denoiser, cycles.denoising_input_passes = True, "OPENIMAGEDENOISE", "RGB_ALBEDO_NORMAL"
cycles.max_bounces, cycles.transmission_bounces, cycles.sample_clamp_indirect = 9, 8, 4
cycles.caustics_refractive = cycles.caustics_reflective = False
cycles.film_transparent_glass = scene.render.film_transparent = scene.render.use_persistent_data = True
scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
scene.view_settings.view_transform = "Khronos PBR Neutral"
scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"

# The logo looks the same after half a turn, so the arcs spin 180 degrees while the beads make a full orbit.
os.makedirs(OUT, exist_ok=True)
for frame in range(0, FRAMES, STEP):
    path = os.path.abspath(f"{OUT}/{frame:04d}.png")
    if os.path.exists(path):
        continue
    turn = frame / FRAMES
    rig.rotation_euler = Euler((math.radians(-16 + 3 * math.sin(TAU * turn)), math.radians(-24 + 5 * math.cos(TAU * turn)), 0))
    spin.rotation_euler.z = -math.pi * turn
    for bead, mark, angle, radius in beads:
        position = Vector((math.cos(angle + TAU * turn) * radius, math.sin(angle + TAU * turn) * radius, 0))
        position.rotate(ORBIT_TILT)
        view = (CAMERA - position).normalized()
        bead.location = position
        mark.location = position + view * (BEAD_RADIUS + 0.006)
        mark.rotation_euler = Euler((-math.asin(view.y), math.asin(view.x), 0))
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
