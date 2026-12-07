import { createLoader } from './core/loader.js';
import { createMaterialRegistry } from './core/materials.js';

const lanes = import.meta.glob('./{materials,people,landmarks/a,landmarks/b,buildings,ground,light}/index.js', { eager: true, import: 'register' });
export function createRealBuilders(ctx, classicLandmarks) {
  const loader = createLoader(ctx, busy => {
    document.getElementById('ui')?.classList.toggle('is-streaming-campus', busy);
  });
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
