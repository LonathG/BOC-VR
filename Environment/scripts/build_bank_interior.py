"""
BOC VR Training - Modern Sri Lankan bank branch interior (no branding).
Procedural, reproducible Blender build script (Blender 5.0+).

Run headless:
  blender -b --python build_bank_interior.py            (build + export + renders)
  blender -b --python build_bank_interior.py -- norender

Everything is generated from code: geometry, PBR textures, lightmap UVs,
preview lighting, cameras, colliders, gameplay markers and the FBX exports.
Units: metres. Blender convention: +Z up, a prop's "front" faces -Y.
"""
import bpy, bmesh, math, os, sys, random
import numpy as np
from mathutils import Vector, Matrix

# ----------------------------------------------------------------------------- paths
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEX = os.path.join(ROOT, "Textures")
FBX = os.path.join(ROOT, "FBX")
PROPS = os.path.join(FBX, "Props")
RENDERS = os.path.join(ROOT, "Renders")
for d in (TEX, FBX, PROPS, RENDERS):
    os.makedirs(d, exist_ok=True)
BLEND = os.path.join(ROOT, "BOC_Bank_Interior.blend")
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
DO_RENDER = "norender" not in ARGS
DO_EXPORT = "noexport" not in ARGS
SAMPLES = 96
RES = (1600, 900)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
R = math.radians


def lin(c):
    return tuple((x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c)


# ----------------------------------------------------------------------------- collections
def new_coll(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or scene.collection).children.link(c)
    return c


ROOTC = new_coll("BOC_Bank_Interior")
C_ARCH = new_coll("01_Architecture_Static", ROOTC)
C_CEIL = new_coll("02_Ceiling_Fixtures_Static", ROOTC)
C_COUNTER = new_coll("03_Teller_Counters", ROOTC)
C_FURN = new_coll("04_Furniture", ROOTC)
C_EQUIP = new_coll("05_Equipment_Interactive", ROOTC)
C_DECOR = new_coll("06_Decor", ROOTC)
C_DOORS = new_coll("07_Doors_Interactive", ROOTC)
C_MARK = new_coll("08_Gameplay_Markers", ROOTC)
C_COL = new_coll("09_Colliders", ROOTC)
C_EXT = new_coll("10_Exterior", ROOTC)
C_LIGHT = new_coll("90_Lighting_Preview_NotExported")
C_CAM = new_coll("91_Cameras_NotExported")

# ============================================================================ TEXTURES
N = 1024


def vnoise(n, cy, cx, seed):
    """Tileable value noise, n x n, with cy x cx lattice cells."""
    g = np.random.default_rng(seed).random((cy, cx))
    def axis(cells):
        x = np.arange(n) * cells / n
        i0 = np.floor(x).astype(int)
        f = x - i0
        f = f * f * (3 - 2 * f)
        return i0 % cells, (i0 + 1) % cells, f
    y0, y1, fy = axis(cy)
    x0, x1, fx = axis(cx)
    a = g[np.ix_(y0, x0)]; b = g[np.ix_(y0, x1)]
    c = g[np.ix_(y1, x0)]; d = g[np.ix_(y1, x1)]
    fy = fy[:, None]; fx = fx[None, :]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def fbm(n, cells, octaves, seed, sx=1, sy=1):
    out = np.zeros((n, n)); amp = 1.0; tot = 0
    for o in range(octaves):
        c = cells * (2 ** o)
        out += amp * vnoise(n, max(1, c * sy), max(1, c * sx), seed + o * 17)
        tot += amp; amp *= 0.5
    return out / tot


def save_img(name, rgb):
    h, w, _ = rgb.shape
    img = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = np.clip(rgb, 0, 1)
    img.pixels.foreach_set(px.ravel())
    path = os.path.join(TEX, name + ".png")
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)
    img = bpy.data.images.load(path)
    img.filepath = bpy.path.relpath(path)
    return img


def tex_floor():
    y, x = np.mgrid[0:N, 0:N] / N
    n1 = fbm(N, 4, 5, 1); n2 = fbm(N, 16, 3, 2)
    veins = np.exp(-np.abs(np.sin((x * 2 + y * 1) * math.pi * 3 + n1 * 7.0)) * 18) * (n2 > 0.45)
    tone = 0.95 + 0.07 * (n2 - 0.5) + 0.04 * (n1 - 0.5) - 0.05 * veins
    base = np.array([0.84, 0.77, 0.66])
    rgb = base[None, None, :] * tone[..., None]
    rng = np.random.default_rng(3)
    ti = (x * 2).astype(int); tj = (y * 2).astype(int)
    tint = 1 + rng.uniform(-0.03, 0.03, (2, 2))
    rgb *= tint[tj, ti][..., None]
    gx = (x * 2) % 1; gy = (y * 2) % 1
    e = 2.5 / 512
    grout = (gx < e) | (gx > 1 - e) | (gy < e) | (gy > 1 - e)
    rgb[grout] = (0.62, 0.58, 0.52)
    return save_img("T_Floor_Tile_BaseColor", rgb)


def tex_wood():
    y, x = np.mgrid[0:N, 0:N] / N
    low = fbm(N, 2, 3, 11)
    streak = fbm(N, 1, 4, 12, sx=96, sy=2)
    t = np.sin(2 * math.pi * (x * 46 + low * 0.8 + 0.15 * np.sin(2 * math.pi * y))) * 0.5 + 0.5
    v = 0.30 * t ** 3 + 0.70 * streak
    dark = np.array([0.30, 0.17, 0.09]); light = np.array([0.52, 0.32, 0.18])
    rgb = dark + (light - dark) * v[..., None]
    rgb *= (0.92 + 0.16 * low)[..., None]
    return save_img("T_Wood_Teak_BaseColor", rgb)


def tex_stone():
    y, x = np.mgrid[0:N, 0:N] / N
    n1 = fbm(N, 6, 5, 21); n2 = fbm(N, 24, 3, 22)
    rgb = np.array([0.82, 0.75, 0.64])[None, None, :] * (0.95 + 0.08 * (n1 - 0.5) + 0.05 * (n2 - 0.5))[..., None]
    rng = np.random.default_rng(5)
    pi = (x * 2).astype(int); pj = (y * 4).astype(int)
    tint = 1 + rng.uniform(-0.025, 0.025, (4, 2))
    rgb *= tint[pj, pi][..., None]
    gx = (x * 2) % 1; gy = (y * 4) % 1
    joint = (gx < 0.004) | (gx > 0.996) | (gy < 0.008) | (gy > 0.992)
    rgb[joint] = (0.64, 0.58, 0.50)
    return save_img("T_Stone_Panel_BaseColor", rgb)


# ---- stylised local landscape "photographs" (procedurally painted, royalty free)
S = 512


def grad(yy, c0, c1, a=0.0, b=1.0):
    t = np.clip((yy - a) / (b - a), 0, 1)[..., None]
    return np.array(c0) * (1 - t) + np.array(c1) * t


def stamp(img, cx, cy, r, col):
    x0, x1 = int((cx - r) * S), int((cx + r) * S) + 1
    y0, y1 = int((cy - r) * S), int((cy + r) * S) + 1
    x0, y0 = max(0, x0), max(0, y0); x1, y1 = min(S, x1), min(S, y1)
    if x1 <= x0 or y1 <= y0:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1] / S
    m = (xx - cx) ** 2 + (yy - cy) ** 2 < r * r
    img[y0:y1, x0:x1][m] = col


def palm(img, bx, by, h, lean, seed):
    rng = np.random.default_rng(seed)
    for t in np.linspace(0, 1, 120):
        stamp(img, bx + lean * t * t, by + h * t, 0.006 * (1.2 - 0.4 * t), (0.25, 0.18, 0.12))
    tx, ty = bx + lean, by + h
    for a in np.linspace(0, 2 * math.pi, 11, endpoint=False) + rng.uniform(0, 0.4):
        for r in np.linspace(0, 0.14, 40):
            stamp(img, tx + r * math.cos(a), ty + r * math.sin(a) * 0.55 - 1.6 * r * r,
                  0.007 * (1 - r / 0.16) + 0.002, (0.10, 0.26, 0.10))


def paint_sigiriya():
    yy, xx = np.mgrid[0:S, 0:S] / S
    img = grad(yy, (0.86, 0.90, 0.93), (0.38, 0.60, 0.86), 0.35, 1.0)
    cl = fbm(S, 4, 4, 31)
    cm = np.clip((cl - 0.55) * 5, 0, 1) * (yy > 0.55)
    img = img * (1 - cm[..., None] * 0.8) + cm[..., None] * 0.8 * np.array([1, 1, 1])
    hill = 0.42 + 0.03 * np.sin(xx * 9) + 0.04 * fbm(S, 3, 2, 32)
    img[yy < hill] = (0.47, 0.60, 0.58)
    # rock
    top = 0.80 - 0.10 * ((xx - 0.55) / 0.17) ** 4
    w = 0.21 - 0.05 * np.clip((yy - 0.3) / 0.5, 0, 1)
    rock = (np.abs(xx - 0.55) < w) & (yy < top) & (yy > 0.3)
    streak = fbm(S, 1, 4, 33, sx=48, sy=3)
    rc = np.array([0.62, 0.40, 0.28])[None, None, :] * (0.65 + 0.45 * streak + 0.25 * (xx - 0.45))[..., None]
    img[rock] = rc[rock]
    veg = rock & (yy > top - 0.025)
    img[veg] = (0.22, 0.38, 0.16)
    # jungle foreground
    canopy = 0.38 + 0.05 * fbm(S, 6, 3, 34)
    jg = fbm(S, 12, 3, 35)
    jc = np.array([0.10, 0.26, 0.08]) + (np.array([0.30, 0.50, 0.18]) - np.array([0.10, 0.26, 0.08])) * jg[..., None]
    m = yy < canopy
    img[m] = jc[m]
    return img


def paint_lighthouse():
    yy, xx = np.mgrid[0:S, 0:S] / S
    img = grad(yy, (0.88, 0.92, 0.95), (0.30, 0.55, 0.85), 0.45, 1.0)
    cl = fbm(S, 3, 4, 41)
    cm = np.clip((cl - 0.58) * 5, 0, 1) * (yy > 0.6)
    img = img * (1 - cm[..., None] * 0.7) + cm[..., None] * 0.7
    sea = (yy < 0.47)
    img[sea] = (grad(yy, (0.20, 0.62, 0.66), (0.08, 0.35, 0.55), 0.25, 0.47))[sea]
    shore = 0.27 + 0.02 * np.sin(xx * 14) + 0.01 * fbm(S, 8, 2, 42)
    foam = (yy < shore + 0.012) & (yy > shore - 0.004)
    img[foam] = (0.95, 0.96, 0.95)
    sand = yy < shore - 0.004
    sn = fbm(S, 16, 2, 43)
    img[sand] = (np.array([0.88, 0.80, 0.62])[None, None, :] * (0.92 + 0.12 * sn)[..., None])[sand]
    head = (xx > 0.52) & (yy < 0.50 + 0.06 * np.clip((xx - 0.52) * 4, 0, 1)) & (yy > 0.30 + 0.0 * xx)
    hn = fbm(S, 10, 3, 44)
    img[head] = (np.array([0.20, 0.40, 0.16])[None, None, :] * (0.8 + 0.4 * hn)[..., None])[head]
    # lighthouse
    lx = 0.70
    for row in range(int(0.53 * S), int(0.86 * S)):
        t = (row / S - 0.53) / 0.33
        hw = 0.032 - 0.012 * t
        c0, c1 = int((lx - hw) * S), int((lx + hw) * S)
        col = np.array([0.96, 0.96, 0.94])
        img[row, c0:c1] = col * np.linspace(1.0, 0.78, c1 - c0)[:, None]
    img[int(0.84 * S):int(0.86 * S), int(0.665 * S):int(0.735 * S)] = (0.12, 0.12, 0.12)
    img[int(0.86 * S):int(0.90 * S), int(0.68 * S):int(0.72 * S)] = (0.85, 0.75, 0.35)
    img[int(0.90 * S):int(0.92 * S), int(0.675 * S):int(0.725 * S)] = (0.15, 0.15, 0.15)
    palm(img, 0.14, 0.22, 0.55, 0.08, 1)
    palm(img, 0.27, 0.20, 0.42, -0.05, 2)
    return img


def paint_tea():
    yy, xx = np.mgrid[0:S, 0:S] / S
    img = grad(yy, (0.90, 0.92, 0.90), (0.55, 0.72, 0.88), 0.5, 1.0)
    layers = [(0.70, 0.06, (0.55, 0.66, 0.62), 51), (0.60, 0.08, (0.36, 0.52, 0.36), 52),
              (0.48, 0.10, (0.24, 0.46, 0.20), 53)]
    for base, amp, col, sd in layers:
        h = base + amp * np.sin(xx * 5 + sd) + 0.04 * fbm(S, 3, 3, sd)
        img[yy < h] = col
    h = 0.36 + 0.12 * np.sin(xx * 3.2 + 0.6) + 0.03 * fbm(S, 4, 3, 54)
    m = yy < h
    rows = (np.sin((yy - h * 0.7) * 140 + xx * 6) > 0.35)
    fg = np.array([0.30, 0.56, 0.20])[None, None, :] * (0.85 + 0.25 * fbm(S, 20, 2, 55))[..., None]
    fg[rows] *= 0.72
    img[m] = fg[m]
    rng = np.random.default_rng(56)
    for i in range(9):
        tx = rng.uniform(0.05, 0.95); ty = 0.36 + 0.12 * math.sin(tx * 3.2 + 0.6) - rng.uniform(0.05, 0.25)
        for k in range(30):
            stamp(img, tx + 0.0, ty + 0.002 * k, 0.003, (0.25, 0.18, 0.12))
        for k in range(14):
            stamp(img, tx + rng.uniform(-0.03, 0.03), ty + 0.06 + rng.uniform(-0.01, 0.02), 0.014, (0.12, 0.30, 0.12))
    return img


def paint_paddy():
    yy, xx = np.mgrid[0:S, 0:S] / S
    img = grad(yy, (0.98, 0.88, 0.70), (0.55, 0.70, 0.88), 0.45, 1.0)
    for base, amp, col, sd in [(0.72, 0.10, (0.52, 0.58, 0.68), 61), (0.62, 0.08, (0.36, 0.46, 0.50), 62)]:
        h = base + amp * np.sin(xx * 4 + sd) * np.cos(xx * 1.7) + 0.03 * fbm(S, 4, 3, sd)
        img[yy < h] = col
    tl = 0.50 + 0.02 * np.sin(xx * 8)
    img[yy < tl] = (0.16, 0.32, 0.14)
    m = yy < 0.46
    bands = np.sin((yy + 0.03 * np.sin(xx * 6)) * 90)
    pc = np.array([0.55, 0.74, 0.25])[None, None, :] * (0.85 + 0.25 * fbm(S, 16, 2, 63))[..., None]
    pc[bands > 0.85] = (0.40, 0.48, 0.30)
    img[m] = pc[m]
    palm(img, 0.82, 0.40, 0.38, 0.05, 3)
    palm(img, 0.90, 0.38, 0.30, -0.04, 4)
    return img


def tex_photo_atlas():
    atlas = np.zeros((1024, 1024, 3))
    atlas[0:512, 0:512] = paint_sigiriya()
    atlas[0:512, 512:] = paint_lighthouse()
    atlas[512:, 0:512] = paint_tea()
    atlas[512:, 512:] = paint_paddy()
    return save_img("T_Photo_Landscapes_Atlas", atlas)


def tex_screen_ui():
    W = 512
    yy, xx = np.mgrid[0:W, 0:W] / W
    img = np.zeros((W, W, 3)); img[:] = (0.90, 0.93, 0.97)
    img[yy > 0.88] = (0.10, 0.24, 0.48)
    img[(xx < 0.22) & (yy <= 0.88)] = (0.80, 0.85, 0.92)
    for i in range(7):
        y0 = 0.80 - i * 0.07
        img[(xx > 0.03) & (xx < 0.18) & (yy > y0) & (yy < y0 + 0.03)] = (0.45, 0.55, 0.70) if i else (0.95, 0.65, 0.15)
    for (x0, y0, x1, y1) in [(0.26, 0.55, 0.60, 0.84), (0.63, 0.55, 0.97, 0.84), (0.26, 0.05, 0.97, 0.51)]:
        m = (xx > x0) & (xx < x1) & (yy > y0) & (yy < y1)
        img[m] = (1, 1, 1)
        img[m & (yy > y1 - 0.05)] = (0.86, 0.90, 0.96)
    for i in range(6):
        y0 = 0.44 - i * 0.065
        img[(xx > 0.29) & (xx < 0.94) & (yy > y0) & (yy < y0 + 0.004)] = (0.80, 0.82, 0.86)
        for j, (a, b) in enumerate([(0.30, 0.42), (0.48, 0.66), (0.74, 0.86)]):
            img[(xx > a) & (xx < b - 0.03 * ((i + j) % 3)) & (yy > y0 + 0.02) & (yy < y0 + 0.035)] = (0.55, 0.58, 0.64)
    for (x0, x1) in [(0.28, 0.58), (0.65, 0.95)]:
        for i in range(4):
            y0 = 0.74 - i * 0.045
            img[(xx > x0 + 0.02) & (xx < x1 - 0.06 * (i % 2) - 0.02) & (yy > y0) & (yy < y0 + 0.018)] = (0.60, 0.63, 0.70)
    img[(xx > 0.80) & (xx < 0.95) & (yy > 0.57) & (yy < 0.61)] = (0.16, 0.55, 0.30)
    img[(xx > 0.26) & (xx < 0.50) & (yy > 0.905) & (yy < 0.955)] = (0.95, 0.97, 1.0)
    return save_img("T_Screen_BankingUI", img)


IMG_FLOOR = tex_floor(); IMG_UI = tex_screen_ui(); IMG_WOOD = tex_wood(); IMG_STONE = tex_stone(); IMG_PHOTO = tex_photo_atlas()
PHOTO_RECT = {"Sigiriya": (0, 0), "Lighthouse": (1, 0), "TeaHills": (0, 1), "Paddy": (1, 1)}

# ============================================================================ MATERIALS
UVSCALE = {}


def make_mat(name, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, img=None, emit=None, estr=0.0,
             alpha=1.0, uvscale=1.0, two_sided=False, emit_tex=False):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs["Base Color"].default_value = (*lin(color), 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if img is not None:
        t = nt.nodes.new("ShaderNodeTexImage"); t.image = img; t.location = (-420, 260)
        nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
        if emit_tex:
            nt.links.new(t.outputs["Color"], b.inputs["Emission Color"])
    if emit is not None:
        b.inputs["Emission Color"].default_value = (*lin(emit), 1)
        b.inputs["Emission Strength"].default_value = estr
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        for attr, val in (("surface_render_method", 'BLENDED'), ("blend_method", 'BLEND')):
            try:
                setattr(m, attr, val); break
            except Exception:
                pass
    m.use_backface_culling = not two_sided
    m.diffuse_color = (*lin(color), alpha)
    m["unity_note"] = "two_sided" if two_sided else ("transparent" if alpha < 1 else ("emissive" if emit else "opaque"))
    UVSCALE[m] = uvscale
    return m


M = dict(
    floor=make_mat("M_Floor_Tile_Beige", img=IMG_FLOOR, rough=0.22, uvscale=1.2),
    paint=make_mat("M_Wall_Paint_Cream", (0.90, 0.84, 0.72), 0.85, uvscale=2.0),
    stone=make_mat("M_Wall_Stone_Panel", img=IMG_STONE, rough=0.45, uvscale=2.4),
    wood=make_mat("M_Wood_Teak", img=IMG_WOOD, rough=0.42, uvscale=1.0),
    ceil=make_mat("M_Ceiling_White", (0.95, 0.94, 0.92), 0.9, uvscale=2.0),
    dark=make_mat("M_Dark_Matte", (0.09, 0.09, 0.095), 0.7),
    chrome=make_mat("M_Metal_Chrome", (0.86, 0.86, 0.87), 0.2, 1.0),
    alu=make_mat("M_Metal_Aluminium_Dark", (0.14, 0.14, 0.15), 0.38, 0.7),
    silver=make_mat("M_Metal_Silver", (0.66, 0.67, 0.69), 0.35, 0.8),
    fabric=make_mat("M_Upholstery_DarkGrey", (0.11, 0.11, 0.12), 0.45),
    plastic=make_mat("M_Plastic_Black", (0.035, 0.035, 0.04), 0.45),
    glass=make_mat("M_Glass_Clear", (0.80, 0.90, 0.90), 0.04, alpha=0.16),
    frost=make_mat("M_Glass_Frosted", (0.93, 0.95, 0.95), 0.4, alpha=0.62),
    top=make_mat("M_Counter_Top_Stone", (0.90, 0.86, 0.78), 0.3),
    led=make_mat("M_Emissive_Warm", (1.0, 0.9, 0.8), 0.5, emit=(1.0, 0.82, 0.62), estr=12.0),
    white_e=make_mat("M_Emissive_White", (1, 1, 1), 0.5, emit=(1, 1, 1), estr=3.0),
    amber_e=make_mat("M_Emissive_Amber", (1, 0.75, 0.2), 0.5, emit=(1.0, 0.70, 0.12), estr=5.0),
    blue_e=make_mat("M_Emissive_Blue", (0.3, 0.55, 0.95), 0.4, emit=(0.30, 0.55, 0.95), estr=2.0),
    screen=make_mat("M_Screen_Dark", (0.02, 0.04, 0.08), 0.15, emit=(0.04, 0.09, 0.22), estr=1.5),
    screen_ui=make_mat("M_Screen_UI", (0.7, 0.8, 0.92), 0.15, img=IMG_UI, emit=(0.70, 0.80, 0.95), estr=0.9, emit_tex=True),
    leaf=make_mat("M_Plant_Leaf", (0.17, 0.38, 0.12), 0.55, two_sided=True),
    pot=make_mat("M_Planter_Concrete", (0.50, 0.49, 0.47), 0.8),
    paper=make_mat("M_Paper_White", (0.95, 0.95, 0.93), 0.9),
    photo=make_mat("M_Photo_Landscapes", img=IMG_PHOTO, rough=0.6),
    pave=make_mat("M_Ext_Pavement", (0.60, 0.59, 0.56), 0.9, uvscale=2.0),
    grass=make_mat("M_Ext_Grass", (0.22, 0.40, 0.13), 0.9, uvscale=2.0),
)

# ============================================================================ MESH BUILDER


def rotx(a): return Matrix.Rotation(R(a), 4, 'X')
def roty(a): return Matrix.Rotation(R(a), 4, 'Y')
def rotz(a): return Matrix.Rotation(R(a), 4, 'Z')
def T(x, y=0.0, z=0.0): return Matrix.Translation((x, y, z))


_txt_cache = {}


def text_mesh(body, size):
    key = (body, size)
    if key in _txt_cache:
        return _txt_cache[key]
    cu = bpy.data.curves.new("_txt", "FONT")
    cu.body = body; cu.size = size; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'
    cu.resolution_u = 3
    ob = bpy.data.objects.new("_txt", cu)
    scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu)
    _txt_cache[key] = me
    return me


class MB:
    """Accumulates parts (each with its own material) into one mesh."""

    def __init__(self):
        self.V = []; self.F = []; self.FM = []; self.mats = []

    def mi(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def _add(self, tmp, mat, Mx=None):
        if Mx is not None:
            bmesh.ops.transform(tmp, matrix=Mx, verts=tmp.verts[:])
        tmp.verts.index_update()
        off = len(self.V)
        self.V.extend([tuple(v.co) for v in tmp.verts])
        i = self.mi(mat)
        for f in tmp.faces:
            self.F.append([v.index + off for v in f.verts]); self.FM.append(i)
        tmp.free()

    def box(self, lo, hi, mat, bev=0.0, seg=1, Mx=None):
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        lo, hi = Vector(lo), Vector(hi)
        c = (lo + hi) / 2; d = hi - lo
        for v in tmp.verts:
            v.co = Vector((v.co.x * d.x, v.co.y * d.y, v.co.z * d.z)) + c
        if bev > 0:
            bmesh.ops.bevel(tmp, geom=tmp.verts[:] + tmp.edges[:], offset=min(bev, min(d) * 0.45),
                            segments=seg, affect='EDGES', profile=0.5, clamp_overlap=True)
        self._add(tmp, mat, Mx)

    def boxc(self, c, s, mat, bev=0.0, seg=1, Mx=None):
        self.box((c[0] - s[0] / 2, c[1] - s[1] / 2, c[2] - s[2] / 2),
                 (c[0] + s[0] / 2, c[1] + s[1] / 2, c[2] + s[2] / 2), mat, bev, seg, Mx)

    def cyl(self, r1, r2, depth, Mx, mat, segs=12, caps=True):
        tmp = bmesh.new()
        bmesh.ops.create_cone(tmp, cap_ends=caps, cap_tris=False, segments=segs,
                              radius1=r1, radius2=r2, depth=depth)
        self._add(tmp, mat, Mx)

    def tube(self, p1, p2, r, mat, segs=8):
        p1, p2 = Vector(p1), Vector(p2)
        d = p2 - p1
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        self.cyl(r, r, d.length, T(*((p1 + p2) / 2)) @ q.to_matrix().to_4x4(), mat, segs, caps=True)

    def raw(self, verts, faces, mat, Mx=None):
        tmp = bmesh.new()
        vs = [tmp.verts.new(v) for v in verts]
        for f in faces:
            tmp.faces.new([vs[i] for i in f])
        self._add(tmp, mat, Mx)

    def quad(self, a, b, c, d, mat):
        self.raw([a, b, c, d], [(0, 1, 2, 3)], mat)

    def text(self, body, size, Mx, mat):
        tmp = bmesh.new(); tmp.from_mesh(text_mesh(body, size))
        self._add(tmp, mat, Mx)

    def leaf(self, Mx, L, w, droop, mat):
        vs = [(0, 0, 0)]
        for t in (0.3, 0.65):
            wt = w * math.sin(math.pi * t) ** 0.7
            z = -droop * t * t * L
            vs += [(-wt, t * L, z - 0.05 * wt), (0, t * L, z + 0.15 * wt), (wt, t * L, z - 0.05 * wt)]
        vs.append((0, L, -droop * L))
        f = [(0, 2, 1), (0, 3, 2), (1, 2, 5, 4), (2, 3, 6, 5), (4, 5, 7), (5, 6, 7)]
        self.raw(vs, f, mat, Mx)

    def finish(self, name, smooth_angle=35, special=None):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.V, [], self.F)
        me.update()
        me.polygons.foreach_set("material_index", self.FM)
        for m in self.mats:
            me.materials.append(m)
        uv = me.uv_layers.new(name="UVMap")
        special = special or {}
        for poly in me.polygons:
            n = poly.normal
            ax = max(range(3), key=lambda i: abs(n[i]))
            mat = self.mats[poly.material_index]
            s = UVSCALE.get(mat, 1.0)
            coords = []
            for li in poly.loop_indices:
                co = me.vertices[me.loops[li].vertex_index].co
                if ax == 0:
                    u, v = co.y * (1 if n.x > 0 else -1), co.z
                elif ax == 1:
                    u, v = co.x * (-1 if n.y > 0 else 1), co.z
                else:
                    u, v = co.x, co.y * (1 if n.z > 0 else -1)
                coords.append((li, u, v))
            if mat in special:
                u0, v0, u1, v1 = special[mat]
                us = [c[1] for c in coords]; vs = [c[2] for c in coords]
                du = max(us) - min(us) or 1; dv = max(vs) - min(vs) or 1
                for li, u, v in coords:
                    uv.data[li].uv = (u0 + (u - min(us)) / du * (u1 - u0), v0 + (v - min(vs)) / dv * (v1 - v0))
            else:
                for li, u, v in coords:
                    uv.data[li].uv = (u / s, v / s)
        try:
            me.shade_smooth()
            me.set_sharp_from_angle(angle=R(smooth_angle))
        except Exception:
            pass
        return me


OBJS = []        # every exported object
COLBOX = []      # explicit collider boxes (name, lo, hi)
AABB_COL = []    # objects that get an automatic box collider
POT_COL = []     # plants: collider = pot only (object, radius, height)


def place(me, name, loc, rz=0.0, coll=None, scale=1.0, collide=False, static=True):
    o = bpy.data.objects.new(name, me)
    o.location = loc
    o.rotation_euler = (0, 0, R(rz))
    o.scale = (scale, scale, scale)
    (coll or C_ARCH).objects.link(o)
    o["unity_static"] = bool(static)
    OBJS.append(o)
    if collide:
        AABB_COL.append(o)
    return o


# ============================================================================ LAYOUT CONSTANTS
X0, X1, Y0, Y1 = -11.0, 11.0, 0.0, 15.0
HC = 3.0          # suspended ceiling
HS = 3.6          # structural slab / wall top
COFFER = (-6.5, 2.0, 3.5, 7.8)      # x0,y0,x1,y1 raised ceiling over the lobby
HCOF = 3.35
SLAT = (0.0, 9.6, 11.0, 15.0)       # wood slat ceiling over teller zone
HPLEN = 3.3
COUNTER_Y = 11.0
STATIONS = [1.5, 4.0, 6.5, 9.0]
ROOM_Y = 9.0
ROOM_X = -5.0
ROOM_DIV = -8.0
COLUMNS = [(-2.5, 8.4), (5.3, 8.4)]
DOOR_X = (1.0, 3.4)
STAFF_DOOR = (-3.0, -2.0)


def colbox(name, lo, hi):
    COLBOX.append((name, lo, hi))

# ============================================================================ ARCHITECTURE


def build_floor():
    mb = MB()
    mb.quad((X0, Y0, 0), (X1, Y0, 0), (X1, Y1, 0), (X0, Y1, 0), M['floor'])
    place(mb.finish("SM_Arch_Floor"), "SM_Arch_Floor", (0, 0, 0))
    colbox("COL_Floor", (X0, Y0, -0.1), (X1, Y1, 0))
    # entrance mat (inset look)
    mb = MB()
    mb.box((DOOR_X[0] - 0.2, 0.05, 0), (DOOR_X[1] + 0.2, 1.65, 0.006), M['dark'], 0.003)
    place(mb.finish("SM_Arch_EntranceMat"), "SM_Arch_EntranceMat", (0, 0, 0))


def build_walls():
    mb = MB(); t = 0.2
    def wall(lo, hi, name):
        mb.box(lo, hi, M['paint']); colbox("COL_" + name, lo, hi)
    wall((X0 - t, Y0 - t, 0), (X0, Y1 + t, HS), "Wall_Left")
    wall((X1, Y0 - t, 0), (X1 + t, Y1 + t, HS), "Wall_Right")
    wall((X0, Y1, 0), (STAFF_DOOR[0], Y1 + t, HS), "Wall_Back_A")
    wall((STAFF_DOOR[1], Y1, 0), (X1, Y1 + t, HS), "Wall_Back_B")
    mb.box((STAFF_DOOR[0], Y1, 2.2), (STAFF_DOOR[1], Y1 + t, HS), M['paint'])
    wall((X0, Y0 - t, 0), (-7.0, Y0, HS), "Wall_Front_L")
    wall((9.0, Y0 - t, 0), (X1, Y0, HS), "Wall_Front_R")
    mb.box((-7.0, Y0 - t, HC), (9.0, Y0, HS), M['paint'])
    # stone cladding behind the tellers
    mb.box((0.3, Y1 - 0.03, 0), (X1, Y1, HC), M['stone'])
    # room divider wall (plasterboard)
    wall((ROOM_DIV - 0.06, ROOM_Y, 0), (ROOM_DIV + 0.06, Y1, HC), "Wall_RoomDivider")
    place(mb.finish("SM_Arch_Walls"), "SM_Arch_Walls", (0, 0, 0))

    # skirting
    mb = MB(); h = 0.1; d = 0.015
    mb.box((X0, Y0, 0), (X0 + d, Y1, h), M['wood'])
    mb.box((X1 - d, Y0, 0), (X1, Y1, h), M['wood'])
    mb.box((X0, Y1 - d, 0), (STAFF_DOOR[0] - 0.08, Y1, h), M['wood'])
    mb.box((STAFF_DOOR[1] + 0.08, Y1 - d, 0), (0.3, Y1, h), M['wood'])
    mb.box((X0, Y0, 0), (-7.0, Y0 + d, h), M['wood'])
    mb.box((9.0, Y0, 0), (X1, Y0 + d, h), M['wood'])
    for sx in (-d, d):
        mb.box((ROOM_DIV - 0.06 + min(sx, 0), ROOM_Y, 0), (ROOM_DIV + 0.06 + max(sx, 0), Y1, h), M['wood'])
    place(mb.finish("SM_Arch_Skirting"), "SM_Arch_Skirting", (0, 0, 0))

    # wood-clad columns
    mb = MB()
    for (cx, cy) in COLUMNS:
        mb.box((cx - 0.35, cy - 0.35, 0), (cx + 0.35, cy + 0.35, HC), M['wood'], 0.012)
        mb.box((cx - 0.36, cy - 0.36, 0), (cx + 0.36, cy + 0.36, 0.08), M['dark'], 0.004)
        colbox("COL_Column_%d" % len(COLBOX), (cx - 0.36, cy - 0.36, 0), (cx + 0.36, cy + 0.36, HC))
    place(mb.finish("SM_Arch_Columns"), "SM_Arch_Columns", (0, 0, 0))

    # wood slat feature panels on the back wall, between the counters
    mb = MB()
    for fx in [2.75, 5.25, 7.75, 10.25]:
        for k in range(9):
            x = fx - 0.36 + k * 0.09
            mb.box((x - 0.02, Y1 - 0.09, 0.0), (x + 0.02, Y1 - 0.03, HC), M['wood'])
    mb.box((X0, 1.4, 0.1), (X0 + 0.03, 7.8, HC), M['wood'])
    for k in range(19):
        x = -4.85 + k * 0.09
        mb.box((x - 0.02, Y1 - 0.06, 0.0), (x + 0.02, Y1, HC), M['wood'])
    place(mb.finish("SM_Arch_WoodSlatFeature"), "SM_Arch_WoodSlatFeature", (0, 0, 0))

    # staff zone low partition (gate gap y 12.9..13.8)
    mb = MB()
    for (ya, yb) in ((COUNTER_Y + 0.85, 12.9), (13.8, Y1)):
        mb.box((0.2, ya, 0), (0.3, yb, 1.05), M['wood'], 0.005)
        mb.box((0.18, ya, 1.05), (0.32, yb, 1.09), M['top'], 0.004)
        colbox("COL_StaffPartition_%d" % len(COLBOX), (0.18, ya, 0), (0.32, yb, 1.09))
    # counter end filler (right end of the teller line)
    mb.box((10.31, COUNTER_Y, 0), (X1, COUNTER_Y + 0.85, 0.74), M['wood'])
    mb.box((10.31, COUNTER_Y - 0.08, 0.74), (X1, COUNTER_Y + 0.88, 0.78), M['top'], 0.006)
    colbox("COL_CounterFiller", (10.31, COUNTER_Y - 0.08, 0), (X1, COUNTER_Y + 0.88, 0.78))
    # staff door frame
    for x in STAFF_DOOR:
        mb.box((x - 0.04 if x == STAFF_DOOR[0] else x - 0.0, Y1 - 0.04, 0),
               (x + 0.0 if x == STAFF_DOOR[0] else x + 0.04, Y1 + 0.02, 2.24), M['wood'])
    mb.box((STAFF_DOOR[0] - 0.04, Y1 - 0.04, 2.2), (STAFF_DOOR[1] + 0.04, Y1 + 0.02, 2.26), M['wood'])
    place(mb.finish("SM_Arch_Joinery"), "SM_Arch_Joinery", (0, 0, 0))


def build_storefront():
    frame = MB(); glass = MB()
    mull = [-7.0, -5.4, -3.8, -2.2, -0.6, 1.0, 3.4, 5.3, 7.15, 9.0]
    y0, y1 = -0.16, -0.04; tz = 2.45
    for m in mull:
        frame.box((m - 0.04, y0, 0), (m + 0.04, y1, HC), M['alu'])
    frame.box((-7.0, y0, tz), (9.0, y1, tz + 0.08), M['alu'])
    frame.box((-7.0, y0, HC - 0.08), (9.0, y1, HC), M['alu'])
    for a, b in zip(mull[:-1], mull[1:]):
        door = (a == DOOR_X[0])
        if not door:
            frame.box((a, y0, 0), (b, y1, 0.1), M['alu'])
            glass.box((a + 0.04, -0.106, 0.1), (b - 0.04, -0.094, tz), M['glass'])
        glass.box((a + 0.04, -0.106, tz + 0.08), (b - 0.04, -0.094, HC - 0.08), M['glass'])
    place(frame.finish("SM_Arch_Storefront_Frame"), "SM_Arch_Storefront_Frame", (0, 0, 0))
    place(glass.finish("SM_Arch_Storefront_Glass"), "SM_Arch_Storefront_Glass", (0, 0, 0))
    colbox("COL_Storefront_L", (-7.0, -0.16, 0), (DOOR_X[0], -0.04, HC))
    colbox("COL_Storefront_R", (DOOR_X[1], -0.16, 0), (9.0, -0.04, HC))


def glass_run(frame, glass, axis, fixed, a, b, posts, doors):
    """Glass partition along X (axis='x', fixed=y) or along Y (axis='y', fixed=x), from a to b."""
    th = 0.03
    def B(p0, p1, z0, z1, mat, thick):
        if axis == 'x':
            (frame if mat == M['alu'] else glass).box((p0, fixed - thick, z0), (p1, fixed + thick, z1), mat)
        else:
            (frame if mat == M['alu'] else glass).box((fixed - thick, p0, z0), (fixed + thick, p1, z1), mat)
    # channels
    B(a, b, 0, 0.05, M['alu'], th); B(a, b, HC - 0.05, HC, M['alu'], th)
    cuts = sorted(set([a, b] + posts + [d for dd in doors for d in dd]))
    for p in posts:
        B(p - 0.025, p + 0.025, 0, HC, M['alu'], th)
    for d0, d1 in doors:
        B(d0 - 0.025, d0 + 0.025, 0, HC, M['alu'], th)
        B(d1 - 0.025, d1 + 0.025, 0, HC, M['alu'], th)
        B(d0, d1, 2.35, 2.4, M['alu'], th)
        B(d0 + 0.02, d1 - 0.02, 2.4, HC - 0.05, M['glass'], 0.006)
    for p0, p1 in zip(cuts[:-1], cuts[1:]):
        if any(abs(p0 - d0) < 1e-6 and abs(p1 - d1) < 1e-6 for d0, d1 in doors):
            continue
        B(p0 + 0.025, p1 - 0.025, 0.05, 1.0, M['glass'], 0.006)
        B(p0 + 0.025, p1 - 0.025, 1.0, 1.6, M['frost'], 0.007)
        B(p0 + 0.025, p1 - 0.025, 1.6, HC - 0.05, M['glass'], 0.006)


ROOM_A_DOOR = (-9.05, -8.12)
ROOM_B_DOOR = (-7.88, -6.95)


def build_glass_rooms():
    frame = MB(); glass = MB()
    glass_run(frame, glass, 'x', ROOM_Y, X0, ROOM_X, [-10.0, -6.0], [ROOM_A_DOOR, ROOM_B_DOOR])
    glass_run(frame, glass, 'y', ROOM_X, ROOM_Y, Y1, [10.5, 12.0, 13.5], [])
    place(frame.finish("SM_Arch_GlassRooms_Frame"), "SM_Arch_GlassRooms_Frame", (0, 0, 0))
    place(glass.finish("SM_Arch_GlassRooms_Glass"), "SM_Arch_GlassRooms_Glass", (0, 0, 0))
    colbox("COL_GlassRoom_Front_A", (X0, ROOM_Y - 0.03, 0), (ROOM_A_DOOR[0], ROOM_Y + 0.03, HC))
    colbox("COL_GlassRoom_Front_B", (ROOM_B_DOOR[1], ROOM_Y - 0.03, 0), (ROOM_X, ROOM_Y + 0.03, HC))
    colbox("COL_GlassRoom_Side", (ROOM_X - 0.03, ROOM_Y, 0), (ROOM_X + 0.03, Y1, HC))


DOWNLIGHTS = []


def inside(x, y, r, m=0.0):
    return r[0] - m <= x <= r[2] + m and r[1] - m <= y <= r[3] + m


def build_ceiling():
    mb = MB()
    holes = [COFFER, SLAT]
    xs = sorted(set([X0, X1] + [h[0] for h in holes] + [h[2] for h in holes]))
    ys = sorted(set([Y0, Y1] + [h[1] for h in holes] + [h[3] for h in holes]))
    for xa, xb in zip(xs[:-1], xs[1:]):
        for ya, yb in zip(ys[:-1], ys[1:]):
            cx, cy = (xa + xb) / 2, (ya + yb) / 2
            if any(inside(cx, cy, h) for h in holes):
                continue
            mb.quad((xa, ya, HC), (xa, yb, HC), (xb, yb, HC), (xb, ya, HC), M['ceil'])
    # coffer: upper ceiling + inward fascia + cove LED band
    x0, y0, x1, y1 = COFFER
    mb.quad((x0, y0, HCOF), (x0, y1, HCOF), (x1, y1, HCOF), (x1, y0, HCOF), M['ceil'])
    def fascia(a, b, zlo, zhi, mat):  # quad facing the coffer centre
        c = Vector(((x0 + x1) / 2, (y0 + y1) / 2, 0))
        a = Vector(a); b = Vector(b)
        p = [Vector((a.x, a.y, zlo)), Vector((b.x, b.y, zlo)), Vector((b.x, b.y, zhi)), Vector((a.x, a.y, zhi))]
        n = (p[1] - p[0]).cross(p[3] - p[0])
        mid = (a + b) / 2
        if n.dot(Vector((c.x - mid.x, c.y - mid.y, 0))) < 0:
            p = p[::-1]
        mb.quad(*[tuple(q) for q in p], mat)
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    for a, b in zip(corners, corners[1:] + corners[:1]):
        fascia(a, b, HC, HCOF - 0.06, M['ceil'])
        fascia(a, b, HCOF - 0.06, HCOF, M['led'])
    # slat zone fascia + plenum
    sx0, sy0, sx1, sy1 = SLAT
    mb.quad((sx0, sy0, HPLEN), (sx0, sy1, HPLEN), (sx1, sy1, HPLEN), (sx1, sy0, HPLEN), M['dark'])
    mb.quad((sx0, sy0, HC), (sx1, sy0, HC), (sx1, sy0, HPLEN), (sx0, sy0, HPLEN), M['ceil'])
    mb.quad((sx0, sy0, HC), (sx0, sy0, HPLEN), (sx0, sy1, HPLEN), (sx0, sy1, HC), M['ceil'])
    place(mb.finish("SM_Arch_Ceiling"), "SM_Arch_Ceiling", (0, 0, 0), coll=C_CEIL)

    # wood slats over the teller zone + linear lights
    mb = MB()
    x = sx0 + 0.06
    while x < sx1 - 0.04:
        mb.box((x - 0.025, sy0, 2.96), (x + 0.025, sy1, 3.08), M['wood'])
        x += 0.15
    for ly in (10.7, 13.2):
        mb.box((0.4, ly - 0.03, 2.92), (10.7, ly + 0.03, 2.96), M['alu'])
        mb.box((0.42, ly - 0.022, 2.915), (10.68, ly + 0.022, 2.92), M['led'])
    place(mb.finish("SM_Arch_Ceiling_Slats"), "SM_Arch_Ceiling_Slats", (0, 0, 0), coll=C_CEIL)

    # recessed downlights (merged: 1 object)
    mb = MB()
    gx = [x for x in np.arange(-10.0, 10.01, 2.0)]
    gy = [y for y in np.arange(1.0, 14.01, 2.0)]
    for x in gx:
        for y in gy:
            if inside(x, y, SLAT, 0.3):
                continue
            if abs(y - ROOM_Y) < 0.5 and x < ROOM_X + 0.5:
                continue
            if abs(x - ROOM_X) < 0.5 and y > ROOM_Y - 0.5:
                continue
            if abs(x - ROOM_DIV) < 0.5 and y > ROOM_Y:
                continue
            if any(abs(x - cx) < 0.7 and abs(y - cy) < 0.7 for cx, cy in COLUMNS):
                continue
            if inside(x, y, COFFER, 0.35) and not inside(x, y, COFFER, -0.35):
                continue
            h = HCOF if inside(x, y, COFFER) else HC
            mb.cyl(0.09, 0.09, 0.008, T(x, y, h - 0.004), M['ceil'], 16)
            mb.cyl(0.07, 0.07, 0.006, T(x, y, h - 0.009), M['led'], 16)
            DOWNLIGHTS.append((x, y, h))
    place(mb.finish("SM_Arch_Downlights"), "SM_Arch_Downlights", (0, 0, 0), coll=C_CEIL)


def build_exterior():
    mb = MB()
    mb.quad((-30, -25, -0.02), (30, -25, -0.02), (30, -0.2, -0.02), (-30, -0.2, -0.02), M['pave'])
    mb.box((-30, -9, -0.02), (30, -6, 0.12), M['grass'])
    mb.box((-30, -6.15, -0.02), (30, -6.0, 0.18), M['top'])
    place(mb.finish("SM_Ext_Ground"), "SM_Ext_Ground", (0, 0, 0), coll=C_EXT)

# ============================================================================ PROPS (mesh assets, reused)


def asset_seat_beam4():
    mb = MB(); n = 4; p = 0.62; L = n * p / 2 + 0.06
    mb.box((-L, 0.0, 0.30), (L, 0.08, 0.36), M['chrome'], 0.01)
    for sx in (-L + 0.12, L - 0.12):
        mb.box((sx - 0.03, 0.0, 0.03), (sx + 0.03, 0.08, 0.30), M['chrome'], 0.008)
        mb.box((sx - 0.035, -0.30, 0.0), (sx + 0.035, 0.42, 0.04), M['chrome'], 0.01)
    for i in range(n):
        x = (i - (n - 1) / 2) * p
        mb.box((x - 0.27, -0.28, 0.37), (x + 0.27, 0.24, 0.40), M['chrome'], 0.006)
        mb.box((x - 0.27, -0.29, 0.40), (x + 0.27, 0.22, 0.48), M['fabric'], 0.025, 2)
        mb.box((x - 0.03, 0.22, 0.36), (x + 0.03, 0.30, 0.62), M['chrome'], 0.008)
        mb.boxc((0, 0, 0), (0.54, 0.07, 0.50), M['fabric'], 0.025, 2, T(x, 0.31, 0.78) @ rotx(-12))
    for k in range(n + 1):
        x = (k - n / 2) * p
        mb.box((x - 0.02, 0.0, 0.40), (x + 0.02, 0.04, 0.64), M['chrome'], 0.006)
        mb.box((x - 0.028, -0.25, 0.62), (x + 0.028, 0.16, 0.66), M['chrome'], 0.012)
    return mb.finish("SM_Seat_Beam4")


def asset_chair_guest():
    mb = MB()
    for sx in (-0.26, 0.26):
        mb.tube((sx, -0.27, 0.012), (sx, 0.27, 0.012), 0.012, M['chrome'])
        mb.tube((sx, -0.27, 0.012), (sx, -0.22, 0.64), 0.012, M['chrome'])
        mb.tube((sx, -0.22, 0.64), (sx, 0.20, 0.64), 0.012, M['chrome'])
        mb.tube((sx, 0.20, 0.64), (sx, 0.27, 0.012), 0.012, M['chrome'])
        mb.box((sx - 0.022, -0.16, 0.645), (sx + 0.022, 0.16, 0.672), M['plastic'], 0.01)
        mb.tube((sx, -0.20, 0.42), (sx * 0.9, 0.20, 0.42), 0.01, M['chrome'])
    for sx in (-0.18, 0.18):
        mb.tube((sx, 0.22, 0.44), (sx, 0.30, 0.95), 0.011, M['chrome'])
    mb.box((-0.25, -0.24, 0.42), (0.25, 0.22, 0.49), M['fabric'], 0.022, 2)
    mb.boxc((0, 0, 0), (0.46, 0.035, 0.42), M['fabric'], 0.015, 2, T(0, 0.27, 0.75) @ rotx(-10))
    return mb.finish("SM_Chair_Guest")


def asset_chair_office():
    mb = MB()
    for k in range(5):
        a = k * 72
        Mx = rotz(a)
        mb.box((-0.02, 0.0, 0.05), (0.02, 0.31, 0.09), M['plastic'], 0.008, 1, Mx)
        mb.cyl(0.025, 0.025, 0.04, rotz(a) @ T(0, 0.30, 0.025), M['plastic'], 8)
    mb.cyl(0.03, 0.03, 0.04, T(0, 0, 0.09), M['plastic'], 12)
    mb.cyl(0.022, 0.022, 0.33, T(0, 0, 0.26), M['chrome'], 12)
    mb.box((-0.12, -0.12, 0.40), (0.12, 0.12, 0.44), M['plastic'], 0.01)
    mb.box((-0.25, -0.25, 0.44), (0.25, 0.23, 0.53), M['fabric'], 0.03, 2)
    mb.box((-0.03, 0.18, 0.44), (0.03, 0.27, 0.62), M['plastic'], 0.01)
    mb.boxc((0, 0, 0), (0.46, 0.05, 0.56), M['fabric'], 0.025, 2, T(0, 0.28, 0.88) @ rotx(-8))
    for sx in (-0.26, 0.26):
        mb.box((sx - 0.015, -0.02, 0.46), (sx + 0.015, 0.02, 0.68), M['plastic'], 0.006)
        mb.box((sx - 0.03, -0.12, 0.68), (sx + 0.03, 0.12, 0.71), M['plastic'], 0.012)
    return mb.finish("SM_Chair_Office")


def asset_teller_station():
    mb = MB(); hw = 1.25
    mb.box((-hw, 0.0, 0.10), (hw, 0.04, 0.74), M['wood'])
    mb.box((-hw, 0.04, 0.0), (hw, 0.10, 0.10), M['dark'])
    mb.box((-1.0, -0.012, 0.20), (1.0, 0.0, 0.64), M['top'], 0.003)
    mb.box((-hw, -0.08, 0.74), (hw, 0.88, 0.78), M['top'], 0.006)
    mb.box((-hw + 0.03, -0.065, 0.726), (hw - 0.03, -0.035, 0.74), M['led'])
    mb.box((1.22, -0.35, 0.0), (1.28, 0.88, 1.45), M['wood'], 0.006)
    mb.box((0.55, 0.30, 0.0), (1.0, 0.86, 0.72), M['wood'], 0.004)
    for z in (0.22, 0.46):
        mb.box((0.58, 0.861, z), (0.97, 0.866, z + 0.006), M['dark'])
        mb.box((0.72, 0.866, z + 0.08), (0.83, 0.88, z + 0.095), M['chrome'], 0.003)
    mb.box((-0.62, 0.05, 0.92), (0.62, 0.062, 1.48), M['glass'])
    for sx in (-0.56, 0.56):
        mb.cyl(0.012, 0.012, 0.14, T(sx, 0.056, 0.85), M['chrome'], 8)
    return mb.finish("SM_Teller_Station")


def asset_end_fin():
    mb = MB()
    mb.box((-0.03, -0.35, 0.0), (0.03, 0.88, 1.45), M['wood'], 0.006)
    return mb.finish("SM_Teller_EndFin")


def asset_workstation():
    """User sits at -Y. Monitor, keyboard, mouse, phone, pen cup, documents."""
    mb = MB()
    mb.box((-0.11, 0.14, 0.0), (0.11, 0.30, 0.012), M['plastic'], 0.004)
    mb.box((-0.025, 0.22, 0.012), (0.025, 0.25, 0.30), M['plastic'], 0.004)
    mb.box((-0.27, 0.17, 0.12), (0.27, 0.20, 0.45), M['plastic'], 0.006)
    mb.box((-0.255, 0.166, 0.135), (0.255, 0.17, 0.435), M['screen_ui'])
    mb.box((-0.22, -0.14, 0.0), (0.22, 0.01, 0.022), M['plastic'], 0.005)
    mb.box((-0.205, -0.125, 0.022), (0.205, -0.005, 0.026), M['alu'])
    mb.box((0.29, -0.11, 0.0), (0.35, -0.01, 0.028), M['plastic'], 0.01)
    mb.boxc((0, 0, 0), (0.19, 0.21, 0.05), M['plastic'], 0.012, 1, T(-0.47, 0.06, 0.03) @ rotx(-8))
    mb.boxc((0, 0, 0), (0.05, 0.2, 0.04), M['plastic'], 0.015, 1, T(-0.52, 0.06, 0.07))
    mb.cyl(0.035, 0.032, 0.10, T(0.47, 0.20, 0.05), M['alu'], 12)
    for i, (dx, dy) in enumerate(((0.01, 0.0), (-0.01, 0.01), (0.0, -0.012))):
        mb.tube((0.47 + dx, 0.20 + dy, 0.05), (0.47 + dx * 3, 0.20 + dy * 3, 0.15), 0.004,
                M['blue_e'] if i == 0 else M['plastic'], 6)
    mb.boxc((0, 0, 0), (0.21, 0.297, 0.012), M['paper'], 0.0, 1, T(0.50, -0.12, 0.006) @ rotz(-8))
    mb.boxc((0, 0, 0), (0.21, 0.297, 0.006), M['paper'], 0.0, 1, T(-0.30, -0.18, 0.003) @ rotz(12))
    return mb.finish("SM_Workstation_Set", special={M['screen_ui']: (0, 0, 1, 1)})


def asset_desk():
    """Officer desk. Guests at -Y (front), staff at +Y."""
    mb = MB()
    mb.box((-0.8, -0.4, 0.72), (0.8, 0.4, 0.76), M['wood'], 0.006)
    for sx in (-0.78, 0.78):
        mb.box((sx - 0.02, -0.38, 0), (sx + 0.02, 0.38, 0.72), M['wood'], 0.004)
    mb.box((-0.76, -0.36, 0.22), (0.76, -0.33, 0.72), M['wood'])
    mb.box((0.30, -0.05, 0.0), (0.74, 0.38, 0.70), M['wood'], 0.004)
    for z in (0.22, 0.46):
        mb.box((0.33, 0.381, z), (0.71, 0.386, z + 0.006), M['dark'])
        mb.box((0.46, 0.386, z + 0.08), (0.58, 0.398, z + 0.095), M['chrome'], 0.003)
    return mb.finish("SM_Desk_Officer")


def asset_cabinet_low():
    mb = MB()
    mb.box((-0.75, -0.22, 0.06), (0.75, 0.22, 0.74), M['wood'], 0.004)
    mb.box((-0.74, -0.2, 0.0), (0.74, 0.2, 0.06), M['dark'])
    mb.box((-0.76, -0.24, 0.74), (0.76, 0.23, 0.77), M['top'], 0.004)
    for k in range(4):
        x = -0.75 + 0.375 * k
        if k:
            mb.box((x - 0.002, -0.224, 0.07), (x + 0.002, -0.22, 0.73), M['dark'])
        mb.box((x + 0.17, -0.235, 0.55), (x + 0.20, -0.222, 0.65), M['chrome'], 0.003)
    return mb.finish("SM_Cabinet_Low")


def asset_table_coffee():
    mb = MB()
    mb.box((-0.6, -0.32, 0.38), (0.6, 0.32, 0.44), M['wood'], 0.008)
    for sx in (-0.52, 0.52):
        mb.box((sx - 0.03, -0.28, 0.0), (sx + 0.03, 0.28, 0.38), M['wood'], 0.006)
    mb.box((-0.49, -0.26, 0.10), (0.49, 0.26, 0.12), M['wood'])
    return mb.finish("SM_Table_Coffee")


def asset_table_meeting():
    mb = MB()
    mb.cyl(0.62, 0.62, 0.04, T(0, 0, 0.74), M['wood'], 32)
    mb.cyl(0.045, 0.045, 0.70, T(0, 0, 0.37), M['chrome'], 12)
    mb.cyl(0.30, 0.32, 0.03, T(0, 0, 0.015), M['chrome'], 24)
    return mb.finish("SM_Table_Meeting")


def asset_magazines():
    mb = MB(); qx, qy = PHOTO_RECT["Sigiriya"]
    mb.boxc((0, 0, 0), (0.21, 0.28, 0.006), M['photo'], 0, 1, T(-0.12, 0.0, 0.003) @ rotz(8))
    mb.boxc((0, 0, 0), (0.21, 0.28, 0.006), M['paper'], 0, 1, T(0.10, 0.03, 0.003) @ rotz(-14))
    mb.boxc((0, 0, 0), (0.21, 0.28, 0.006), M['photo'], 0, 1, T(0.12, 0.01, 0.009) @ rotz(-6))
    rect = (qx * 0.5 + 0.1, qy * 0.5 + 0.05, qx * 0.5 + 0.4, qy * 0.5 + 0.45)
    return mb.finish("SM_Magazines", special={M['photo']: rect})


def asset_kiosk():
    mb = MB()
    mb.box((-0.30, -0.25, 0.0), (0.30, 0.25, 0.03), M['alu'], 0.006)
    mb.box((-0.21, -0.13, 0.03), (0.21, 0.16, 1.02), M['silver'], 0.02, 2)
    mb.box((-0.08, -0.136, 0.90), (0.08, -0.13, 0.93), M['plastic'])
    mb.box((-0.06, -0.137, 0.78), (0.06, -0.13, 0.86), M['plastic'], 0.003)
    H = T(0, 0.02, 1.47) @ rotx(-10)
    mb.boxc((0, 0, 0), (0.60, 0.12, 0.92), M['silver'], 0.025, 2, H)
    mb.boxc((0, -0.062, 0), (0.52, 0.006, 0.80), M['plastic'], 0, 1, H)
    mb.boxc((0, -0.066, 0), (0.48, 0.004, 0.74), M['screen'], 0, 1, H)
    tz = 0.29
    mb.text("Welcome", 0.045, H @ T(0, -0.069, tz) @ rotx(90), M['white_e'])
    labels = ["Get Token", "Account Services", "Cash Transactions", "Loans", "Other Services"]
    for i, lab in enumerate(labels):
        z = 0.17 - i * 0.105
        mb.boxc((0, -0.069, z), (0.38, 0.004, 0.075), M['blue_e'], 0, 1, H)
        mb.text(lab, 0.032, H @ T(0, -0.0715, z) @ rotx(90), M['white_e'])
    mb.box((-0.21, -0.17, 1.0), (0.21, 0.16, 1.03), M['alu'], 0.006)
    return mb.finish("SM_Token_Kiosk")


def asset_queue_display():
    mb = MB()
    mb.box((-0.56, -0.05, -0.34), (0.56, 0.0, 0.34), M['plastic'], 0.01)
    mb.box((-0.52, -0.052, -0.30), (0.52, -0.05, 0.30), M['screen'])
    mb.text("Now Serving", 0.085, T(0, -0.054, 0.18) @ rotx(90), M['white_e'])
    mb.text("A027", 0.26, T(0, -0.054, -0.02) @ rotx(90), M['amber_e'])
    mb.text("Counter 3", 0.085, T(0, -0.054, -0.22) @ rotx(90), M['white_e'])
    return mb.finish("SM_Queue_Display")


def asset_counter_sign(n, z_center, z_ceiling):
    mb = MB()
    mb.box((-0.17, -0.025, -0.20), (0.17, 0.025, 0.20), M['dark'], 0.008)
    mb.text(str(n), 0.28, T(0, -0.027, 0) @ rotx(90), M['white_e'])
    mb.text(str(n), 0.28, T(0, 0.027, 0) @ rotz(180) @ rotx(90), M['white_e'])
    for sx in (-0.12, 0.12):
        mb.cyl(0.006, 0.006, z_ceiling - z_center - 0.2, T(sx, 0, 0.2 + (z_ceiling - z_center - 0.2) / 2), M['chrome'], 6)
    return mb.finish("SM_Counter_Sign_%d" % n)


def asset_ac():
    mb = MB()
    mb.box((-0.42, -0.42, -0.035), (0.42, 0.42, 0.0), M['ceil'], 0.01)
    for a in range(4):
        mb.boxc((0, 0, 0), (0.52, 0.07, 0.004), M['dark'], 0, 1, rotz(a * 90) @ T(0, 0.31, -0.036))
    mb.box((-0.24, -0.24, -0.038), (0.24, 0.24, -0.036), M['alu'])
    for k in range(9):
        y = -0.21 + k * 0.0525
        mb.box((-0.23, y - 0.008, -0.042), (0.23, y + 0.008, -0.038), M['ceil'])
    return mb.finish("SM_AC_Cassette")


def asset_sconce():
    mb = MB()
    mb.box((-0.06, -0.06, -0.15), (0.06, 0.0, 0.15), M['alu'], 0.006)
    mb.box((-0.045, -0.062, 0.10), (0.045, -0.058, 0.145), M['led'])
    mb.box((-0.045, -0.062, -0.145), (0.045, -0.058, -0.10), M['led'])
    return mb.finish("SM_Wall_Sconce")


def asset_frame(key):
    mb = MB(); qx, qy = PHOTO_RECT[key]
    mb.box((-0.5, -0.02, -0.37), (0.5, 0.0, 0.37), M['paper'])
    mb.box((-0.42, -0.022, -0.29), (0.42, -0.02, 0.29), M['photo'])
    for (lo, hi) in [((-0.5, -0.035, -0.37), (-0.46, 0, 0.37)), ((0.46, -0.035, -0.37), (0.5, 0, 0.37)),
                     ((-0.5, -0.035, -0.37), (0.5, 0, -0.33)), ((-0.5, -0.035, 0.33), (0.5, 0, 0.37))]:
        mb.box(lo, hi, M['dark'], 0.004)
    e = 0.004
    rect = (qx * 0.5 + e, qy * 0.5 + e, qx * 0.5 + 0.5 - e, qy * 0.5 + 0.5 - e)
    return mb.finish("SM_Frame_" + key, special={M['photo']: rect})


def asset_door_glass_entrance():
    """Hinge at local x=0, leaf extends to +X (1.2 m)."""
    mb = MB(); w, h = 1.2, 2.45
    mb.box((0.0, -0.03, 0.0), (0.06, 0.03, h), M['alu'])
    mb.box((w - 0.06, -0.03, 0.0), (w, 0.03, h), M['alu'])
    mb.box((0.0, -0.03, 0.0), (w, 0.03, 0.12), M['alu'])
    mb.box((0.0, -0.03, h - 0.06), (w, 0.03, h), M['alu'])
    mb.box((0.06, -0.006, 0.12), (w - 0.06, 0.006, h - 0.06), M['glass'])
    for sy in (-1, 1):
        mb.tube((w - 0.16, sy * 0.03, 0.7), (w - 0.16, sy * 0.03, 1.5), 0.015, M['chrome'])
        mb.tube((w - 0.16, sy * 0.03, 0.7), (w - 0.16, sy * 0.09, 0.7), 0.01, M['chrome'])
        mb.tube((w - 0.16, sy * 0.03, 1.5), (w - 0.16, sy * 0.09, 1.5), 0.01, M['chrome'])
        mb.tube((w - 0.16, sy * 0.09, 0.7), (w - 0.16, sy * 0.09, 1.5), 0.015, M['chrome'])
    return mb.finish("SM_Door_Glass_Entrance")


def asset_door_glass_room(w):
    mb = MB(); h = 2.33
    mb.box((0.0, -0.006, 0.01), (w, 0.006, h), M['glass'])
    mb.box((0.0, -0.006, 0.82), (w, 0.007, 1.42), M['frost'])
    for z in (0.08, h - 0.08):
        mb.box((0.0, -0.016, z - 0.06), (0.14, 0.016, z + 0.06), M['chrome'], 0.004)
    for sy in (-1, 1):
        mb.tube((w - 0.12, sy * 0.01, 0.95), (w - 0.12, sy * 0.05, 0.95), 0.008, M['chrome'])
        mb.tube((w - 0.12, sy * 0.01, 1.25), (w - 0.12, sy * 0.05, 1.25), 0.008, M['chrome'])
        mb.tube((w - 0.12, sy * 0.05, 0.95), (w - 0.12, sy * 0.05, 1.25), 0.012, M['chrome'])
    return mb.finish("SM_Door_Glass_Room")


def asset_door_wood():
    mb = MB(); w = 0.96
    mb.box((0.0, -0.02, 0.0), (w, 0.02, 2.18), M['wood'], 0.004)
    for sy in (-1, 1):
        mb.box((w - 0.12, sy * 0.025 - 0.005, 1.0), (w - 0.07, sy * 0.025 + 0.005, 1.1), M['chrome'])
        mb.tube((w - 0.095, sy * 0.03, 1.05), (w - 0.22, sy * 0.06, 1.05), 0.009, M['chrome'])
    return mb.finish("SM_Door_Wood_Staff")


def asset_gate():
    mb = MB(); w = 0.88
    mb.box((0.0, -0.02, 0.06), (w, 0.02, 1.0), M['wood'], 0.004)
    mb.box((0.0, -0.025, 1.0), (w, 0.025, 1.03), M['top'], 0.004)
    return mb.finish("SM_Gate_StaffCounter")


def asset_plant(kind, seed):
    rng = random.Random(seed)
    mb = MB()
    if kind == "Large":
        pr, ph, H, nst, L, W, lps = 0.28, 0.55, 1.55, 8, 0.42, 0.11, 5
    elif kind == "Medium":
        pr, ph, H, nst, L, W, lps = 0.21, 0.42, 0.95, 6, 0.32, 0.09, 4
    elif kind == "Small":
        pr, ph, H, nst, L, W, lps = 0.07, 0.10, 0.22, 5, 0.12, 0.035, 2
    else:  # Palm
        pr, ph, H, nst, L, W, lps = 0.26, 0.50, 1.85, 7, 0.0, 0.0, 0
    potmat = M['paper'] if kind == "Small" else M['pot']
    mb.cyl(pr * 0.8, pr, ph, T(0, 0, ph / 2), potmat, 20)
    mb.cyl(pr * 0.92, pr * 0.92, 0.01, T(0, 0, ph - 0.03), M['dark'], 20)
    for s in range(nst):
        a = rng.uniform(0, 2 * math.pi); rr = rng.uniform(0, pr * 0.4)
        base = Vector((rr * math.cos(a), rr * math.sin(a), ph - 0.03))
        tilt = rng.uniform(0.05, 0.35 if kind != "Palm" else 0.45)
        h = H * rng.uniform(0.6, 1.0) - ph
        top = base + Vector((math.cos(a) * tilt * h, math.sin(a) * tilt * h, h))
        mb.tube(base, top, 0.006 if kind == "Small" else 0.011, M['leaf'], 5)
        if kind == "Palm":
            yaw = math.degrees(a) - 90 + rng.uniform(-20, 20)
            fl = rng.uniform(0.75, 1.0)
            frond = T(*top) @ rotz(yaw) @ rotx(rng.uniform(25, 55))
            mb.tube(top, (frond @ Vector((0, fl, -0.25 * fl))), 0.006, M['leaf'], 4)
            for k in range(11):
                t = 0.12 + k * 0.08
                p = Vector((0, t * fl, -0.25 * fl * t * t))
                for side in (-1, 1):
                    mb.leaf(frond @ T(*p) @ rotz(side * 62) @ rotx(-5), 0.26 * (1.1 - t * 0.5), 0.022, 0.35, M['leaf'])
        else:
            for k in range(lps):
                t = 0.55 + 0.45 * (k + 1) / lps
                p = base + (top - base) * t
                yaw = rng.uniform(0, 360)
                el = rng.uniform(5, 55)
                mb.leaf(T(*p) @ rotz(yaw) @ rotx(el), L * rng.uniform(0.75, 1.1), W, rng.uniform(0.2, 0.5), M['leaf'])
    return mb.finish("SM_Plant_" + kind, smooth_angle=60), pr, ph

# ============================================================================ PLACEMENT


def build_props():
    a = {}
    a['seat'] = asset_seat_beam4(); a['guest'] = asset_chair_guest(); a['office'] = asset_chair_office()
    a['station'] = asset_teller_station(); a['fin'] = asset_end_fin(); a['ws'] = asset_workstation()
    a['desk'] = asset_desk(); a['cab'] = asset_cabinet_low(); a['coffee'] = asset_table_coffee()
    a['meet'] = asset_table_meeting(); a['mags'] = asset_magazines(); a['kiosk'] = asset_kiosk()
    a['qd'] = asset_queue_display(); a['ac'] = asset_ac(); a['sconce'] = asset_sconce()
    a['door_e'] = asset_door_glass_entrance(); a['door_wood'] = asset_door_wood(); a['gate'] = asset_gate()
    a['door_ra'] = asset_door_glass_room(ROOM_A_DOOR[1] - ROOM_A_DOOR[0] - 0.02)
    for k in PHOTO_RECT:
        a['frame_' + k] = asset_frame(k)
    plants = {k: asset_plant(k, i + 3) for i, k in enumerate(["Large", "Medium", "Small", "Palm"])}
    cnt = {}

    def P(key, loc, rz=0, coll=C_FURN, collide=True, scale=1.0, name=None, static=True):
        me = a[key]
        base = name or me.name
        cnt[base] = cnt.get(base, 0) + 1
        return place(me, "%s_%02d" % (base, cnt[base]), loc, rz, coll, scale, collide, static)

    def PL(kind, loc, z=0.0):
        me, pr, ph = plants[kind]
        cnt[me.name] = cnt.get(me.name, 0) + 1
        o = place(me, "%s_%02d" % (me.name, cnt[me.name]), (loc[0], loc[1], z), random.Random(len(OBJS)).uniform(0, 360), C_DECOR)
        if kind != "Small":
            POT_COL.append((o, pr, ph))
        return o

    # --- teller counters
    for i, cx in enumerate(STATIONS):
        P('station', (cx, COUNTER_Y, 0), 0, C_COUNTER, False)
        colbox("COL_TellerStation_%d" % (i + 1), (cx - 1.25, COUNTER_Y - 0.08, 0), (cx + 1.25, COUNTER_Y + 0.88, 0.78))
        P('ws', (cx - 0.1, COUNTER_Y + 0.47, 0.78), 180, C_EQUIP, False, static=False)
        P('office', (cx, COUNTER_Y + 1.3, 0), 0, C_FURN, True, static=False)
        for dx in (-0.42, 0.42):
            P('guest', (cx + dx, COUNTER_Y - 0.72, 0), 180, C_FURN, True, static=False)
        a['sign_%d' % (i + 1)] = asset_counter_sign(i + 1, 2.35, 2.96)
        P('sign_%d' % (i + 1), (cx, COUNTER_Y + 0.35, 2.35), 0, C_DECOR, False)
        P('cab', (cx, Y1 - 0.25, 0), 0, C_FURN, True)
        PL("Small", (cx + 0.9, COUNTER_Y + 0.62), 0.78)
    P('fin', (0.25, COUNTER_Y, 0), 0, C_COUNTER, False)

    # --- waiting lobby: 4 x 4 = 16 seats facing the counters / queue display
    for (x, y) in [(-4.2, 6.4), (-0.95, 6.4), (-4.2, 4.2), (-0.95, 4.2)]:
        P('seat', (x, y, 0), 180)
    P('coffee', (-7.0, 5.3, 0), 90)
    P('mags', (-7.0, 5.3, 0.44), 90, C_DECOR, False, static=False)
    P('kiosk', (4.6, 2.4, 0), -90, C_EQUIP, True, static=False)
    P('qd', (-2.5, COLUMNS[0][1] - 0.35, 2.2), 0, C_EQUIP, False)

    # --- enquiry desk (right of lobby)
    P('desk', (8.3, 4.6, 0), -90)
    P('ws', (8.35, 4.6, 0.76), 90, C_EQUIP, False, static=False)
    P('office', (9.15, 4.6, 0), -90, static=False)
    P('guest', (7.3, 4.15, 0), 90, static=False); P('guest', (7.3, 5.05, 0), 90, static=False)
    PL("Small", (8.3, 5.25), 0.76)

    # --- consultation room A
    P('desk', (-9.5, 12.6, 0), 0)
    P('ws', (-9.45, 12.65, 0.76), 180, C_EQUIP, False, static=False)
    P('office', (-9.5, 13.45, 0), 0, static=False)
    P('guest', (-9.9, 11.7, 0), 180, static=False); P('guest', (-9.1, 11.7, 0), 180, static=False)
    P('cab', (-9.5, Y1 - 0.25, 0), 0)
    PL("Medium", (-10.55, 14.5)); PL("Small", (-8.95, 12.95), 0.76)

    # --- meeting room B
    P('meet', (-6.5, 12.3, 0), 0)
    for dx, dy, rz in [(-0.85, 0, 90), (0.85, 0, -90), (0, -0.85, 180), (0, 0.85, 0)]:
        P('guest', (-6.5 + dx, 12.3 + dy, 0), rz, static=False)
    PL("Medium", (-5.45, 14.5))

    # --- doors (interactive, pivot at hinge)
    P('door_e', (DOOR_X[0], -0.1, 0), 0, C_DOORS, False, name="SM_Door_Glass_Entrance_L", static=False)
    P('door_e', (DOOR_X[1], -0.1, 0), 180, C_DOORS, False, name="SM_Door_Glass_Entrance_R", static=False)
    P('door_ra', (ROOM_A_DOOR[0] + 0.01, ROOM_Y, 0.05), 0, C_DOORS, False, name="SM_Door_Glass_ConsultRoom", static=False)
    P('door_ra', (ROOM_B_DOOR[0] + 0.01, ROOM_Y, 0.05), 0, C_DOORS, False, name="SM_Door_Glass_MeetingRoom", static=False)
    P('door_wood', (STAFF_DOOR[0] + 0.02, Y1 - 0.01, 0), 0, C_DOORS, False, static=False)
    P('gate', (0.25, 12.91, 0), 90, C_DOORS, False, static=False)

    # --- ceiling fixtures
    for (x, y, z) in [(-8.5, 3.5, HC), (-8.5, 7.0, HC), (-3.0, 4.9, HCOF), (6.5, 3.2, HC), (6.5, 7.0, HC),
                      (-9.5, 12.0, HC), (-6.5, 12.0, HC), (-2.5, 12.0, HC)]:
        P('ac', (x, y, z), 0, C_CEIL, False)
    for (x, y, z, rz) in [(-2.5 + 0.35, COLUMNS[0][1], 2.3, 90), (-2.5 - 0.35, COLUMNS[0][1], 2.3, -90),
                          (5.3, COLUMNS[1][1] - 0.35, 2.45, 0), (5.3, COLUMNS[1][1] + 0.35, 2.3, 180),
                          (10.98, 4.6, 2.3, -90), (-10.965, 4.6, 2.3, 90)]:
        P('sconce', (x, y, z), rz, C_DECOR, False)

    # --- framed local landscapes
    P('frame_Lighthouse', (-10.965, 2.9, 1.65), 90, C_DECOR, False, 1.35)
    P('frame_Sigiriya', (-10.965, 6.3, 1.65), 90, C_DECOR, False, 1.35)
    P('frame_Sigiriya', (5.3, COLUMNS[1][1] - 0.355, 1.55), 0, C_DECOR, False, 0.62)
    P('frame_TeaHills', (10.98, 7.0, 1.65), -90, C_DECOR, False, 1.2)
    P('frame_Paddy', (10.98, 2.3, 1.65), -90, C_DECOR, False, 1.2)
    P('frame_TeaHills', (-10.98, 12.0, 1.6), 90, C_DECOR, False, 1.0)
    P('frame_Paddy', (-6.5, Y1 - 0.02, 1.6), 0, C_DECOR, False, 1.0)

    # --- plants
    for p in [(-10.4, 0.7), (0.45, 0.65), (10.4, 9.6), (-0.3, 10.6), (-5.6, 8.35)]:
        PL("Large", p)
    for p in [(-10.4, 8.3), (10.35, 0.75), (4.0, 0.6)]:
        PL("Palm", p)
    for p in [(-7.0, 6.55), (-7.0, 4.05), (10.4, 3.6)]:
        PL("Medium", p)
    # outside planters
    for p in [(-4.0, -1.6), (6.0, -1.6), (-9.0, -1.6)]:
        PL("Palm", p)

    # --- gameplay markers (empties)
    def mark(name, loc, rz=0):
        e = bpy.data.objects.new(name, None)
        e.empty_display_type = 'SINGLE_ARROW'; e.empty_display_size = 0.5
        e.location = loc; e.rotation_euler = (R(-90), 0, R(rz))   # arrow (+Z) -> horizontal facing
        C_MARK.objects.link(e); OBJS.append(e)
        e["facing"] = "arrow direction"
    mark("MK_Trainee_Spawn_Teller3", (6.5, COUNTER_Y + 1.3, 0), 0)
    mark("MK_Trainee_Spawn_Lobby", (2.2, 2.0, 0), 180)
    mark("MK_Customer_Spawn_Entrance", (2.2, -2.5, 0), 180)
    for i, cx in enumerate(STATIONS):
        mark("MK_Customer_Stand_Counter%d" % (i + 1), (cx, COUNTER_Y - 0.55, 0), 180)
        mark("MK_Teller_Seat_Counter%d" % (i + 1), (cx, COUNTER_Y + 1.3, 0), 0)
    mark("MK_Customer_Wait_Lobby", (-0.95, 5.3, 0), 180)
    mark("MK_Consultation_Customer", (-9.5, 11.7, 0), 180)


# ============================================================================ COLLIDERS


def build_colliders():
    def mkbox(name, lo, hi):
        mb = MB(); mb.box(lo, hi, M['dark'])
        o = bpy.data.objects.new(name, mb.finish(name))
        C_COL.objects.link(o); o.display_type = 'WIRE'; o.hide_render = True
        o["unity_collider"] = "box"
        return o
    for name, lo, hi in COLBOX:
        mkbox(name, lo, hi)
    dg = bpy.context.evaluated_depsgraph_get()
    for o in AABB_COL:
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), 0.0))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        mkbox("COL_" + o.name, lo, hi)
    for o, pr, ph in POT_COL:
        x, y, z = o.location
        mkbox("COL_" + o.name, (x - pr, y - pr, z), (x + pr, y + pr, z + ph))


# ============================================================================ LIGHTMAP UVS


def lightmap_uvs():
    done = set(); count = 0
    for o in OBJS:
        if o.type != 'MESH' or o.data in done:
            continue
        done.add(o.data)
        me = o.data
        if "UVLightmap" not in me.uv_layers:
            me.uv_layers.new(name="UVLightmap")
        me.uv_layers.active = me.uv_layers["UVLightmap"]
        for ob in bpy.context.view_layer.objects:
            ob.select_set(False)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        try:
            bpy.ops.object.mode_set(mode='EDIT')
            bpy.ops.mesh.select_all(action='SELECT')
            bpy.ops.uv.smart_project(angle_limit=R(66), island_margin=0.02, area_weight=0.0,
                                     correct_aspect=True, scale_to_bounds=False)
            bpy.ops.object.mode_set(mode='OBJECT')
            count += 1
        except Exception as ex:
            print("lightmap UV failed for", o.name, ex)
            try:
                bpy.ops.object.mode_set(mode='OBJECT')
            except Exception:
                pass
        me.uv_layers.active = me.uv_layers["UVMap"]
        me.uv_layers["UVMap"].active_render = True
        o.select_set(False)
    print("Lightmap UVs generated for %d unique meshes" % count)


# ============================================================================ PREVIEW LIGHTING / CAMERAS


def area(name, loc, power, size, shape='DISK', rot=(0, 0, 0), color=(1.0, 0.86, 0.70), size_y=None):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.shape = shape; ld.size = size; ld.energy = power; ld.color = color
    if size_y is not None:
        ld.size_y = size_y
    o = bpy.data.objects.new(name, ld); o.location = loc; o.rotation_euler = rot
    C_LIGHT.objects.link(o)
    return o


def build_lighting():
    w = bpy.data.worlds.new("W_Daylight"); scene.world = w
    try:
        w.use_nodes = True
    except Exception:
        pass
    bg = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (*lin((0.78, 0.86, 0.98)), 1); bg.inputs[1].default_value = 1.0
    sd = bpy.data.lights.new("Sun_Daylight", 'SUN'); sd.energy = 3.0; sd.angle = R(1.0); sd.color = (1.0, 0.95, 0.86)
    so = bpy.data.objects.new("Sun_Daylight", sd)
    so.rotation_euler = Vector((0.35, 0.8, -0.5)).to_track_quat('-Z', 'Y').to_euler()
    C_LIGHT.objects.link(so)
    for i, (x, y, z) in enumerate(DOWNLIGHTS):
        area("DL_%02d" % i, (x, y, z - 0.02), 26, 0.14)
    for i, ly in enumerate((10.7, 13.2)):
        area("LinearSlat_%d" % i, (5.55, ly, 2.9), 320, 10.2, 'RECTANGLE', size_y=0.05)
    x0, y0, x1, y1 = COFFER
    for i, (cx, cy, sx, sy) in enumerate([((x0 + x1) / 2, y0 + 0.12, x1 - x0, 0.08), ((x0 + x1) / 2, y1 - 0.12, x1 - x0, 0.08),
                                          (x0 + 0.12, (y0 + y1) / 2, 0.08, y1 - y0), (x1 - 0.12, (y0 + y1) / 2, 0.08, y1 - y0)]):
        area("Cove_%d" % i, (cx, cy, HC + 0.02), 22 * max(sx, sy), sx, 'RECTANGLE', rot=(math.pi, 0, 0), size_y=sy)
    for i, x in enumerate(np.arange(0.9, 10.8, 1.25)):
        sp = bpy.data.lights.new("WallWash_%02d" % i, 'SPOT'); sp.energy = 70; sp.spot_size = R(80)
        sp.spot_blend = 0.6; sp.color = (1.0, 0.84, 0.66); sp.shadow_soft_size = 0.05
        o = bpy.data.objects.new(sp.name, sp); o.location = (x, Y1 - 0.35, 2.92)
        o.rotation_euler = Vector((0, 0.45, -1)).to_track_quat('-Z', 'Y').to_euler()
        C_LIGHT.objects.link(o)
    # warm counter fill
    for i, cx in enumerate(STATIONS):
        area("CounterFill_%d" % i, (cx, COUNTER_Y - 0.06, 0.70), 6, 2.4, 'RECTANGLE', size_y=0.03)


CAMS = {}


def cam(name, loc, target, lens=20, ortho=None):
    cd = bpy.data.cameras.new(name); cd.lens = lens; cd.clip_end = 200
    if ortho:
        cd.type = 'ORTHO'; cd.ortho_scale = ortho
    o = bpy.data.objects.new(name, cd); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    C_CAM.objects.link(o); CAMS[name] = o
    return o


def build_cameras():
    cam("CAM_01_Lobby_Overview", (-9.6, 1.0, 1.7), (4.5, 12.5, 1.0), 18)
    cam("CAM_02_Teller_Counters", (1.6, 6.8, 1.65), (7.2, 12.6, 1.0), 22)
    cam("CAM_03_Entrance_View", (3.2, 0.7, 1.65), (-4.5, 10.5, 1.3), 18)
    cam("CAM_04_Glass_Rooms", (-1.2, 5.2, 1.6), (-8.2, 12.5, 1.2), 22)
    cam("CAM_05_Teller_POV", (6.5, 12.35, 1.25), (6.5, 6.0, 1.0), 16)
    o = cam("CAM_06_Plan_TopDown", (0, 7.5, 25), (0, 7.5, 0), 50, ortho=24.5)
    o.rotation_euler = (0, 0, 0)
    scene.camera = CAMS["CAM_01_Lobby_Overview"]


def setup_render():
    scene.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        for dt in ('OPTIX', 'CUDA'):
            try:
                prefs.compute_device_type = dt
                prefs.get_devices()
                if any(d.type == dt for d in prefs.devices):
                    break
            except Exception:
                continue
        for d in prefs.devices:
            d.use = d.type != 'CPU'
        scene.cycles.device = 'GPU'
        print("Cycles device:", prefs.compute_device_type, [d.name for d in prefs.devices if d.use])
    except Exception as ex:
        print("GPU setup failed, CPU render", ex)
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 8
    scene.render.resolution_x, scene.render.resolution_y = RES
    scene.render.resolution_percentage = 100
    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        try:
            scene.view_settings.look = 'None'
        except Exception:
            pass
    scene.view_settings.exposure = -0.55


def render_all():
    ceiling_objs = [o for o in C_CEIL.objects]
    for name, o in CAMS.items():
        plan = "Plan" in name
        for c in ceiling_objs:
            c.hide_render = plan
        for c in C_LIGHT.objects:
            if c.name.startswith("Sun"):
                continue
        scene.camera = o
        scene.render.filepath = os.path.join(RENDERS, name + ".png")
        t0 = time_now()
        bpy.ops.render.render(write_still=True)
        print("Rendered", name, "%.1fs" % (time_now() - t0))
    for c in ceiling_objs:
        c.hide_render = False
    scene.camera = CAMS["CAM_01_Lobby_Overview"]


def time_now():
    import time
    return time.time()

# ============================================================================ EXPORT


def select_only(objs):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)


FBX_OPTS = dict(use_selection=True, apply_unit_scale=True, apply_scale_options='FBX_SCALE_ALL',
                axis_forward='-Z', axis_up='Y', bake_space_transform=True, use_mesh_modifiers=True,
                mesh_smooth_type='FACE', use_tspace=False, use_custom_props=True, add_leaf_bones=False,
                bake_anim=False, path_mode='RELATIVE', embed_textures=False)


def export_fbx(path, objs, types={'MESH', 'EMPTY'}):
    select_only(objs)
    try:
        bpy.ops.export_scene.fbx(filepath=path, object_types=types, **FBX_OPTS)
        print("Exported", os.path.basename(path), len(objs), "objects")
    except Exception as ex:
        print("FBX export failed", path, ex)


def export_all():
    full = [o for c in (C_ARCH, C_CEIL, C_COUNTER, C_FURN, C_EQUIP, C_DECOR, C_DOORS, C_MARK, C_EXT) for o in c.objects]
    export_fbx(os.path.join(FBX, "BOC_Bank_Interior_Full.fbx"), full)
    export_fbx(os.path.join(FBX, "BOC_Bank_Architecture_Static.fbx"), list(C_ARCH.objects) + list(C_CEIL.objects) + list(C_EXT.objects))
    export_fbx(os.path.join(FBX, "BOC_Bank_Colliders.fbx"), list(C_COL.objects))
    export_fbx(os.path.join(FBX, "BOC_Bank_GameplayMarkers.fbx"), list(C_MARK.objects), {'EMPTY'})
    seen = set()
    for c in (C_COUNTER, C_FURN, C_EQUIP, C_DECOR, C_DOORS, C_CEIL):
        for o in c.objects:
            if o.type != 'MESH' or o.data.name in seen or o.data.name.startswith("SM_Arch"):
                continue
            seen.add(o.data.name)
            tmp = bpy.data.objects.new(o.data.name, o.data)
            scene.collection.objects.link(tmp)
            export_fbx(os.path.join(PROPS, o.data.name + ".fbx"), [tmp])
            bpy.data.objects.remove(tmp)
    print("Prop FBX files:", len(seen))


def stats():
    tris = 0; uniq = set(); utris = 0
    for o in OBJS:
        if o.type != 'MESH':
            continue
        t = sum(len(p.vertices) - 2 for p in o.data.polygons)
        tris += t
        if o.data not in uniq:
            uniq.add(o.data); utris += t
    mats = set(m for o in OBJS if o.type == 'MESH' for m in o.data.materials)
    print("STATS objects=%d meshes(unique)=%d tris(scene)=%d tris(unique)=%d materials=%d" %
          (len([o for o in OBJS if o.type == 'MESH']), len(uniq), tris, utris, len(mats)))
    return tris


# ============================================================================ MAIN
build_floor(); build_walls(); build_storefront(); build_glass_rooms(); build_ceiling(); build_exterior()
build_props()
build_colliders()
lightmap_uvs()
build_lighting(); build_cameras(); setup_render()
stats()
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
print("Saved", BLEND)
if DO_EXPORT:
    export_all()
if DO_RENDER:
    render_all()
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
print("DONE")
