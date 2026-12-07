// Post-process shipped GLBs with glTF-Transform (no decoder needed at run time):
//   node post.mjs lod1 <in.glb> <out.glb>   keep only the LOD1 mesh (phone tier / far people)
//   node post.mjs anim <in.glb> <out.glb>   rotation keys -> normalized int16 (core glTF 2.0), drop the skin mesh-less extras
import { createRequire } from 'node:module';
import os from 'node:os';
const require = createRequire((process.env.TOOLS || os.homedir() + '/work/unr-real/toolchain') + '/node-t2/');
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { prune, dedup } = require('@gltf-transform/functions');
const [mode, inp, out] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inp);
const root = doc.getRoot();
if (mode === 'lod1') {
  for (const n of root.listNodes()) if (n.getName().startsWith('lod0')) { n.getMesh()?.dispose(); n.dispose(); }
  await doc.transform(prune(), dedup());
} else if (mode === 'anim') {
  const { resample } = require('@gltf-transform/functions');
  // the exporter samples every channel; only bone rotations and the pelvis position carry motion
  for (const anim of root.listAnimations()) {
    for (const ch of anim.listChannels()) {
      const path = ch.getTargetPath();
      const node = ch.getTargetNode()?.getName() || '';
      if (path === 'scale' || (path === 'translation' && node !== 'Bip01 Pelvis')) { const smp = ch.getSampler(); ch.dispose(); smp.dispose(); }
    }
  }
  await doc.transform(resample({ tolerance: 2e-4 }));
  // rotation keys -> normalized int16 (allowed by core glTF 2.0 for rotation outputs)
  for (const anim of root.listAnimations()) {
    for (const ch of anim.listChannels()) {
      if (ch.getTargetPath() !== 'rotation') continue;
      const acc = ch.getSampler().getOutput();
      if (acc.getComponentType() !== 5126) continue;
      const src = acc.getArray();
      const q = new Int16Array(src.length);
      for (let i = 0; i < src.length; i++) q[i] = Math.round(Math.max(-1, Math.min(1, src[i])) * 32767);
      acc.setArray(q).setNormalized(true);
    }
  }
  await doc.transform(prune());
}
await io.write(out, doc);
