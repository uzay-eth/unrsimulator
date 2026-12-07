// Safe declarative SVG diagram renderer for wave 3B CLASS mini-games.
// Uses ONLY document.createElementNS and shared/class-games.js allow-list (never innerHTML).
import { isSafeSvgShape, parseViewBox } from '../../../../shared/class-games.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ATTR_TO_SVG = Object.freeze({
  strokeWidth: 'stroke-width',
  strokeDasharray: 'stroke-dasharray',
  fontSize: 'font-size',
  fontWeight: 'font-weight',
  textAnchor: 'text-anchor',
});

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    node.setAttribute(ATTR_TO_SVG[k] || k, String(v));
  }
  return node;
}

/**
 * Render a sanitized diagram SVG with clickable numbered pin hotspots.
 * Never reads or requires answer labels; highlights selected, assigned, and wrong pins clearly.
 */
export function renderDiagramSvg({
  svgSpec,
  hotspots = [],
  selectedId = null,
  assignments = {},
  wrongIds = null,
  locked = false,
  onSelectHotspot = null,
}) {
  const vb = parseViewBox(svgSpec?.viewBox) || { x: 0, y: 0, w: 360, h: 220 };
  const svg = el('svg', {
    class: 'cg-diagram-svg',
    viewBox: `${vb.x} ${vb.y} ${vb.w} ${vb.h}`,
    width: vb.w,
    height: vb.h,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': 'Interactive course diagram',
  });
  if (svg.style) svg.style.aspectRatio = `${vb.w} / ${vb.h}`;

  const shapes = Array.isArray(svgSpec?.shapes) ? svgSpec.shapes : [];
  for (const shape of shapes) {
    if (!isSafeSvgShape(shape)) continue;
    const { tag, text, ...rest } = shape;
    const node = el(tag, rest);
    if (tag === 'text' && typeof text === 'string') {
      node.textContent = text;
    }
    svg.append(node);
  }

  const wrongSet = new Set(Array.isArray(wrongIds) ? wrongIds : []);
  const pinGroup = el('g', { class: 'cg-pins' });

  for (const hs of hotspots) {
    const isSel = hs.id === selectedId;
    const isAssigned = !!assignments[hs.id];
    const isWrong = wrongSet.has(hs.id);

    const g = el('g', {
      class: [
        'cg-pin',
        isSel ? 'is-selected' : '',
        isAssigned ? 'is-assigned' : '',
        isWrong ? 'is-wrong' : '',
        locked ? 'is-locked' : '',
      ].filter(Boolean).join(' '),
      'data-cg-pin': hs.id,
      tabindex: locked ? '-1' : '0',
      role: 'button',
      'aria-label': `Pin ${hs.n}${isAssigned ? `: ${assignments[hs.id]}` : ' (unlabeled)'}`,
    });

    if (isSel) {
      g.append(el('circle', {
        cx: hs.x,
        cy: hs.y,
        r: 18,
        fill: 'none',
        stroke: '#f6e4aa',
        strokeWidth: 2,
        opacity: 0.9,
      }));
    }

    const fill = isWrong ? '#d97706' : (isAssigned ? '#1f8a5b' : (isSel ? '#d8aa4a' : '#1d4ed8'));
    const stroke = isSel ? '#fffbeb' : '#f8fafc';
    g.append(el('circle', {
      cx: hs.x,
      cy: hs.y,
      r: 13,
      fill,
      stroke,
      strokeWidth: 2,
    }));

    const numTxt = el('text', {
      x: hs.x,
      y: hs.y + 4.5,
      fill: '#ffffff',
      fontSize: 12,
      fontWeight: 'bold',
      textAnchor: 'middle',
    });
    numTxt.textContent = String(hs.n);
    g.append(numTxt);

    if (!locked && typeof onSelectHotspot === 'function') {
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectHotspot(hs.id);
      });
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelectHotspot(hs.id);
        }
      });
    }
    pinGroup.append(g);
  }

  svg.append(pinGroup);
  return svg;
}
