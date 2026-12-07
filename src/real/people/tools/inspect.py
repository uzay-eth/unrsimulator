import bpy, sys
argv = sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=argv[0], automatic_bone_orientation=False)
for o in bpy.data.objects:
    info = o.type
    if o.type == 'MESH':
        me = o.data
        tris = sum(len(p.vertices)-2 for p in me.polygons)
        info += f" verts={len(me.vertices)} tris={tris} mats={[m.name for m in me.materials]} vgroups={len(o.vertex_groups)} parent={o.parent.name if o.parent else None} uvs={len(me.uv_layers)}"
    if o.type == 'ARMATURE':
        info += f" bones={len(o.data.bones)}"
        print(' bones:', [b.name for b in o.data.bones])
    print(o.name, info, tuple(round(v,3) for v in o.dimensions), tuple(round(v,3) for v in o.scale))
for a in bpy.data.actions:
    print('action', a.name, a.frame_range[:], len(a.fcurves))
for m in bpy.data.materials:
    print('mat', m.name, [n.image.name for n in m.node_tree.nodes if n.type=='TEX_IMAGE'] if m.node_tree else None)
