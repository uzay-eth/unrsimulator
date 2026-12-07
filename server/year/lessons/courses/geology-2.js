// Course pack: geology-2 Mineralogy & Field Methods (Geological Sciences & Engineering, College of Science).
// Four Reno-day sessions, three interactive mini-game steps each; all four game types appear across the course.
// Builds on geology-1 (rock cycle, Mohs hardness, half-life, Basin and Range faults) without repeating it.

const BG = { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' };
const PANEL = '#16324f';
const CYAN = '#3fa7ff';
const AMBER = '#ffd166';
const MINT = '#6bcf7f';
const ROSE = '#ff6b6b';
const INK = '#e2e8f0';
const MUTED = '#8fb3d9';
const LINE = '#3a5a80';

// Topographic contour: an ellipse traced every 10 degrees, with a V notch at the bottom where a stream crosses.
// The notch pulls the contour toward the summit, so each V points upstream.
function contour(cx, cy, rx, ry, notch) {
  const pts = [];
  for (let d = 0; d < 360; d += 10) {
    const t = (d * Math.PI) / 180;
    const off = Math.abs(d - 90);
    const x = cx + rx * Math.cos(t);
    const y = cy + ry * Math.sin(t) - (off <= 20 ? notch * (1 - off / 20) : 0);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}
const CONTOURS = [
  [180, 122.5, 140, 72.5, 14],
  [180, 111.5, 110, 53.5, 12],
  [180, 100.5, 80, 34.5, 9],
  [180, 92, 50, 18, 5],
  [180, 87, 18, 5, 0],
];

export default Object.freeze([
  {
    courseId: 'geology-2',
    session: 1,
    title: 'Cleavage, Fracture, Streak and Luster',
    skill: 'Identify minerals by how they break (cleavage or fracture), by the color of their powder (streak), and by luster.',
    brief: 'Color is the least reliable clue to a mineral, because tiny impurities change it. Field geologists lean on sturdier properties. Cleavage is breakage along flat planes of weak bonds, described by the number of planes and the angles between them; minerals without cleavage break by fracture, often in curved conchoidal shells. Streak is the color of a mineral\'s powder on unglazed porcelain, and luster describes how a surface reflects light: metallic or nonmetallic (glassy, pearly, earthy).',
    source: 'Steven Earle, Physical Geology 2e (BCcampus Open Education), Ch. 2 "Minerals" (mineral properties); Dexter Perkins, Mineralogy (open textbook, Univ. of North Dakota).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Pyrite looks brassy gold, but when you rub it on an unglazed porcelain plate it leaves a greenish-black powder. Which identification property is that powder color?',
        choices: ['Streak', 'Luster', 'Cleavage', 'Crystal habit'],
        answer: 0,
        hint: 'The test is named for the line of powder the mineral leaves behind on the plate.',
        explanation: 'Streak is the color of the powdered mineral. It is far more consistent than surface color: hematite can look silver-gray or red, yet its streak is always reddish-brown, and pyrite\'s greenish-black streak separates it from real gold, whose streak is gold-yellow.',
      },
      {
        type: 'sort',
        prompt: 'Sort each mineral by how it usually breaks: along flat cleavage planes, or by fracture with no cleavage.',
        buckets: [
          { id: 'cleave', label: 'Breaks along cleavage planes' },
          { id: 'fracture', label: 'Breaks by fracture' },
        ],
        items: [
          { id: 'muscovite', text: 'Muscovite mica (peels into thin sheets)', bucket: 'cleave' },
          { id: 'halite', text: 'Halite (rock salt)', bucket: 'cleave' },
          { id: 'calcite', text: 'Calcite', bucket: 'cleave' },
          { id: 'quartz', text: 'Quartz', bucket: 'fracture' },
          { id: 'olivine', text: 'Olivine', bucket: 'fracture' },
          { id: 'garnet', text: 'Garnet', bucket: 'fracture' },
        ],
        hint: 'Minerals with planes of weaker bonds split cleanly along them. Minerals bonded strongly in every direction, like quartz, break along curved or uneven surfaces instead.',
        explanation: 'Muscovite has one perfect cleavage, halite three at 90 degrees (cubes) and calcite three not at 90 degrees (rhombs). Quartz, olivine and garnet have no good cleavage and show conchoidal or uneven fracture.',
      },
      {
        type: 'diagram',
        prompt: 'Each sketch shows how a mineral fragment breaks. Label the four breakage patterns.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'polygon', points: '75,80 115,80 115,120 75,120', fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '75,80 95,62 135,62 115,80', fill: '#1d4a73', stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '115,80 135,62 135,102 115,120', fill: '#12304d', stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '235,78 275,78 290,118 250,118', fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'polygon', points: '235,78 255,60 295,60 275,78', fill: '#1d4a73', stroke: AMBER, strokeWidth: 2 },
            { tag: 'polygon', points: '275,78 295,60 310,100 290,118', fill: '#12304d', stroke: AMBER, strokeWidth: 2 },
            { tag: 'rect', x: 65, y: 176, width: 80, height: 6, fill: PANEL, stroke: MINT, strokeWidth: 1.5 },
            { tag: 'rect', x: 68, y: 168, width: 80, height: 6, fill: PANEL, stroke: MINT, strokeWidth: 1.5 },
            { tag: 'rect', x: 65, y: 160, width: 80, height: 6, fill: PANEL, stroke: MINT, strokeWidth: 1.5 },
            { tag: 'polygon', points: '68,154 146,154 150,140 72,147', fill: '#1d4a73', stroke: MINT, strokeWidth: 1.5 },
            { tag: 'path', d: 'M 232 188 Q 236 146 284 142 Q 318 152 306 188 Z', fill: PANEL, stroke: ROSE, strokeWidth: 2 },
            { tag: 'path', d: 'M 248 186 Q 254 160 286 158', fill: 'none', stroke: ROSE, strokeWidth: 1.5 },
            { tag: 'path', d: 'M 264 186 Q 268 172 288 171', fill: 'none', stroke: ROSE, strokeWidth: 1.5 },
            { tag: 'path', d: 'M 278 186 Q 281 180 292 180', fill: 'none', stroke: ROSE, strokeWidth: 1.5 },
          ],
        },
        hotspots: [
          { id: 'cubic', label: 'Cubic cleavage (3 planes at 90 degrees)', x: 105, y: 92 },
          { id: 'rhomb', label: 'Rhombohedral cleavage (3 planes, not 90)', x: 270, y: 95 },
          { id: 'basal', label: 'Basal cleavage (1 plane, sheets)', x: 105, y: 165 },
          { id: 'conchoidal', label: 'Conchoidal fracture (curved ridges)', x: 275, y: 170 },
        ],
        distractors: ['Prismatic cleavage (2 planes)'],
        hint: 'Count the flat faces and check their angles: square corners, slanted corners, a stack of peeling sheets, or no flat planes at all.',
        explanation: 'Halite breaks into cubes and calcite into slanted rhombs, each along three cleavage planes. Micas peel along one basal plane. Quartz and volcanic glass break in smooth, shell-like conchoidal surfaces with curved ridges.',
      },
    ],
  },
  {
    courseId: 'geology-2',
    session: 2,
    title: 'Silicate Structures and Bowen\'s Reaction Series',
    skill: 'Classify silicates by how their SiO4 tetrahedra link, and predict crystallization order from Bowen\'s reaction series.',
    brief: 'Silicate minerals make up roughly 90 percent of Earth\'s crust. All are built from the silicon-oxygen tetrahedron, one silicon atom surrounded by four oxygens, and they are classified by how tetrahedra share oxygens: isolated (olivine), single and double chains (pyroxene, amphibole), sheets (micas) and 3-D frameworks (quartz, feldspar). As magma cools, minerals crystallize in a broad sequence first worked out by N. L. Bowen in the 1920s.',
    source: 'Steven Earle, Physical Geology 2e (BCcampus), Ch. 2 "Minerals" (silicate structures) and Ch. 3 "Intrusive Igneous Rocks" (Bowen\'s series); N. L. Bowen, The Evolution of the Igneous Rocks (1928).',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each silicate mineral by how its SiO4 tetrahedra are linked.',
        buckets: [
          { id: 'isolated', label: 'Isolated tetrahedra' },
          { id: 'chainsheet', label: 'Chains or sheets' },
          { id: 'framework', label: 'Framework (3-D network)' },
        ],
        items: [
          { id: 'olivine', text: 'Olivine', bucket: 'isolated' },
          { id: 'garnet', text: 'Garnet', bucket: 'isolated' },
          { id: 'pyroxene', text: 'Pyroxene (augite)', bucket: 'chainsheet' },
          { id: 'biotite', text: 'Biotite mica', bucket: 'chainsheet' },
          { id: 'quartz', text: 'Quartz', bucket: 'framework' },
          { id: 'orthoclase', text: 'Orthoclase feldspar', bucket: 'framework' },
        ],
        hint: 'Olivine and garnet share no oxygens between tetrahedra; pyroxenes form chains and micas form sheets; in quartz and feldspar every oxygen is shared in three dimensions.',
        explanation: 'Olivine and garnet are isolated-tetrahedra silicates. Pyroxene is a single-chain silicate and biotite a sheet silicate, which is why mica peels. Quartz and feldspars are frameworks, the most strongly linked structure.',
      },
      {
        type: 'diagram',
        prompt: 'This diagram shows Bowen\'s reaction series, hottest at the top and coolest at the bottom: a discontinuous branch on the left, a continuous branch on the right, and late minerals along the bottom. Label the marked minerals.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'line', x1: 28, y1: 50, x2: 28, y2: 184, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '23,182 28,192 33,182', fill: MUTED },
            { tag: 'text', x: 28, y: 42, text: 'hot', fill: ROSE, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 28, y: 205, text: 'cool', fill: CYAN, fontSize: 10, textAnchor: 'middle' },
            { tag: 'polyline', points: '90,50 110,85 125,118 135,150', fill: 'none', stroke: AMBER, strokeWidth: 2.5 },
            { tag: 'line', x1: 270, y1: 50, x2: 225, y2: 150, stroke: MINT, strokeWidth: 6 },
            { tag: 'polyline', points: '135,150 160,190', fill: 'none', stroke: MUTED, strokeWidth: 2 },
            { tag: 'polyline', points: '225,150 160,190', fill: 'none', stroke: MUTED, strokeWidth: 2 },
            { tag: 'line', x1: 160, y1: 190, x2: 260, y2: 190, stroke: MUTED, strokeWidth: 2 },
            { tag: 'circle', cx: 90, cy: 50, r: 7, fill: '#5f9e3a', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 110, cy: 85, r: 6, fill: '#3d5a2a', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 125, cy: 118, r: 6, fill: '#2d3d2a', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 135, cy: 150, r: 7, fill: '#3a2a1a', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 270, cy: 50, r: 7, fill: '#cfd8dc', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 225, cy: 150, r: 7, fill: '#eceff1', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 160, cy: 190, r: 6, fill: '#f8bbd0', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 210, cy: 190, r: 6, fill: '#d7ccc8', stroke: INK, strokeWidth: 1 },
            { tag: 'circle', cx: 260, cy: 190, r: 7, fill: '#ffffff', stroke: INK, strokeWidth: 1 },
          ],
        },
        hotspots: [
          { id: 'olivine', label: 'Olivine', x: 90, y: 50 },
          { id: 'caplag', label: 'Calcium-rich plagioclase', x: 270, y: 50 },
          { id: 'biotite', label: 'Biotite mica', x: 135, y: 150 },
          { id: 'naplag', label: 'Sodium-rich plagioclase', x: 225, y: 150 },
          { id: 'quartz', label: 'Quartz', x: 260, y: 190 },
        ],
        distractors: ['Calcite'],
        hint: 'The left branch runs olivine, pyroxene, amphibole, biotite. On the right, plagioclase shifts from calcium-rich to sodium-rich as it cools. Potassium feldspar, muscovite and quartz come last.',
        explanation: 'Olivine and calcium-rich plagioclase crystallize first, near 1,200 degrees C. Pyroxene, amphibole and biotite follow on the left while plagioclase becomes sodium-rich on the right. Potassium feldspar, muscovite and finally quartz form from the coolest, most silica-rich melt.',
      },
      {
        type: 'quiz',
        prompt: 'Granite, which cools from silica-rich magma, is full of quartz, but basalt almost never contains it. Which explanation matches Bowen\'s reaction series?',
        choices: [
          'Quartz crystallizes last, from cool, silica-rich melt; hot, silica-poor basaltic magma crystallizes olivine, pyroxene and plagioclase instead',
          'Quartz crystallizes first, so it sinks out of every basaltic magma',
          'Basalt cools too slowly for any crystals to form',
          'Quartz can only form during metamorphism, not from magma',
        ],
        answer: 0,
        hint: 'Find quartz on the series. Which end of the temperature scale is it at, and what kind of magma is still liquid there?',
        explanation: 'Basaltic magma is hot and low in silica, so its early, high-temperature minerals use up the melt before quartz is stable. Granitic magma is cooler and silica-rich, so it reaches the bottom of the series, where potassium feldspar, muscovite and quartz crystallize.',
      },
    ],
  },
  {
    courseId: 'geology-2',
    session: 3,
    title: 'Strike, Dip and Reading Geologic Maps',
    skill: 'Read strike-and-dip symbols on a geologic map and use dip to predict how deep a tilted layer lies.',
    brief: 'Tilted rock layers are recorded with two measurements. Strike is the compass direction of a horizontal line on the layer\'s surface; dip is the angle the layer tilts below horizontal, measured at right angles to strike. On a geologic map a strike-and-dip symbol shows both: a long bar along the strike, a short tick pointing down-dip, and the dip angle in degrees. Because a dipping layer gets deeper with distance down-dip, geologists use the dip to predict where a well will hit it.',
    source: 'Steven Earle, Physical Geology 2e (BCcampus), Ch. 12 "Geological Structures" (measuring geological structures); USGS/FGDC Digital Cartographic Standard for Geologic Map Symbolization (FGDC-STD-013-2006).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A geologist records a sandstone bed as strike 040 degrees, dip 25 degrees to the southeast. Which statement is true?',
        choices: [
          'The bed tilts down toward 130 degrees (southeast), at right angles to its strike',
          'The bed tilts down toward 040 degrees, along its strike',
          'The bed stands vertical, at 90 degrees',
          'The bed tilts 40 degrees from horizontal',
        ],
        answer: 0,
        hint: 'Strike is a level line on the bed. Water poured on the bed would run straight downhill, perpendicular to that line.',
        explanation: 'Dip direction is always 90 degrees from strike, so a bed striking 040 dips toward 130 (southeast) or 310 (northwest); the note says southeast. The dip angle, 25 degrees, is the tilt below horizontal.',
      },
      {
        type: 'diagram',
        prompt: 'The top panel is a geologic map with one enlarged strike-and-dip symbol on north-south beds; the bottom strip is the legend. Label the parts of the symbol and the two legend symbols.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'rect', x: 40, y: 40, width: 70, height: 100, fill: '#14283f' },
            { tag: 'rect', x: 110, y: 40, width: 70, height: 100, fill: '#1a3350' },
            { tag: 'rect', x: 180, y: 40, width: 70, height: 100, fill: '#14283f' },
            { tag: 'rect', x: 250, y: 40, width: 70, height: 100, fill: '#1a3350' },
            { tag: 'rect', x: 40, y: 40, width: 280, height: 100, fill: 'none', stroke: LINE, strokeWidth: 1.5 },
            { tag: 'line', x1: 300, y1: 72, x2: 300, y2: 50, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '295,56 300,46 305,56', fill: MUTED },
            { tag: 'text', x: 300, y: 84, text: 'N', fill: MUTED, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 150, y1: 46, x2: 150, y2: 134, stroke: AMBER, strokeWidth: 4 },
            { tag: 'line', x1: 150, y1: 90, x2: 195, y2: 90, stroke: AMBER, strokeWidth: 4 },
            { tag: 'text', x: 225, y: 80, text: '30', fill: INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 40, y1: 148, x2: 320, y2: 148, stroke: LINE, strokeWidth: 1, strokeDasharray: '4 3' },
            { tag: 'line', x1: 72, y1: 181, x2: 108, y2: 155, stroke: AMBER, strokeWidth: 3 },
            { tag: 'line', x1: 84.7, y1: 160.7, x2: 95.3, y2: 175.3, stroke: AMBER, strokeWidth: 3 },
            { tag: 'circle', cx: 270, cy: 168, r: 9, fill: 'none', stroke: AMBER, strokeWidth: 2.5 },
            { tag: 'line', x1: 258, y1: 168, x2: 282, y2: 168, stroke: AMBER, strokeWidth: 2.5 },
            { tag: 'line', x1: 270, y1: 156, x2: 270, y2: 180, stroke: AMBER, strokeWidth: 2.5 },
          ],
        },
        hotspots: [
          { id: 'strike', label: 'Strike line', x: 150, y: 55 },
          { id: 'tick', label: 'Dip tick (points down-dip)', x: 180, y: 90 },
          { id: 'angle', label: 'Dip angle in degrees', x: 255, y: 75 },
          { id: 'vertical', label: 'Vertical beds', x: 90, y: 168 },
          { id: 'horizontal', label: 'Horizontal beds', x: 270, y: 168 },
        ],
        distractors: ['Fault trace'],
        hint: 'The long bar follows the layers\' edges on the map; the short tick shows which way they tilt down; the number is how steeply. A bar crossed on both sides means no tilt to either side; a cross in a circle means no tilt at all.',
        explanation: 'The symbol reads strike north-south (000), dip 30 degrees east. In the legend, a strike bar with a cross-bar through both sides marks vertical beds, and a cross in a circle marks horizontal beds, which have no strike.',
      },
      {
        type: 'sim',
        prompt: 'A sandstone bed crops out at the surface and dips 30 degrees to the east. On flat ground, how far east of the outcrop (measured at right angles to strike) should you drill so the vertical well meets the bed between 195 and 205 m deep?',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'depth', label: 'Depth to the bed', unit: 'm', bias: 0, weights: { distance: 0.5774 }, decimals: 1, gaugeMax: 350 },
          ],
        },
        goalText: 'Move the drill site down-dip until the predicted depth to the bed is 195-205 m (depth = distance x tan 30 degrees).',
        controls: [
          { id: 'distance', label: 'Distance down-dip from outcrop (m)', min: 0, max: 600, step: 10, initial: 0 },
        ],
        check: { depth: { min: 195, max: 205 } },
        solution: { distance: 340 },
        hint: 'The bed, the ground and the well form a right triangle: depth = horizontal distance x tan(dip). tan 30 degrees is about 0.577, so try 200 / 0.577.',
        explanation: '200 / 0.577 is about 346 m, so 340 m (196 m deep) or 350 m (202 m deep) both work. A steeper dip would put the bed deeper at the same distance.',
      },
    ],
  },
  {
    courseId: 'geology-2',
    session: 4,
    title: 'Topographic Contours and Field Pacing',
    skill: 'Read contour spacing, hilltops and stream valleys on a topographic map, and measure distance by pacing.',
    brief: 'Topographic maps draw contour lines, lines of equal elevation, a fixed contour interval apart. Closely spaced contours mean steep ground, wide spacing means gentle ground, the smallest closed contour marks a hilltop, and where a contour crosses a stream it bends into a V that points upstream. In the field, geologists measure distance by pacing: counting paces (one pace is two steps) and multiplying by a stride length calibrated over a known distance.',
    source: 'USGS, "Topographic Map Symbols" and "Topographic Maps" (usgs.gov); Robert R. Compton, Geology in the Field (Wiley, 1985), on pacing and traverse methods.',
    steps: [
      {
        type: 'quiz',
        prompt: 'On a topographic map, two thick index contours are labeled 1,500 m and 1,600 m, and four thinner contours are evenly spaced between them. What is the contour interval?',
        choices: ['20 m', '25 m', '100 m', '4 m'],
        answer: 0,
        hint: 'Count the gaps, not the lines: from 1,500 to 1,600 m, how many equal steps do six lines in a row create?',
        explanation: 'Six lines in a row (two index plus four intermediate) create five equal gaps, so 100 m / 5 = 20 m. Counting four gaps instead gives the common wrong answer of 25 m.',
      },
      {
        type: 'diagram',
        prompt: 'This topographic map shows a hill with a stream running south from it. Label the hilltop, the steepest slope, a gentle slope, and the stream valley where the contours bend.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            ...CONTOURS.map(([cx, cy, rx, ry, notch], i) => ({
              tag: 'polygon', points: contour(cx, cy, rx, ry, notch), fill: 'none',
              stroke: i === 0 ? '#c8a165' : '#a07c4a', strokeWidth: i === 0 ? 2 : 1.5,
            })),
            { tag: 'path', d: 'M 180 110 L 180 215', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            { tag: 'line', x1: 330, y1: 70, x2: 330, y2: 48, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '325,54 330,44 335,54', fill: MUTED },
            { tag: 'text', x: 330, y: 84, text: 'N', fill: MUTED, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'top', label: 'Hilltop', x: 180, y: 87 },
          { id: 'steep', label: 'Steep slope', x: 240, y: 70 },
          { id: 'gentle', label: 'Gentle slope', x: 110, y: 135 },
          { id: 'valley', label: 'Stream valley (Vs point upstream)', x: 180, y: 168 },
        ],
        distractors: ['Closed depression'],
        hint: 'Find the smallest closed loop first. Then compare how tightly the lines are packed on the north and south sides, and look where the blue stream crosses the lines.',
        explanation: 'The smallest closed contour is the hilltop. On the north side the contours crowd together (steep); to the south they spread out (gentle). Where the stream cuts down, each contour bends into a V that points uphill, toward the stream\'s source.',
      },
      {
        type: 'sim',
        prompt: 'You calibrated your pace on a measured 100 m course: one pace (two steps) covers 1.5 m. Count paces along a 750 m traverse until the paced distance reaches the end marker.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'distance', label: 'Distance paced', unit: 'm', bias: 0, weights: { paces: 1.5 }, decimals: 0, gaugeMax: 1500 },
          ],
        },
        goalText: 'Set the pace count so the paced distance reads 735-765 m, within 2 percent of the 750 m traverse.',
        controls: [
          { id: 'paces', label: 'Paces counted (1 pace = 2 steps)', min: 0, max: 1000, step: 10, initial: 0 },
        ],
        check: { distance: { min: 735, max: 765 } },
        solution: { paces: 500 },
        hint: 'Distance = paces x 1.5 m, so divide the traverse length by your calibrated pace length.',
        explanation: '750 m / 1.5 m per pace = 500 paces; 490 or 510 also lands within 2 percent. Calibrating on a known distance first, and re-pacing on steep or rough ground, keeps pacing errors to a few percent.',
      },
    ],
  },
]);
