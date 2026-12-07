# Convert the Rocketbox saddled horse (MIT) to a quantizable GLB without materials (runtime assigns them).
# Run: blender -b --factory-startup -P convert_horse.py -- <horse_dir> <out.raw.glb> <out.json>
import bpy, sys, os, json
argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, OUTJ = argv
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=os.path.join(SRC, 'Export', 'Horse_Brown_Saddle_01.fbx'), automatic_bone_orientation=False)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
for o in list(bpy.data.objects):
    if o.type not in ('ARMATURE', 'MESH'):
        bpy.data.objects.remove(o, do_unlink=True)
me = mesh.data
# keep two primitives: 0 body+saddle atlas ('main'), 1 reins; the empty middle slot goes to body
names = [m.name for m in me.materials]
for p in me.polygons:
    n = names[p.material_index]
    p.material_index = 1 if n == 'reins' else 0
while len(me.materials) > 2:
    me.materials.pop(index=len(me.materials) - 1)
me.materials[0] = bpy.data.materials['main']; me.materials[1] = bpy.data.materials['reins']
me.materials[0].name = 'horse'; me.materials[1].name = 'reins'
mesh.name = 'horse'
bpy.context.view_layer.update()
zs = [(mesh.matrix_world @ v.co) for v in me.vertices]
meta = {'height': max(v.z for v in zs) - min(v.z for v in zs), 'minZ': min(v.z for v in zs),
        'len': max(v.y for v in zs) - min(v.y for v in zs), 'minY': min(v.y for v in zs), 'maxY': max(v.y for v in zs),
        'bones': {b.name: list(arm.matrix_world @ b.head_local) for b in arm.data.bones}}
for o in bpy.data.objects: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_animations=False,
    export_materials='PLACEHOLDER', export_image_format='NONE', export_skins=True, export_texcoords=True,
    export_normals=True, export_tangents=False, export_yup=True, export_def_bones=False, export_rest_position_armature=True)
json.dump(meta, open(OUTJ, 'w'), indent=1)
print('HORSE', meta['height'], meta['len'])
