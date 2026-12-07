# Pack Microsoft Rocketbox animations (MIT) for one gender into one GLB of clips.
# Run: blender -b --factory-startup -P convert_anims.py -- <anims_dir> <out.glb> <out.json> <m|f> <bones.json>
#
# Each clip keeps rotation tracks for the 34 runtime bones (facial bones dropped) and the pelvis position;
# every other position track is removed so one clip fits every avatar of that gender (shared skeleton).
#
# Retargeting: Blender stores a take's rotations relative to that take's own rest pose, and each Rocketbox take's
# rest is its own first frame (the run's right calf is 97 degrees off idle's, the crouch's pelvis sits at 0.42 m).
# Copying those curves onto the idle skeleton bent knees backwards, held arms out and sank the crouch underground.
# Every take is therefore baked frame by frame into absolute local transforms and keyed against the idle rest.
# The pelvis (the root once Bip01 is dropped) takes the take's own height, tilt and sway, minus the forward travel
# (a linear detrend of its horizontal position over the take).
# For locomotion clips the script measures the speed at which the planted foot travels backwards, so the
# runtime can scale playback to ground speed and the feet never slide.
import bpy, sys, os, json, math, mathutils
argv = sys.argv[sys.argv.index('--') + 1:]
ADIR, OUT_GLB, OUT_JSON, G, BONES = argv[0], argv[1], argv[2], argv[3], argv[4]
KEEP = set(json.load(open(BONES)))

# clip name -> (subfolder, file stem without gender prefix)
CLIPS = {
    'idle': ('static', 'idle_neutral_01'),
    'look': ('static', 'idle_look_around_01'),
    'talk': ('static', 'gestic_talk_neutral_01'),
    'phone': ('static', 'cell_phone_textmessage'),
    'wave': ('static', 'wave_01'),
    'cheer': ('static', 'cheer_01'),
    'clap': ('static', 'claphands_01'),
    'laugh': ('static', 'gestic_laugh_loud'),
    'shrug': ('static', 'gestic_shrug_01'),
    'dance': ('static', 'dancing_neutral'),
    'point': ('static', 'gestic_presentation_right_01'),
    'sit': ('static', 'sit_chair_idle_neutral_01'),
    'walk': ('xy', 'walk_neutral_01'),
    'walk2': ('xy', 'walk_neutral_02'),
    'walkfast': ('xy', 'walk_fast_01'),
    'run': ('xy', 'run_neutral_01'),
    # turning in place (in-place takes: the game turns the body); Rocketbox's stop takes walk on the spot, not used
    'turnL': ('xyz', 'turn_left_90'),
    'turnR': ('xyz', 'turn_right_90'),
    # crouch and gather with both hands (lane S 'scoop')
    'scoop': ('static', 'crouch_gestic'),
    'runfast': ('xy', 'run_fast_01'),
}
LOCO = {'walk', 'walk2', 'walkfast', 'run', 'runfast'}
# long gesture takes are trimmed (frames at 30 fps); the runtime ping-pongs idle-like loops so the cut never pops
TRIM = {'scoop': 75, 'idle': 300, 'idle2': 240, 'talk': 300, 'phone': 300, 'sit': 240, 'cheer': 100, 'point': 150,
        'dance': 300, 'laugh': 150, 'clap': 120, 'look': 140}
HANDS = {'wave', 'clap', 'point', 'cheer', 'phone', 'scoop'}  # clips whose finger motion we keep

bpy.ops.wm.read_factory_settings(use_empty=True)
target = None
meta = {}
scene = bpy.context.scene
fps = None

def foot_speed(arm, action, f0, f1):
    """Mean backward speed (m/s) of whichever foot is lowest (planted) per frame."""
    arm.animation_data.action = action
    sc = arm.matrix_world.to_scale()[0]
    prev = None; dist = 0.0; n = 0
    for f in range(int(f0), int(f1) + 1):
        scene.frame_set(f)
        pl = arm.pose.bones['Bip01 L Foot'].head; pr = arm.pose.bones['Bip01 R Foot'].head
        wl = arm.matrix_world @ pl; wr = arm.matrix_world @ pr
        foot = 'L' if wl.z < wr.z else 'R'
        cur = (foot, wl if foot == 'L' else wr)
        if prev and prev[0] == cur[0]:
            d = (cur[1] - prev[1]); d.z = 0
            dist += d.length; n += 1
        prev = cur
    fpsv = scene.render.fps / scene.render.fps_base
    return (dist / n) * fpsv if n else 0.0

def bake(src, act, f0, f1, name):
    """A new action for `target`: absolute local transforms of `src` playing `act`, keyed against target's rest."""
    src.animation_data.action = act
    out = bpy.data.actions.new(name + '.baked')
    tb = target.data.bones
    names = [b.name for b in tb]  # target already holds only the KEEP bones
    restLocal = {}
    for b in tb:
        restLocal[b.name] = (b.parent.matrix_local.inverted() @ b.matrix_local) if b.parent else b.matrix_local.copy()
    tw_inv = target.matrix_world.inverted()
    rest_pel_w = target.matrix_world @ tb['Bip01 Pelvis'].matrix_local
    curves = {}
    def fc(path, i, group):
        k = (path, i)
        if k not in curves: curves[k] = out.fcurves.new(path, index=i, action_group=group)
        return curves[k]
    # pass 1: absolute pose per frame (the pelvis in world space, every other bone relative to its parent)
    frames = list(range(int(f0), int(f1) + 1))
    pose = []
    for f in frames:
        scene.frame_set(f)
        pb = src.pose.bones
        row = {}
        for n in names:
            if n not in pb: continue
            parent = tb[n].parent
            row[n] = (src.matrix_world @ pb[n].matrix) if parent is None else (pb[parent.name].matrix.inverted() @ pb[n].matrix)
        pose.append(row)
    # the forward travel (on the FBX armature object, not on a bone) is removed by a linear detrend of the pelvis's
    # horizontal position over the take: the loop's start and end meet, the sway between them stays
    pel = 'Bip01 Pelvis'
    if pel in pose[0]:
        a0 = pose[0][pel].translation.copy(); a1 = pose[-1][pel].translation.copy()
        last = max(1, len(frames) - 1)
        # the net turn over the take (the turn-in-place takes turn the whole body 90 degrees; the game turns the
        # avatar itself) is removed the same way, about the vertical axis, leaving the sway of the hips
        def yaw(m):
            f = m.to_3x3() @ mathutils.Vector((0, 1, 0)); return math.atan2(f.x, f.y)
        y0 = yaw(pose[0][pel]); dy = yaw(pose[-1][pel]) - y0
        dy = (dy + math.pi) % (2 * math.pi) - math.pi
        for i, row in enumerate(pose):
            m = row[pel].copy(); t = m.translation.copy()
            k = i / last
            t.x += rest_pel_w.translation.x - (a0.x + (a1.x - a0.x) * k)
            t.y += rest_pel_w.translation.y - (a0.y + (a1.y - a0.y) * k)
            rot = mathutils.Matrix.Rotation(dy * k, 4, 'Z').to_3x3()  # yaw() is minus the Z angle: this undoes the turn
            m3 = rot @ m.to_3x3()
            m = m3.to_4x4(); m.translation = t
            row[pel] = tw_inv @ m
    # pass 2: keys against the target's rest
    prevq = {}
    for f, row in zip(frames, pose):
        for n, local in row.items():
            basis = restLocal[n].inverted() @ local
            q = basis.to_quaternion()
            if n in prevq: q.make_compatible(prevq[n])
            prevq[n] = q
            for i in range(4): fc(f'pose.bones["{n}"].rotation_quaternion', i, n).keyframe_points.insert(f, q[i], options={'FAST'})
            if tb[n].parent is None:
                loc = basis.translation
                for i in range(3): fc(f'pose.bones["{n}"].location', i, n).keyframe_points.insert(f, loc[i], options={'FAST'})
    for c in out.fcurves: c.update()
    return out

for name, (sub, stem) in CLIPS.items():
    path = os.path.join(ADIR, sub, f'{G}_{stem}.max.fbx')
    if not os.path.exists(path):
        print('MISSING', path); continue
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=False, use_anim=True)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == 'ARMATURE')
    src_act = arm.animation_data.action
    f0, f1 = src_act.frame_range
    if name in TRIM and f1 - f0 + 1 > TRIM[name]:
        f1 = f0 + TRIM[name] - 1
    if target is None:
        # the first take (idle) gives the shared skeleton: a duplicate armature, reduced to the KEEP bones
        target = arm.copy(); target.data = arm.data.copy(); target.animation_data_clear()
        scene.collection.objects.link(target)
        target.name = 'Bip01'
        bpy.context.view_layer.objects.active = target
        bpy.ops.object.mode_set(mode='EDIT')
        for b in list(target.data.edit_bones):
            if b.name not in KEEP:
                target.data.edit_bones.remove(b)
        bpy.ops.object.mode_set(mode='OBJECT')
        for pbn in target.pose.bones: pbn.rotation_mode = 'QUATERNION'
    act = bake(arm, src_act, f0, f1, name)
    act.name = name
    act.use_fake_user = True
    act.use_frame_range = True; act.frame_start = f0; act.frame_end = f1
    if name not in HANDS:
        # fingers: hold the take's middle pose (two keys) instead of 30 animated bones
        mid = (f0 + f1) * 0.5
        for fc in act.fcurves:
            if 'Finger' in fc.data_path:
                v = fc.evaluate(mid)
                fc.keyframe_points.clear()
                fc.keyframe_points.insert(f0, v); fc.keyframe_points.insert(f1, v)
    info = {'frames': [f0, f1], 'fps': scene.render.fps / scene.render.fps_base}
    if name in LOCO:
        info['stride'] = round(foot_speed(arm, src_act, f0, f1), 4)
    meta[name] = info
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    src_act.use_fake_user = False
    print('CLIP', name, info)

# push every action onto its own NLA track so the exporter emits one glTF animation per action
target.animation_data_create()
target.animation_data.action = None
for act in list(bpy.data.actions):
    if act.name not in CLIPS:
        bpy.data.actions.remove(act); continue
    tr = target.animation_data.nla_tracks.new(); tr.name = act.name
    st = tr.strips.new(act.name, int(act.frame_range[0]), act)
    tr.mute = True

for o in bpy.data.objects:
    o.select_set(o is target)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB, export_format='GLB', use_selection=True,
    export_animations=True, export_animation_mode='NLA_TRACKS', export_nla_strips_merged_animation_name='',
    export_force_sampling=True, export_optimize_animation_size=True, export_frame_step=2,
    export_materials='NONE', export_skins=True, export_yup=True, export_def_bones=False,
    export_rest_position_armature=True, export_anim_single_armature=True, export_reset_pose_bones=True,
)
with open(OUT_JSON, 'w') as fh:
    json.dump(meta, fh, indent=1)
print('ANIMS DONE', len(meta))
