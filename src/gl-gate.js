// The page's first script: a classic script of a few lines, added to index.html by the build (tools/perf/preload.mjs),
// never bundled or imported. It asks the one question that decides whether this browser can play, WebGL 2, before
// anything of the game is requested, and only then switches on the early requests the build wrote into index.html as
// inert <link data-rel="preload|modulepreload" data-href="..."> tags (the world data, the lazy chunks every visit loads
// and their stylesheets). Inert means no rel and no href: such a tag requests nothing, and the bundler's own loader does
// not take it for a hint already made. Only those two kinds are switched on, and only the attributes listed below are
// carried over. A browser without WebGL 2 is told so by src/main.js and requests none of them (issue #181).
// src/main.js reads the answer from window.__unrWebGL2 instead of asking a second time. If this file does not load,
// nothing is requested early and src/main.js asks itself, as it did before the early requests existed.
// It is loaded with `async`, so it runs as soon as it has arrived (a plain or deferred script would wait for the
// page's stylesheet). The game's module script cannot run before the document is parsed and its imports are loaded,
// which is later; should it ever be first, it sets window.__unrBooted and this file then does nothing.
(function () {
  if (window.__unrBooted) return;
  var ok = false;
  try { ok = !!document.createElement('canvas').getContext('webgl2'); } catch (e) { ok = false; }
  window.__unrWebGL2 = ok;
  if (!ok) return;
  var keep = ['as', 'crossorigin', 'type', 'media', 'integrity', 'fetchpriority'];
  var hints = document.querySelectorAll('link[data-rel][data-href]');
  for (var i = 0; i < hints.length; i++) {
    var from = hints[i], rel = from.getAttribute('data-rel');
    if (rel !== 'preload' && rel !== 'modulepreload') continue;
    var link = document.createElement('link');
    for (var j = 0; j < keep.length; j++) if (from.hasAttribute(keep[j])) link.setAttribute(keep[j], from.getAttribute(keep[j]));
    link.setAttribute('rel', rel);
    link.setAttribute('href', from.getAttribute('data-href'));
    document.head.appendChild(link); // the request starts here, with every attribute already set
  }
})();
