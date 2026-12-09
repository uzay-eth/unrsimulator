import { createLoader } from './core/loader.js';
import { createMaterialRegistry } from './core/materials.js';

const lanes = import.meta.glob('./{materials,people,landmarks/a,landmarks/b,buildings,ground,light}/index.js', { eager: true, import: 'register' });
export function createRealBuilders(ctx, classicLandmarks) {
  // The "Loading campus details…" chip follows the loader's busy state on every UI root: #ui when it exists
  // (it can mount after this closure was created) plus any .unr-ui element; when busy goes false the class is
  // removed from all of them, so the chip always goes away once the queue empties.
  const applyBusy = (busy) => {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    const roots = new Set();
    const byId = document.getElementById?.('ui');
    if (byId) roots.add(byId);
    for (const el of document.querySelectorAll('.unr-ui')) roots.add(el);
    if (!roots.size) { const fb = document.querySelector?.('.unr-ui'); if (fb) roots.add(fb); }
    for (const el of roots) el.classList.toggle('is-streaming-campus', busy);
  };
  const loader = createLoader(ctx, applyBusy);
  ctx.real = { loader, materials: createMaterialRegistry(ctx.THREE) };
  const builders = {};
  const landmarks = new Map(classicLandmarks.map(l => [l.id, l]));
  for (const lane of ['materials', 'people', 'landmarks/a', 'landmarks/b', 'buildings', 'ground', 'light']) {
    const hooks = lanes['./' + lane + '/index.js']?.(ctx);
    if (!hooks) continue;
    const {landmarks: replacements = [], createAvatar, ...rest} = hooks;
    for (const descriptor of replacements) landmarks.set(descriptor.id, descriptor);
    if (createAvatar) ctx.real.createAvatar = createAvatar;
    Object.assign(builders, rest);
  }
  return {...builders, landmarks: [...landmarks.values()]};
}
