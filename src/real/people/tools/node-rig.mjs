// One real person in node (no GPU, no browser): the shipped far-detail model, the gender's clip pack and the gait
// table of people.json, as the game's loader hands them to the Person class. For probes and tests.
import * as THREE from 'three';
import fs from 'node:fs/promises';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// the contact-shadow texture draws on a canvas: a stand-in is enough here
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }) };
const { Person } = await import('../person.js');
export { Person, THREE };
export const peopleDir = new URL('../../../../public/real/people/', import.meta.url);
const parse = async (f) => {
  const b = await fs.readFile(new URL(f, peopleDir));
  return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
};
export async function readIndex() { return JSON.parse(await fs.readFile(new URL('people.json', peopleDir))); }
const cache = new Map();
/**
 * { id, meta, scene, lod0, lod1, textures, clips, gait } for a person id of people.json. By default the far-detail
 * model (`<id>.l1.glb`, what phones draw); { full: true } loads `<id>.glb` with both detail levels.
 */
export function loadAsset(id, { full = false } = {}) {
  const key = id + (full ? ':full' : '');
  if (!cache.has(key)) cache.set(key, (async () => {
    const index = await readIndex();
    const meta = index.people.find((p) => p.id === id);
    if (!meta) throw new Error('unknown person ' + id);
    const [doc, anim] = await Promise.all([parse(id + (full ? '.glb' : '.l1.glb')), parse('anim-' + meta.g + '.glb')]);
    const clips = {}; for (const c of anim.animations) clips[c.name] = c;
    let lod0 = null, lod1 = null;
    doc.scene.traverse((o) => { if (o.isSkinnedMesh) { if (o.name.startsWith('lod0')) lod0 = o; else lod1 = o; } });
    const tex = new THREE.Texture();
    return { id, meta, scene: doc.scene, lod0, lod1, textures: { map: tex, normalMap: null, maskMap: tex }, clips, gait: index.anims[meta.g] };
  })());
  return cache.get(key);
}
/** A person as an avatar has it: the strides of people.json (avatar.js passes them), feet held on every tier. */
export function makePerson(asset, opts = {}) {
  const strides = {}; for (const [k, v] of Object.entries(asset.gait)) if (v.stride) strides[k] = v.stride;
  const p = new Person(asset, { quality: 'low', castShadow: false, seed: 1, strides, ...opts });
  p.footLockAlways = true;
  return p;
}
