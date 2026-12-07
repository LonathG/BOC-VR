"""
Placeholder AI customer for BOC VR (stylised mannequin with an expressive face).

Purpose: lets the lip sync / expression / gaze system be tested end to end before a licensed
realistic avatar is imported. Everything is generated here (no downloaded assets), so it is free
to use. Face blendshapes use Apple ARKit names, the same convention as Rocketbox (ARKit set),
MPFB face units and Character Creator, so the Unity FaceRig binds them without changes.

Run:  "C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe" -b --python build_placeholder_customer.py [-- norender]
Out:  BOC_VR/Assets/Avatars/Placeholder/CustomerPlaceholder.fbx (+ preview render in Avatars/Renders)
Conventions: metres, feet at z=0, character faces Blender -Y (Unity +Z), character's left is +X.
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix, Quaternion

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))            # ...\BOC
OUT_DIR = os.path.join(ROOT, "BOC_VR", "Assets", "Avatars", "Placeholder")
RENDERS = os.path.join(ROOT, "Avatars", "Renders")
NORENDER = "norender" in sys.argv
os.makedirs(OUT_DIR, exist_ok=True); os.makedirs(RENDERS, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = bpy.data.collections.new("Customer"); scene.collection.children.link(coll)


def mat(name, rgb, rough=0.6):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1); b.inputs["Roughness"].default_value = rough
    m.diffuse_color = (*rgb, 1)
    return m

SKIN = mat("M_Customer_Skin", (0.40, 0.25, 0.17), 0.55)
LIPS = mat("M_Customer_Lips", (0.30, 0.15, 0.12), 0.45)
MOUTH = mat("M_Customer_MouthInside", (0.10, 0.03, 0.03), 0.7)
HAIR = mat("M_Customer_Hair", (0.025, 0.02, 0.018), 0.5)
SHIRT = mat("M_Customer_Shirt", (0.55, 0.66, 0.80), 0.8)
TROUSERS = mat("M_Customer_Trousers", (0.10, 0.11, 0.13), 0.8)
SHOES = mat("M_Customer_Shoes", (0.05, 0.035, 0.03), 0.35)
EYEWHITE = mat("M_Customer_EyeWhite", (0.85, 0.83, 0.80), 0.2)
IRIS = mat("M_Customer_Iris", (0.10, 0.055, 0.03), 0.15)
BROW = mat("M_Customer_Brow", (0.03, 0.022, 0.02), 0.7)


def link(obj, parent=None):
    coll.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def empty(name, loc, parent=None):
    e = bpy.data.objects.new(name, None); e.empty_display_size = 0.03
    e.location = loc
    link(e, parent)
    if parent is not None:
        bpy.context.view_layer.update()
        e.matrix_parent_inverse = parent.matrix_world.inverted()
    return e


def mesh_obj(name, bm, mats, parent=None):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); link(o)
    if parent is not None:
        bpy.context.view_layer.update()
        o.parent = parent; o.matrix_parent_inverse = parent.matrix_world.inverted()
    return o


def add_keys(obj, keys):
    """keys: list of (name, fn(co Vector) -> new co Vector)."""
    obj.shape_key_add(name="Basis", from_mix=False)
    base = [v.co.copy() for v in obj.data.vertices]
    for name, fn in keys:
        k = obj.shape_key_add(name=name, from_mix=False)
        for i, co in enumerate(base):
            k.data[i].co = fn(co.copy())


# ---------------------------------------------------------------- body (lofted elliptical sections)
def loft(bm, sections, seg=20, cap_start=True, cap_end=True):
    """sections: list of (centre, rx, ry, material). Returns nothing; adds a closed tube to bm."""
    rings = []
    for c, rx, ry, m in sections:
        c = Vector(c)
        rings.append(([bm.verts.new(c + Vector((rx * math.cos(2 * math.pi * i / seg), ry * math.sin(2 * math.pi * i / seg), 0)))
                       for i in range(seg)], m))
    for k in range(len(rings) - 1):
        (r0, m0), (r1, _) = rings[k], rings[k + 1]
        for i in range(seg):
            j = (i + 1) % seg
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i])); f.material_index = m0
    if cap_start:
        f = bm.faces.new(list(reversed(rings[0][0]))); f.material_index = rings[0][1]
    if cap_end:
        f = bm.faces.new(rings[-1][0]); f.material_index = rings[-1][1]


def blob(bm, c, r, m):
    res = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=1.0)
    for v in res["verts"]:
        v.co = Vector((v.co.x * r[0], v.co.y * r[1], v.co.z * r[2])) + Vector(c)
        for f in v.link_faces: f.material_index = m


def build_body():
    SH, TR, SK, SO = 0, 1, 2, 3
    bm = bmesh.new()
    torso = [(0.84, 0.150, 0.100, TR), (0.92, 0.172, 0.112, TR), (0.97, 0.168, 0.108, SH), (1.06, 0.150, 0.098, SH),
             (1.16, 0.158, 0.104, SH), (1.26, 0.172, 0.110, SH), (1.34, 0.180, 0.104, SH), (1.395, 0.165, 0.086, SH),
             (1.425, 0.095, 0.065, SH), (1.44, 0.056, 0.052, SK), (1.50, 0.047, 0.050, SK), (1.545, 0.046, 0.050, SK)]
    loft(bm, [((0, 0.0, z), rx, ry, m) for z, rx, ry, m in torso])
    for s in (-1, 1):
        arm = [((s * 0.175, 0.0, 1.385), 0.050, 0.050, SH), ((s * 0.205, 0.0, 1.33), 0.052, 0.054, SH),
               ((s * 0.225, 0.005, 1.17), 0.045, 0.048, SH), ((s * 0.235, 0.0, 1.08), 0.042, 0.044, SH),
               ((s * 0.245, -0.012, 0.95), 0.038, 0.040, SH), ((s * 0.25, -0.02, 0.86), 0.031, 0.033, SK),
               ((s * 0.252, -0.022, 0.84), 0.029, 0.031, SK)]
        loft(bm, list(reversed(arm)))
        blob(bm, (s * 0.255, -0.025, 0.78), (0.022, 0.042, 0.065), SK)                # hand
        leg = [((s * 0.088, 0.0, 0.93), 0.082, 0.088, TR), ((s * 0.09, 0.0, 0.70), 0.070, 0.074, TR),
               ((s * 0.092, 0.005, 0.50), 0.056, 0.058, TR), ((s * 0.094, 0.01, 0.30), 0.052, 0.054, TR),
               ((s * 0.095, 0.012, 0.10), 0.045, 0.047, TR)]
        loft(bm, list(reversed(leg)))
        blob(bm, (s * 0.097, -0.035, 0.045), (0.050, 0.125, 0.048), SO)               # shoe
    me = bpy.data.meshes.new("Body"); bm.to_mesh(me); bm.free()
    for m in (SHIRT, TROUSERS, SKIN, SHOES): me.materials.append(m)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new("Body", me); link(o)
    return o


# ---------------------------------------------------------------- head and face
HC = Vector((0, 0.005, 1.615))      # head centre
HR = Vector((0.080, 0.095, 0.112))  # head radii (x, y, z)


def head_surface(x, z, out=0.0):
    """Point on the front of the head ellipsoid at (x, z), pushed 'out' metres along -Y."""
    q = 1 - (x / HR.x) ** 2 - ((z - HC.z) / HR.z) ** 2
    y = HC.y - HR.y * math.sqrt(max(q, 0.0)) - out
    return Vector((x, y, z))


def build_head(head):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=28, radius=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * HR.x, v.co.y * HR.y, v.co.z * HR.z)) + HC
        # Jaw/chin: narrow the lower face a little so it reads as a head, not an egg.
        if v.co.z < HC.z - 0.03:
            t = min(1.0, (HC.z - 0.03 - v.co.z) / 0.08)
            v.co.x *= 1 - 0.18 * t
    o = mesh_obj("HeadMesh", bm, [SKIN], head)

    # nose
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * 0.0105, v.co.y * 0.014, v.co.z * 0.020))
    nose = mesh_obj("Nose", bm, [SKIN], head)
    nose.location = head_surface(0, 1.600, -0.006)

    # ears
    for s in (-1, 1):
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=10, radius=1.0)
        for v in bm.verts: v.co = Vector((v.co.x * 0.008, v.co.y * 0.016, v.co.z * 0.028))
        e = mesh_obj("Ear_" + ("L" if s > 0 else "R"), bm, [SKIN], head)
        e.location = (s * (HR.x - 0.002), 0.012, 1.605)

    # hair: a shell over the top and back of the head
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=28, radius=1.0)
    kill = []
    for v in bm.verts:
        p = Vector((v.co.x * HR.x * 1.06, v.co.y * HR.y * 1.07, v.co.z * HR.z * 1.05)) + HC
        front_cut = 1.698 if p.y < -0.02 else 1.58
        if p.z < front_cut and not (p.y > 0.01 and p.z > 1.53):
            kill.append(v)
        v.co = p
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    mesh_obj("Hair", bm, [HAIR], head)


def build_mouth(head):
    """Lips + mouth opening as one mesh; ARKit mouth shapes are made by re-shaping its outline."""
    MZ = 1.548
    SEG, INNER = 32, (0.0, 0.45, 1.0)
    base = dict(w=0.021, hu=0.0022, hd=0.0022, corner=0.0, push=0.0, lip=1.0)

    def contour(th, p):
        c, s = math.cos(th), math.sin(th)
        x = p["w"] * c
        z = (p["hu"] if s > 0 else p["hd"]) * s
        z += p["corner"] * abs(c) ** 3
        return x, z

    rows = []  # (radial kind, value)
    for r in INNER: rows.append(("in", r))
    rows += [("lip", 0.5), ("lip", 1.0)]

    def point(th, row, p):
        x, z = contour(th, p)
        kind, r = row
        if kind == "in":
            out = -0.002 * (1 - r) + p["push"] * 0.6        # cavity sits slightly inside
            return head_surface(x * r, MZ + z * r, out=out)
        # lip ring: grows outward from the opening, thicker in the middle, thin at the corners
        c, s = math.cos(th), math.sin(th)
        thick = (0.0042 if s > 0 else 0.0052) * (0.35 + 0.65 * abs(s)) * p["lip"]
        n = Vector((c * 0.35, s)).normalized() if abs(s) > 1e-3 else Vector((math.copysign(1, c), 0))
        px, pz = x + n.x * thick * r, z + n.y * thick * r
        bulge = 0.0028 * math.sin(math.pi * r) * p["lip"] + p["push"]
        return head_surface(px, MZ + pz, out=bulge)

    bm = bmesh.new()
    centre = bm.verts.new(point(0.0, rows[0], base))
    vparams = [(0.0, rows[0])]
    grid = [None]
    for row in rows[1:]:
        ring = []
        for i in range(SEG):
            th = 2 * math.pi * i / SEG
            ring.append(bm.verts.new(point(th, row, base))); vparams.append((th, row))
        grid.append(ring)
    for i in range(SEG):
        j = (i + 1) % SEG
        f = bm.faces.new((centre, grid[1][j], grid[1][i])); f.material_index = 1
        for r in range(1, len(rows) - 1):
            f = bm.faces.new((grid[r][i], grid[r][j], grid[r + 1][j], grid[r + 1][i]))
            f.material_index = 1 if r < len(INNER) - 1 else 0
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.y > 0]   # face the viewer (-Y); Unity culls back faces
    bmesh.ops.reverse_faces(bm, faces=flip)
    bm.normal_update()
    o = mesh_obj("Mouth", bm, [LIPS, MOUTH], head)

    def shaped(**chg):
        p = dict(base); p.update(chg); return p

    variants = {
        "jawOpen":          shaped(hd=0.017, hu=0.0045, w=0.0185),
        "mouthFunnel":      shaped(w=0.0115, hu=0.0075, hd=0.0085, push=0.0045),
        "mouthPucker":      shaped(w=0.0085, hu=0.0016, hd=0.0016, push=0.0085, lip=1.25),
        "mouthStretch":     shaped(w=0.026, hu=0.0016, hd=0.0030),
        "mouthSmile":       shaped(w=0.0235, corner=0.0065, hu=0.0018),
        "mouthFrown":       shaped(corner=-0.0055),
        "mouthClose":       shaped(hu=0.0006, hd=0.0006),
        "mouthPress":       shaped(hu=0.0006, hd=0.0006, lip=0.55),
        "mouthShrugUpper":  shaped(hu=0.0045),
    }
    sided = {"mouthStretch", "mouthSmile", "mouthFrown", "mouthPress"}

    o.shape_key_add(name="Basis", from_mix=False)
    basis = [v.co.copy() for v in o.data.vertices]
    for name, p in variants.items():
        sides = [("Left", 1), ("Right", -1)] if name in sided else [("", 0)]
        for suffix, s in sides:
            k = o.shape_key_add(name=name + suffix, from_mix=False)
            for i, (th, row) in enumerate(vparams):
                target = point(th, row, p)
                if s == 0:
                    k.data[i].co = target
                else:
                    # blend by side; the centre line moves half way
                    x = basis[i].x
                    m = min(1.0, max(0.0, 0.5 + s * x / 0.012))
                    k.data[i].co = basis[i].lerp(target, m)
    return o


def build_eyes(head):
    for s, side in ((1, "Left"), (-1, "Right")):
        c = Vector((s * 0.031, HC.y - HR.y * 0.80, 1.640))
        eye = empty(side + "Eye", c, head)
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=14, radius=0.0118)
        ball = mesh_obj(side + "EyeBall", bm, [EYEWHITE], eye); ball.location = c
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
        for v in bm.verts: v.co = Vector((v.co.x * 0.0056, v.co.y * 0.0016, v.co.z * 0.0056))
        iris = mesh_obj(side + "Iris", bm, [IRIS], eye); iris.location = c + Vector((0, -0.0108, 0))

        # upper lid: a shell cap over the eye; ARKit eye shapes rotate it about the eye's X axis
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=0.0137)
        kill = [v for v in bm.verts if v.co.z < 0.0137 * math.cos(math.radians(74))]
        bmesh.ops.delete(bm, geom=kill, context='VERTS')
        rest = Matrix.Rotation(math.radians(4), 3, 'X')
        for v in bm.verts: v.co = rest @ v.co
        lid = mesh_obj(side + "Lid", bm, [SKIN], head)
        lid.location = c
        # lower lid (static rim)
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=0.0131)
        kill = [v for v in bm.verts if v.co.z > -0.0131 * math.cos(math.radians(62))]
        bmesh.ops.delete(bm, geom=kill, context='VERTS')
        lower = mesh_obj(side + "LowerLid", bm, [SKIN], head); lower.location = c

        def rot(deg):
            R = Matrix.Rotation(math.radians(deg), 3, 'X')
            return lambda co: R @ co
        add_keys(lid, [("eyeBlink" + side, rot(98)), ("eyeWide" + side, rot(-14)), ("eyeSquint" + side, rot(32))])

        # brow
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs((e.verts[0].co - e.verts[1].co).x) > 0.5], cuts=6, use_grid_fill=True)
        for v in bm.verts:
            v.co = Vector((v.co.x * 0.026, v.co.y * 0.004, v.co.z * 0.0042))
        brow = mesh_obj(side + "Brow", bm, [BROW], head)
        bx, bz = s * 0.033, 1.668
        for v in brow.data.vertices:
            x = bx + v.co.x
            arch = 0.003 * math.cos((v.co.x / 0.013) * 1.2)
            v.co = head_surface(x, bz + v.co.z + arch, out=0.0015 - v.co.y) - Vector((0, 0, 0))
        brow.location = (0, 0, 0)

        def brow_fn(inner_up=0.0, outer_up=0.0, down=0.0, _s=s, _bx=bx):
            def fn(co):
                inner = max(0.0, min(1.0, 0.5 - (co.x - _bx) * _s / 0.026))  # 1 at the inner end
                dz = inner * inner_up + (1 - inner) * outer_up - down * (0.6 + 0.6 * inner)
                dx = -_s * down * 0.25 * inner                                  # pull together when frowning
                return Vector((co.x + dx, co.y, co.z + dz))
            return fn
        add_keys(brow, [("browInnerUp", brow_fn(inner_up=0.010)),
                        ("browOuterUp" + side, brow_fn(outer_up=0.008)),
                        ("browDown" + side, brow_fn(down=0.0065))])


root = empty("CustomerPlaceholder", (0, 0, 0))
body = build_body(); body.parent = root
neck = empty("Neck", (0, 0, 1.47), root)
head = empty("Head", (0, 0.0, 1.53), neck)
build_head(head)
build_mouth(head)
build_eyes(head)

# ---------------------------------------------------------------- export
for o in coll.objects:   # neutral face in the file (Unity uses these as default weights)
    if o.type == 'MESH' and o.data.shape_keys:
        for kb in o.data.shape_keys.key_blocks: kb.value = 0.0
for o in bpy.data.objects: o.select_set(o.name in coll.objects)
out = os.path.join(OUT_DIR, "CustomerPlaceholder.fbx")
bpy.ops.export_scene.fbx(filepath=out, use_selection=True, object_types={'MESH', 'EMPTY'},
                         apply_unit_scale=True, apply_scale_options='FBX_SCALE_ALL', axis_forward='-Z', axis_up='Y',
                         bake_space_transform=False, use_mesh_modifiers=False, mesh_smooth_type='FACE',
                         add_leaf_bones=False, bake_anim=False, path_mode='AUTO', embed_textures=False)
print("Exported", out)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "Avatars", "CustomerPlaceholder.blend"))

# ---------------------------------------------------------------- preview renders (neutral + a few shapes)
if not NORENDER:
    scene.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_WORKBENCH'
    scene.render.resolution_x, scene.render.resolution_y = 700, 900
    world = bpy.data.worlds.new("W"); world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.55, 0.58, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    scene.world = world
    sun = bpy.data.objects.new("Key", bpy.data.lights.new("Key", 'SUN')); sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(55), 0, math.radians(-30)); scene.collection.objects.link(sun)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam")); scene.collection.objects.link(cam); scene.camera = cam

    def shoot(tag, loc, target, lens, keys=None):
        for o in coll.objects:
            if o.data is not None and getattr(o.data, "shape_keys", None):
                for kb in o.data.shape_keys.key_blocks[1:]:
                    kb.value = (keys or {}).get(kb.name, 0.0)
        cam.location = loc; cam.data.lens = lens
        cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(RENDERS, "placeholder_" + tag + ".png")
        bpy.ops.render.render(write_still=True)

    shoot("full", (0.9, -3.0, 1.2), (0, 0, 0.9), 50)
    face = ((0.15, -0.55, 1.62), (0, 0, 1.6), 85)
    shoot("face_neutral", *face)
    shoot("face_aa", *face, keys={"jawOpen": 1.0})
    shoot("face_oo", *face, keys={"mouthFunnel": 1.0, "jawOpen": 0.3})
    shoot("face_frustrated", *face, keys={"browDownLeft": .75, "browDownRight": .75, "mouthFrownLeft": .45, "mouthFrownRight": .45, "eyeSquintLeft": .35, "eyeSquintRight": .35})
    shoot("face_worried", *face, keys={"browInnerUp": .8, "mouthFrownLeft": .3, "mouthFrownRight": .3, "eyeWideLeft": .3, "eyeWideRight": .3})
    shoot("face_smile_blink", *face, keys={"mouthSmileLeft": .7, "mouthSmileRight": .7, "eyeBlinkLeft": 1, "eyeBlinkRight": 1})
    print("Renders in", RENDERS)
