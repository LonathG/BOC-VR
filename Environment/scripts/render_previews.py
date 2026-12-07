"""Render preview images from the saved .blend.
blender -b ../BOC_Bank_Interior.blend --python render_previews.py -- [quick] [CAM_NAME ...]"""
import bpy, os, sys, time
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
quick = "quick" in args
names = [a for a in args if a.startswith("CAM_")]
sc = bpy.context.scene
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'OPTIX'; prefs.get_devices()
for d in prefs.devices: d.use = d.type != 'CPU'
sc.cycles.device = 'GPU'
if quick:
    sc.cycles.samples = 32; sc.render.resolution_percentage = 50
out = os.path.join(os.path.dirname(bpy.data.filepath), "Renders")
os.makedirs(out, exist_ok=True)
ceil = bpy.data.collections["02_Ceiling_Fixtures_Static"].objects
for cam in sorted((o for o in bpy.data.objects if o.type == "CAMERA" and (not names or o.name in names)), key=lambda o: o.name):
    plan = "Plan" in cam.name
    for c in ceil: c.hide_render = plan
    sc.camera = cam
    sc.render.filepath = os.path.join(out, cam.name + ("_quick" if quick else "") + ".png")
    t = time.time(); bpy.ops.render.render(write_still=True); print("Rendered", cam.name, round(time.time() - t, 1), "s")
