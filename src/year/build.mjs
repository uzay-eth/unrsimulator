// Tree-shaking alone changes Rollup's chunk hashes when it sees the lazy
// import. Omit the marked seams before Vite discovers the module graph.
const shared = new Set(['src/config.js', 'src/main.js', 'src/ui/title.js', 'src/ui/hud.js', 'src/ui/calm/start.js']);

export function omitFirstYear() {
  let root;
  return {
    name: 'omit-first-year',
    enforce: 'pre',
    configResolved(config) {
      root = config.root + '/';
    },
    transform(source, id) {
      if (shared.has(id.slice(root.length))) {
        return source.replace(/^.*\/\/ @first-year\r?\n/gm, '');
      }
    },
  };
}

export function omitSeptember() {
  return {
    name: 'omit-year-september',
    enforce: 'pre',
    transform(source, id) {
      if ((id.includes('/src/year/') || id.endsWith('/src/ui/hud.js')) && source.includes('// @september')) {
        return source.replace(/^.*\/\/ @september\r?\n/gm, '');
      }
    },
  };
}

export function omitOctober() {
  return {
    name: 'omit-year-october',
    enforce: 'pre',
    transform(source, id) {
      const sharedPaint = /\/src\/paintn\/(index|game|place)\.js$/.test(id);
      if ((id.includes('/src/year/') || sharedPaint) && source.includes('// @october')) {
        return source.replace(/^.*\/\/ @october\r?\n/gm, '');
      }
    },
  };
}
