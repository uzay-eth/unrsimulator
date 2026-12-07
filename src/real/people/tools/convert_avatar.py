# Convert one Microsoft Rocketbox avatar (MIT) to the `real` look's runtime format.
# Run: blender -b --factory-startup -P convert_avatar.py -- <avatar_dir> <out_dir> <id>
#
# What it does (deterministic, no hand edits):
#  1. imports Export/<name>.fbx (hipoly, 80 bones);
#  2. merges the 46 facial bones into `Bip01 Head` (we do not animate faces) -> 34 bones;
#  3. packs body (1024^2), head (512^2) and hair/opacity (512^2) textures into one 2048x1024 atlas
#     so a person is ONE material and ONE draw call; remaps UVs to match;
#  4. writes recolour masks (R skin, G hair, B top, A bottom=1.0 / none=0.5 / shoes=0.25) by rasterising each face's
#     atlas triangle, labelled by its dominant bone and its texel colour, plus each region's mean colour;
#  5. builds LOD1 with a collapse decimate (~30 %), and exports armature + LOD0 + LOD1 as GLB
#     (no materials, no animation; the runtime assigns the shared material).
import bpy, sys, os, json, math
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, AID = argv[0], argv[1], argv[2]
name = os.path.basename(SRC.rstrip('/'))
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=os.path.join(SRC, 'Export', name + '.fbx'), automatic_bone_orientation=False)

arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
for o in list(bpy.data.objects):
    if o.type not in ('ARMATURE', 'MESH'):
        bpy.data.objects.remove(o, do_unlink=True)

FACIAL = ('Eye', 'Mouth', 'Lip', 'Jaw', 'Tongue', 'Masseter', 'Caninus', 'Cheek', 'brow', 'Nose', 'Upperlip')
def is_facial(n):
    return n.startswith('Bip01 ') and any(k in n for k in FACIAL)

# ---------- 2. merge facial weights into Head ----------
me = mesh.data
# remember which vertices belong to the eyeballs (dominant eye bone) before the facial bones are merged
_gn = {g.index: g.name for g in mesh.vertex_groups}
eye_vert = set()
for v in me.vertices:
    best, bw = None, -1
    for ge in v.groups:
        if ge.weight > bw:
            best, bw = _gn.get(ge.group), ge.weight
    if best in ('Bip01 REye', 'Bip01 LEye'):
        eye_vert.add(v.index)
vg_head = mesh.vertex_groups['Bip01 Head']
facial_groups = [g for g in mesh.vertex_groups if is_facial(g.name)]
fidx = {g.index for g in facial_groups}
for v in me.vertices:
    add = 0.0
    for ge in v.groups:
        if ge.group in fidx:
            add += ge.weight
    if add > 0:
        cur = 0.0
        for ge in v.groups:
            if ge.group == vg_head.index:
                cur = ge.weight
        vg_head.add([v.index], cur + add, 'REPLACE')
for g in facial_groups:
    mesh.vertex_groups.remove(g)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
for b in list(arm.data.edit_bones):
    if is_facial(b.name):
        arm.data.edit_bones.remove(b)
bpy.ops.object.mode_set(mode='OBJECT')
KEEP = [b.name for b in arm.data.bones]

# ---------- 3. atlas ----------
mats = [m.name for m in me.materials]
def region_of(matname):
    if matname.endswith('_body'): return 'body'
    if matname.endswith('_head'): return 'head'
    return 'hair'
REG = {  # u0, v0, su, sv in atlas UV (v up)
    'body': (0.0, 0.0, 0.5, 1.0),
    'head': (0.5, 0.5, 0.25, 0.5),
    'hair': (0.75, 0.5, 0.25, 0.5),
}
uvl = me.uv_layers.active.data
mat_region = [region_of(m) for m in mats]
uv_out_of_range = 0
for p in me.polygons:
    u0, v0, su, sv = REG[mat_region[p.material_index]]
    for li in p.loop_indices:
        u, v = uvl[li].uv
        if u < -0.01 or u > 1.01 or v < -0.01 or v > 1.01:
            uv_out_of_range += 1
        u = min(max(u, 0.0), 1.0); v = min(max(v, 0.0), 1.0)
        uvl[li].uv = (u0 + u * su, v0 + v * sv)

texdir = os.path.join(SRC, 'Textures')
def find_tex(suffix):
    for f in os.listdir(texdir):
        if f.lower().endswith(suffix):
            return os.path.join(texdir, f)
    return None

def load_px(path, size):
    img = bpy.data.images.load(path)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)
    if w == h and w % size == 0 and w // size > 1:
        f = w // size
        a = a.reshape(size, f, size, f, 4).mean(axis=(1, 3))
    elif (w, h) != (size, size):  # odd sizes (e.g. a 1024x2048 sheet): area-ish resample by index
        ys = ((np.arange(size) + 0.5) * h / size).astype(int)
        xs = ((np.arange(size) + 0.5) * w / size).astype(int)
        a = a[ys][:, xs]
    bpy.data.images.remove(img)
    return a

AW, AH = 2048, 1024
def build(kind):
    atl = np.zeros((AH, AW, 4), dtype=np.float32)
    if kind == 'normal':
        atl[...] = (0.5, 0.5, 1.0, 1.0)
    else:
        atl[..., 3] = 1.0
    body = find_tex('_body_' + kind + '.tga'); head = find_tex('_head_' + kind + '.tga')
    if body: atl[0:1024, 0:1024] = load_px(body, 1024)
    if head: atl[512:1024, 1024:1536] = load_px(head, 512)
    if kind == 'color':
        op = find_tex('_opacity_color.tga')
        if op: atl[512:1024, 1536:2048] = load_px(op, 512)
    if kind == 'color':
        # body/head are opaque; only the hair quadrant keeps its alpha
        atl[:, 0:1536, 3] = 1.0
        atl[0:512, 1536:2048, 3] = 1.0
    return atl

def save_png(arr, path):
    h, w = arr.shape[:2]
    img = bpy.data.images.new('tmp', w, h, alpha=True, float_buffer=False)
    img.pixels.foreach_set(arr.astype(np.float32).ravel())
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)

color = build('color')
normal = build('normal')
save_png(color, os.path.join(OUT, AID + '.color.png'))
save_png(normal, os.path.join(OUT, AID + '.normal.png'))

# ---------- 4. masks ----------
MW, MH = 512, 256
small = color.reshape(MH, 4, MW, 4, 4).mean(axis=(1, 3))  # (MH, MW, 4), row 0 = bottom (v=0)
rgb = small[..., :3]

def cat_of(bname):
    if bname is None: return 'other'
    if 'Finger' in bname or 'Hand' in bname: return 'hand'
    if 'Forearm' in bname or 'UpperArm' in bname: return 'arm'
    if 'Clavicle' in bname or 'Spine' in bname: return 'torso'
    if 'Neck' in bname or 'Head' in bname: return 'head'
    if 'Pelvis' in bname: return 'pelvis'
    if 'Thigh' in bname: return 'thigh'
    if 'Calf' in bname: return 'calf'
    if 'Foot' in bname or 'Toe' in bname: return 'foot'
    return 'other'

gname = {g.index: g.name for g in mesh.vertex_groups}
vcat = []
for v in me.vertices:
    best, bw = None, -1
    for ge in v.groups:
        if ge.weight > bw:
            best, bw = gname.get(ge.group), ge.weight
    vcat.append(cat_of(best))

# skin & hair reference colours from the head quadrant (k-means on warm pixels)
hq = color[512:1024, 1024:1536, :3].reshape(-1, 3)
mx = hq.max(1); mn = hq.min(1)
sat = (mx - mn) / np.maximum(mx, 1e-4)
warm = (hq[:, 0] >= hq[:, 1]) & (hq[:, 1] >= hq[:, 2] * 0.85) & (sat > 0.08) & (sat < 0.75) & (mx > 0.12)
cand = hq[warm]
hairq = color[512:1024, 1536:2048].reshape(-1, 4)
hair_px = hairq[hairq[:, 3] > 0.6][:, :3]
hair_ref = hair_px.mean(0) if len(hair_px) else np.array([0.2, 0.15, 0.1])
# skin = the brighter, larger cluster of warm head pixels
c1 = np.percentile(cand, 75, axis=0); c2 = hair_ref.copy()
for _ in range(10):
    d1 = ((cand - c1) ** 2).sum(1); d2 = ((cand - c2) ** 2).sum(1)
    a1 = cand[d1 <= d2]; a2 = cand[d1 > d2]
    if len(a1): c1 = a1.mean(0)
    if len(a2): c2 = a2.mean(0)
skin_ref = c1

def is_skin_px(px):
    ds = np.sqrt(((px - skin_ref) ** 2).sum(-1))
    dh = np.sqrt(((px - hair_ref) ** 2).sum(-1))
    return (ds < 0.16) & (ds < dh)

masks = np.zeros((MH, MW, 4), dtype=np.float32)
skin_all = is_skin_px(rgb)
px_lab = np.full((MH, MW), -1, dtype=np.int8)  # 0 skin 1 hair 2 top 3 bottom 4 shoes

def raster(tri_uv, label_fn):
    (x0, y0), (x1, y1), (x2, y2) = [(u * MW - 0.5, v * MH - 0.5) for u, v in tri_uv]
    minx = max(int(math.floor(min(x0, x1, x2))), 0); maxx = min(int(math.ceil(max(x0, x1, x2))), MW - 1)
    miny = max(int(math.floor(min(y0, y1, y2))), 0); maxy = min(int(math.ceil(max(y0, y1, y2))), MH - 1)
    if maxx < minx or maxy < miny: return
    xs, ys = np.meshgrid(np.arange(minx, maxx + 1), np.arange(miny, maxy + 1))
    den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
    if abs(den) < 1e-9:
        inside = np.zeros_like(xs, dtype=bool)
        inside[ys == int(round(y0)) - miny] = True
    else:
        a = ((y1 - y2) * (xs - x2) + (x2 - x1) * (ys - y2)) / den
        b = ((y2 - y0) * (xs - x2) + (x0 - x2) * (ys - y2)) / den
        c = 1 - a - b
        e = -0.6 / max(abs(den) ** 0.5, 1)  # tiny dilation so thin triangles still mark texels
        inside = (a >= e) & (b >= e) & (c >= e)
    yy = ys[inside]; xx = xs[inside]
    label_fn(yy, xx)

for p in me.polygons:
    reg = mat_region[p.material_index]
    cats = [vcat[v] for v in p.vertices]
    cat = max(set(cats), key=cats.count)
    loops = list(p.loop_indices)
    tris = [(loops[0], loops[i], loops[i + 1]) for i in range(1, len(loops) - 1)]
    for t in tris:
        uv = [tuple(uvl[li].uv) for li in t]
        if all(vi in eye_vert for vi in p.vertices):
            def f(yy, xx): px_lab[yy, xx] = 5
        elif reg == 'hair':
            def f(yy, xx): px_lab[yy, xx] = 1
        elif reg == 'head':
            def f(yy, xx):
                s = skin_all[yy, xx]
                px_lab[yy[s], xx[s]] = 0
                d_h = np.sqrt(((rgb[yy, xx] - hair_ref) ** 2).sum(-1))
                hh = (~s) & (d_h < 0.12)
                px_lab[yy[hh], xx[hh]] = 1
        else:
            skin_ok = cat in ('hand', 'arm', 'head', 'calf', 'foot', 'thigh', 'torso')
            garment = {'torso': 2, 'arm': 2, 'head': 2, 'pelvis': 3, 'thigh': 3, 'calf': 3, 'foot': 4}.get(cat, -1)
            def f(yy, xx, skin_ok=skin_ok, garment=garment):
                s = skin_all[yy, xx] & skin_ok
                px_lab[yy[s], xx[s]] = 0
                if garment >= 0:
                    g = ~s
                    px_lab[yy[g], xx[g]] = garment
        raster(uv, f)

# trouser hems drawn on foot-weighted faces: texels that look like the trousers belong to the bottom, not the shoes
bot_sel = rgb[px_lab == 3]
if len(bot_sel):
    bot_mean = bot_sel.mean(0)
    near_bot = np.sqrt(((rgb - bot_mean) ** 2).sum(-1)) < 0.12
    px_lab[(px_lab == 4) & near_bot] = 3

# bare arms and legs are shaded unevenly: a body texel near the person's own skin colour is never a garment
skinish = np.sqrt(((rgb - skin_ref) ** 2).sum(-1)) < 0.26
body_cols = np.zeros_like(px_lab, dtype=bool); body_cols[:, : MW // 2] = True
px_lab[body_cols & skinish & ((px_lab == 2) | (px_lab == 3) | (px_lab == 4))] = 0

masks[..., 0] = (px_lab == 0)
masks[..., 1] = np.where(px_lab == 1, 1.0, np.where(px_lab == 5, 0.5, 0.0))  # hair 1.0, eyes 0.5
masks[..., 2] = (px_lab == 2)
# alpha never 0: lossless WebP may discard RGB under fully transparent texels. bottom 1.0, none 0.5, shoes 0.25
masks[..., 3] = np.where(px_lab == 3, 1.0, np.where(px_lab == 4, 0.25, 0.5))
save_png(masks, os.path.join(OUT, AID + '.mask.png'))

def region_mean(lbl):
    sel = rgb[px_lab == lbl]
    return [round(float(x), 4) for x in (sel.mean(0) if len(sel) else np.zeros(3))]

meta = {
    'id': AID, 'source': name,
    'skin': region_mean(0), 'hair': region_mean(1), 'top': region_mean(2), 'bottom': region_mean(3), 'shoes': region_mean(4),
    'skinRef': [round(float(x), 4) for x in skin_ref], 'hairRef': [round(float(x), 4) for x in hair_ref],
    'maskCoverage': {k: int((px_lab == i).sum()) for i, k in enumerate(['skin', 'hair', 'top', 'bottom', 'shoes', 'eyes'])},
    'uvOutOfRange': uv_out_of_range,
}

# ---------- single material ----------
for p in me.polygons:
    p.material_index = 0
while len(me.materials) > 1:
    me.materials.pop(index=len(me.materials) - 1)
me.materials[0].name = 'person'

# ---------- 5. LOD1 ----------
mesh.name = 'lod0'; me.name = 'lod0'
tris0 = sum(len(p.vertices) - 2 for p in me.polygons)
lod1 = mesh.copy(); lod1.data = me.copy(); lod1.name = 'lod1'; lod1.data.name = 'lod1'
bpy.context.scene.collection.objects.link(lod1)
bpy.context.view_layer.objects.active = lod1
for m in list(lod1.modifiers):
    if m.type != 'ARMATURE':
        lod1.modifiers.remove(m)
dec = lod1.modifiers.new('dec', 'DECIMATE')
dec.decimate_type = 'COLLAPSE'; dec.ratio = 0.3; dec.use_collapse_triangulate = True
# apply decimate (must be first in stack to apply cleanly)
while lod1.modifiers[0].name != 'dec':
    bpy.ops.object.modifier_move_up(modifier='dec')
bpy.ops.object.modifier_apply(modifier='dec')
tris1 = sum(len(p.vertices) - 2 for p in lod1.data.polygons)

# height (rest pose, metres) and pelvis height for retarget
bpy.context.view_layer.update()
zs = [ (mesh.matrix_world @ v.co).z for v in me.vertices ]
meta['height'] = round(max(zs) - min(zs), 4)
meta['footY'] = round(min(zs), 4)
pel = arm.data.bones['Bip01 Pelvis']
meta['pelvisY'] = round((arm.matrix_world @ pel.head_local).z, 4)
meta['tris'] = [tris0, tris1]
meta['bones'] = KEEP
for o in bpy.data.objects:
    o.select_set(o.name in ('lod0', 'lod1') or o.type == 'ARMATURE')
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, AID + '.raw.glb'), export_format='GLB', use_selection=True,
    export_animations=False, export_materials='PLACEHOLDER', export_image_format='NONE',
    export_apply=False, export_skins=True, export_all_influences=False, export_texcoords=True,
    export_normals=True, export_tangents=False, export_attributes=False, export_extras=False,
    export_yup=True, export_def_bones=False, export_rest_position_armature=True,
)
with open(os.path.join(OUT, AID + '.meta.json'), 'w') as fh:
    json.dump(meta, fh, indent=1)
print('CONVERTED', AID, name, 'tris', tris0, tris1, 'height', meta['height'], 'uvOOR', uv_out_of_range)
