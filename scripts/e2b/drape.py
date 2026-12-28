"""Sews and drapes cloth with Blender (GPL-3.0, used as a program; https://www.blender.org). Run by tailor.mjs:
   /opt/blender/bin/python drape.py in.json out.bin
In: flat pieces already laid around the body, which of their points are sewn together, the body. Out: every frame. Y is up; metres."""
import json, struct, sys
import bpy
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

job = json.load(open(sys.argv[1]))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.gravity = (0, -9.81, 0)
scene.render.fps = 24
scene.frame_start, scene.frame_end = 1, job["frames"]

def mesh_object(name, points, edges, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, edges, faces)
    mesh.update()
    thing = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(thing)
    return thing

body = mesh_object("body", job["body"]["points"], [], job["body"]["tris"])
hit = body.modifiers.new("hit", "COLLISION").id_data.collision
hit.thickness_outer, hit.cloth_friction, hit.damping = 0.003, job["friction"], 0.5

# Each piece is filled with triangles while still flat, inside its own outline (darts stay open).
tris = []
for piece in job["pieces"]:
    base, flat, n = piece["base"], [Vector(p) for p in piece["flat"]], piece["border"]
    out = delaunay_2d_cdt(flat, [(i, (i + 1) % n) for i in range(n)], [], 1, 1e-7)
    back = [o[0] for o in out[3]]
    for face in out[2]:
        a, b, c = (base + back[i] for i in face)
        tris.append((a, c, b) if piece["flip"] else (a, b, c))

# The flat pattern is the cloth's resting shape; where it is laid around the body is only where it starts.
rest, start = job["rest"], job["start"]
cloth = mesh_object("cloth", rest, job["seams"], tris)
cloth.shape_key_add(name="flat")
laid = cloth.shape_key_add(name="laid")
for i, p in enumerate(start):
    laid.data[i].co = p
laid.value = 1.0
# A waistband holds trousers and skirts up: their upper edge is led to its place on the body and stays there.
if job["hold"]:
    held = cloth.shape_key_add(name="held")
    for i, p in enumerate(start):
        held.data[i].co = p
    for i, p in job["hold"]:
        held.data[i].co = p
    for frame, on in ((1, 0.0), (job["sewn"] - 12, 1.0)):
        laid.value, held.value = 1.0 - on, on
        laid.keyframe_insert("value", frame=frame)
        held.keyframe_insert("value", frame=frame)
soft = cloth.modifiers.new("cloth", "CLOTH")
s, c, f = soft.settings, soft.collision_settings, job["fabric"]
s.rest_shape_key = cloth.data.shape_keys.key_blocks["flat"]
s.quality, s.mass, s.air_damping = job["quality"], f["mass"], 1.0
s.tension_stiffness = s.compression_stiffness = f["stretch"]
s.shear_stiffness, s.bending_stiffness = f["shear"], f["bend"]
s.tension_damping = s.compression_damping = 10
s.use_sewing_springs, s.sewing_force_max = True, job["pull"]
c.collision_quality, c.distance_min, c.friction = 3, 0.0025, job["friction"]
c.use_self_collision, c.self_distance_min = True, 0.0025
if job["hold"]:
    group = cloth.vertex_groups.new(name="hold")
    group.add([i for i, _ in job["hold"]], 1.0, "REPLACE")
    s.vertex_group_mass, s.pin_stiffness = "hold", 1.0
# No weight until the seams are closed.
weight = s.effector_weights
for frame, value in ((1, 0.0), (job["sewn"] - 6, 0.0), (job["sewn"], 1.0)):
    weight.gravity = value
    weight.keyframe_insert("gravity", frame=frame)
soft.point_cache.frame_start, soft.point_cache.frame_end = 1, job["frames"]

with open(sys.argv[2], "wb") as file:
    file.write(struct.pack("<II", len(rest), len(tris)))
    for t in tris:
        file.write(struct.pack("<III", *t))
    for frame in range(1, job["frames"] + 1):
        scene.frame_set(frame)
        now = cloth.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
        numbers = [0.0] * (len(rest) * 3)
        now.vertices.foreach_get("co", numbers)
        file.write(struct.pack(f"<{len(numbers)}f", *numbers))
        if frame % 20 == 0:
            print(f"sewing and draping {frame * 100 // job['frames']}%", file=sys.stderr, flush=True)
