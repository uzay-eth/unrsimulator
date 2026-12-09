// The conversation box's portrait: a flat bust drawn from the same colours as the person's body, so the box shows who
// is speaking even where the box covers them (a phone). Inline SVG; nothing is downloaded.
const SVG = 'http://www.w3.org/2000/svg';
const hex = (n) => `#${(Number(n) >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
const sv = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

/** A flat bust for the head of the box: skin, hair by style, hat, shoulders in the top's colour, on the role's tint. */
export function portrait(look = {}, tint = '#1c2a40') {
  const s = sv('svg', { viewBox: '0 0 64 64', class: 'npcdlg-portrait-svg', 'aria-hidden': 'true' });
  const skin = hex(look.skin ?? 0xd9a882), hair = hex(look.hair ?? 0x2c1e16), top = hex(look.top ?? 0x1e3a5f), style = look.hairStyle || 'short';
  s.append(sv('rect', { x: 0, y: 0, width: 64, height: 64, fill: tint }));
  if (style === 'long') s.append(sv('path', { d: 'M17 28 Q16 12 32 11 Q48 12 47 28 L48 50 L16 50 Z', fill: hair }));
  if (style === 'ponytail') s.append(sv('path', { d: 'M44 20 Q54 24 50 42 Q46 36 44 30 Z', fill: hair }));
  if (style === 'bun') s.append(sv('circle', { cx: 32, cy: 9.5, r: 6, fill: hair }));
  s.append(sv('path', { d: 'M8 64 Q8 46 22 43 L42 43 Q56 46 56 64 Z', fill: top }));
  s.append(sv('path', { d: 'M26 43 L32 50 L38 43 Z', fill: skin }));
  s.append(sv('rect', { x: 27, y: 35, width: 10, height: 9, fill: skin }));
  s.append(sv('ellipse', { cx: 32, cy: 26, rx: 12.5, ry: 14, fill: skin }));
  if (style === 'curly') { for (const [cx, cy] of [[21, 17], [27, 12], [34, 11], [41, 14], [45, 20], [19, 24]]) s.append(sv('circle', { cx, cy, r: 5.6, fill: hair })); }
  else if (style !== 'none') s.append(sv('path', { d: 'M19 25 Q18 11 32 11 Q46 11 45 25 Q41 17 32 17 Q23 17 19 25 Z', fill: hair }));
  if (look.hat === 'beanie') { s.append(sv('path', { d: 'M18.5 22 Q19 8 32 8 Q45 8 45.5 22 Z', fill: top })); s.append(sv('rect', { x: 17.5, y: 19, width: 29, height: 5, rx: 2, fill: '#f3ead6' })); s.append(sv('circle', { cx: 32, cy: 7, r: 3.2, fill: '#f3ead6' })); }
  if (look.hat === 'cap') { s.append(sv('path', { d: 'M19 21 Q20 9 32 9 Q44 9 45 21 Z', fill: top })); s.append(sv('rect', { x: 30, y: 19, width: 20, height: 3.4, rx: 1.7, fill: top })); }
  s.append(sv('circle', { cx: 27.5, cy: 27, r: 1.4, fill: '#1b1b22' })); s.append(sv('circle', { cx: 36.5, cy: 27, r: 1.4, fill: '#1b1b22' }));
  s.append(sv('path', { d: 'M28.5 33 Q32 35.5 35.5 33', stroke: '#7a4a3a', 'stroke-width': 1.3, fill: 'none', 'stroke-linecap': 'round' }));
  return s;
}
