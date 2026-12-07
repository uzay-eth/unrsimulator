// Vite plugin for the home-screen app (docs/night/pwa/RESULT.md).
//   VITE_PWA=0   leaves the page as it was: no manifest link, no iOS tags (default: on)
// The tags are added here and not in index.html so the page source stays one file nobody else has to merge with.

const APPLE_SIZES = [120, 152, 167, 180];

export default function unrPwa(env = {}) {
  const on = env.VITE_PWA !== '0';
  return {
    name: 'unr-pwa',
    enforce: 'post',
    transformIndexHtml() {
      if (!on) return [];
      const meta = (name, content) => ({ tag: 'meta', attrs: { name, content }, injectTo: 'head' });
      return [
        { tag: 'link', attrs: { rel: 'manifest', href: './manifest.json' }, injectTo: 'head' },
        meta('mobile-web-app-capable', 'yes'),
        meta('apple-mobile-web-app-capable', 'yes'),
        meta('apple-mobile-web-app-status-bar-style', 'black-translucent'),
        meta('apple-mobile-web-app-title', 'UNR Sim'),
        ...APPLE_SIZES.map((n) => ({ tag: 'link', attrs: { rel: 'apple-touch-icon', sizes: `${n}x${n}`, href: `./icons/apple-touch-icon-${n}.png` }, injectTo: 'head' })),
      ];
    },
  };
}
