// Course geology-1 "Earth Sciences Foundations" (Geological Sciences & Engineering, College of Science).
// Four interactive intro-college lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const AMBER = '#f5b942';
const ROSE = '#fb7185';
const CYAN = '#4fc3f7';

export default Object.freeze([
  {
    courseId: 'geology-1',
    session: 1,
    title: 'The Rock Cycle: Igneous, Sedimentary, Metamorphic',
    skill: 'Classify rocks into the three families by how they form, and name the processes that turn one rock type into another.',
    brief: 'Geologists group rocks by how they formed. Igneous rocks crystallize from molten magma or lava. Sedimentary rocks form when fragments of older rock (or shells and minerals from water) are laid down, buried, compacted and cemented. Metamorphic rocks are existing rocks changed by heat and pressure without fully melting. Over millions of years any rock can become any other, a loop called the rock cycle. The Sierra Nevada west of Reno is built largely of granitic igneous rock.',
    source: 'OpenGeology, An Introduction to Geology (Johnson, Affolter, Inkenbrandt & Mosher), chapters on igneous, sedimentary and metamorphic rocks.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each rock into the family that describes how it formed.',
        buckets: [
          { id: 'ign', label: 'Igneous' },
          { id: 'sed', label: 'Sedimentary' },
          { id: 'met', label: 'Metamorphic' },
        ],
        items: [
          { id: 'granite', text: 'Granite, like the Sierra Nevada\'s', bucket: 'ign' },
          { id: 'basalt', text: 'Basalt from a cooled lava flow', bucket: 'ign' },
          { id: 'sandstone', text: 'Sandstone of cemented sand grains', bucket: 'sed' },
          { id: 'limestone', text: 'Limestone built from shell fragments', bucket: 'sed' },
          { id: 'marble', text: 'Marble (recrystallized limestone)', bucket: 'met' },
          { id: 'slate', text: 'Slate (shale squeezed by pressure)', bucket: 'met' },
        ],
        hint: 'Ask how each rock began: from melt, from pieces laid down in layers, or as an older rock that was changed while still solid.',
        explanation: 'Granite and basalt crystallized from melt (igneous). Sandstone and limestone are made of deposited grains or shells (sedimentary). Marble and slate are limestone and shale transformed by heat and pressure (metamorphic).',
      },
      {
        type: 'quiz',
        prompt: 'The granitic rocks of the Sierra Nevada have large, interlocking crystals you can see with your eye. What does that crystal size tell you about how they formed?',
        choices: [
          'Lava cooled within hours on the surface.',
          'Sand grains were glued together by minerals in groundwater.',
          'Magma cooled slowly, deep underground.',
          'A meteorite impact melted and instantly refroze the rock.',
        ],
        answer: 2,
        hint: 'Crystals need time to grow. Think about where melted rock would lose its heat slowly.',
        explanation: 'Large crystals mean slow cooling. The Sierra Nevada granites are intrusive (plutonic) rocks: magma crystallized kilometers below the surface over a long time, and uplift and erosion later exposed them. Lava that cools fast at the surface forms tiny crystals or glass instead.',
      },
      {
        type: 'diagram',
        prompt: 'This rock cycle shows four rock materials joined by arrows. Label each numbered arrow with the process that drives that change.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Boxes
            { tag: 'rect', x: 20, y: 28, width: 100, height: 40, rx: 8, fill: '#7f1d1d', stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 70, y: 53, text: 'Magma', fill: INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'rect', x: 240, y: 28, width: 100, height: 40, rx: 8, fill: '#3f3f46', stroke: '#d4d4d8', strokeWidth: 2 },
            { tag: 'text', x: 290, y: 53, text: 'Igneous', fill: INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'rect', x: 240, y: 168, width: 100, height: 40, rx: 8, fill: '#713f12', stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 290, y: 193, text: 'Sedimentary', fill: INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'rect', x: 20, y: 168, width: 100, height: 40, rx: 8, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 70, y: 193, text: 'Metamorphic', fill: INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            // Arrows (clockwise): Magma -> Igneous -> Sedimentary -> Metamorphic -> Magma
            { tag: 'line', x1: 124, y1: 48, x2: 226, y2: 48, stroke: INK, strokeWidth: 3 },
            { tag: 'polygon', points: '236,48 224,41 224,55', fill: INK },
            { tag: 'line', x1: 290, y1: 72, x2: 290, y2: 154, stroke: INK, strokeWidth: 3 },
            { tag: 'polygon', points: '290,164 283,152 297,152', fill: INK },
            { tag: 'line', x1: 236, y1: 188, x2: 134, y2: 188, stroke: INK, strokeWidth: 3 },
            { tag: 'polygon', points: '124,188 136,181 136,195', fill: INK },
            { tag: 'line', x1: 70, y1: 164, x2: 70, y2: 82, stroke: INK, strokeWidth: 3 },
            { tag: 'polygon', points: '70,72 63,84 77,84', fill: INK },
            { tag: 'text', x: 180, y: 122, text: 'ROCK CYCLE', fill: MUTED, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'cool', x: 180, y: 48, label: 'Cooling and crystallization' },
          { id: 'weather', x: 290, y: 118, label: 'Weathering, deposition, cementation' },
          { id: 'heat', x: 180, y: 188, label: 'Heat and pressure (no melting)' },
          { id: 'melt', x: 70, y: 118, label: 'Melting' },
        ],
        distractors: ['Photosynthesis', 'Magnetic reversal'],
        hint: 'Follow the arrow directions. To make igneous rock you need melt to solidify; to make sedimentary rock you need pieces of older rock; to return to magma you need very high temperature.',
        explanation: 'Magma cools and crystallizes into igneous rock; weathering breaks rock into sediment that is deposited, compacted and cemented into sedimentary rock; burial heat and pressure change it into metamorphic rock; and enough heat melts it back into magma. Shortcuts exist too: any rock can be weathered, metamorphosed or melted.',
      },
    ],
  },
  {
    courseId: 'geology-1',
    session: 2,
    title: 'What Makes a Mineral? Hardness and Nevada Gold',
    skill: 'Apply the five-part definition of a mineral and use the Mohs hardness scale to narrow down an unknown mineral.',
    brief: 'A mineral is a naturally occurring, inorganic solid with an ordered crystal structure and a definite chemical composition. Rocks are made of minerals. To identify minerals in a lab or in the field, geologists test properties such as hardness on the Mohs scale, from 1 (talc) to 10 (diamond): a harder mineral scratches a softer one. Nevada is the leading gold-producing state in the U.S., and much of that gold comes from an unusual kind of deposit.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Minerals" (definition, Mohs hardness); USGS Mineral Commodity Summaries: Gold; Nevada Bureau of Mines and Geology.',
    steps: [
      {
        type: 'quiz',
        prompt: 'An unknown mineral scratches window glass (hardness about 5.5) but cannot scratch quartz (hardness 7). Which mineral is it most likely to be?',
        choices: ['Gypsum (2)', 'Orthoclase feldspar (6)', 'Topaz (8)', 'Diamond (10)'],
        answer: 1,
        hint: 'A mineral can only scratch materials softer than itself. Find the hardness that is above glass but below quartz.',
        explanation: 'Scratching glass means hardness above about 5.5; failing to scratch quartz means below 7. Orthoclase feldspar, at 6, fits. Gypsum is too soft to scratch glass, while topaz and diamond would both scratch quartz.',
      },
      {
        type: 'sort',
        prompt: 'Use the definition (natural, inorganic, solid, crystalline, definite composition) to sort each material.',
        buckets: [
          { id: 'min', label: 'Mineral' },
          { id: 'not', label: 'Not a mineral' },
        ],
        items: [
          { id: 'quartz', text: 'Quartz (SiO2)', bucket: 'min' },
          { id: 'halite', text: 'Halite (rock salt, NaCl)', bucket: 'min' },
          { id: 'gold', text: 'Native gold', bucket: 'min' },
          { id: 'glass', text: 'Window glass', bucket: 'not' },
          { id: 'coal', text: 'Coal', bucket: 'not' },
          { id: 'steel', text: 'Steel', bucket: 'not' },
        ],
        hint: 'Check each material against every part of the definition. Ask whether it is made by people, made of plant remains, or lacks an orderly atomic structure.',
        explanation: 'Quartz, halite and native gold meet every test. Window glass is man-made and amorphous (no crystal lattice), coal is a rock made of altered plant remains (organic), and steel is a manufactured alloy.',
      },
      {
        type: 'quiz',
        prompt: 'Much of Nevada\'s gold comes from "Carlin-type" deposits, named after the Carlin Trend in the northern part of the state. How does the gold usually occur in these deposits?',
        choices: [
          'As large nuggets washed into streambeds',
          'As thick veins cutting through Sierra Nevada granite',
          'As gold dissolved in the waters of Great Basin lakes',
          'As microscopic grains spread through sedimentary rock',
        ],
        answer: 3,
        hint: 'These deposits went unnoticed by prospectors for about a century, because you cannot see the gold in the rock.',
        explanation: 'Carlin-type deposits hold gold as microscopic, often "invisible," particles disseminated through altered sedimentary rocks. Recovering it takes large-scale mining and chemical processing, not gold pans. These deposits help make Nevada the top gold-producing U.S. state.',
      },
    ],
  },
  {
    courseId: 'geology-1',
    session: 3,
    title: 'Radiometric Dating and Half-Life',
    skill: 'Use half-life to find the age of a sample from the fraction of parent isotope remaining, and match dating methods to materials.',
    brief: 'Radioactive parent isotopes decay into daughter products at a steady, known rate. The half-life is the time for half of the parent atoms to decay. After one half-life 50% remains, after two 25%, after three 12.5%. By measuring how much parent is left (or the daughter-to-parent ratio), geologists calculate absolute ages. Carbon-14, with a half-life of about 5,730 years, dates once-living material; slower clocks such as potassium-argon and uranium-lead date rocks millions to billions of years old.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Geologic Time" (radiometric dating); USGS, "Geologic Time: Radiometric Time Scale".',
    steps: [
      {
        type: 'quiz',
        prompt: 'A sample starts with a certain amount of a radioactive parent isotope. After three half-lives, what fraction of the original parent remains?',
        choices: ['1/3', '1/6', '1/8', 'None of it'],
        answer: 2,
        hint: 'Halve the amount once for each half-life: start at 1, then halve, halve again, and halve a third time.',
        explanation: 'Each half-life halves what is left: 1 to 1/2 to 1/4 to 1/8. So 12.5% of the parent remains after three half-lives. Decay never reaches exactly zero in a few steps; it keeps halving.',
      },
      {
        type: 'sim',
        prompt: 'Charcoal from an ancient campfire in a Great Basin cave now holds 25% of the carbon-14 it had when the wood was alive. Carbon-14 has a half-life of 5,730 years. Slide the elapsed time to date the charcoal.',
        formula: 'decay',
        params: {
          initial: 100,
          halfLife: 5730,
          unit: '%',
          parentLabel: 'Carbon-14 remaining',
          daughterLabel: 'Carbon-14 decayed to nitrogen-14',
        },
        goalText: 'Find the age at which the carbon-14 remaining drops to 25% of the original amount.',
        controls: [
          { id: 'elapsed', label: 'Years since the tree died', min: 0, max: 22920, step: 30, initial: 0, unit: 'years' },
        ],
        check: { remaining: { min: 24.5, max: 25.5 } },
        solution: { elapsed: 11460 },
        hint: 'Count the half-lives first: how many times must 100% be halved to reach 25%? Then multiply by the length of one half-life.',
        explanation: '100% to 50% to 25% is two half-lives, so the age is 2 x 5,730 = 11,460 years. At that point the daughter-to-parent ratio is 3:1, because 75% has decayed and 25% remains.',
      },
      {
        type: 'sort',
        prompt: 'Each dating method works on particular materials and time spans. Match each sample to the method a lab would use.',
        buckets: [
          { id: 'c14', label: 'Carbon-14 (organic, under ~50,000 yr)' },
          { id: 'kar', label: 'Potassium-argon or argon-argon' },
          { id: 'upb', label: 'Uranium-lead in zircon' },
        ],
        items: [
          { id: 'charcoal', text: 'Charcoal from a cave hearth', bucket: 'c14' },
          { id: 'bone', text: 'Bone from a 10,000-year-old animal', bucket: 'c14' },
          { id: 'ash', text: 'A volcanic ash layer millions of years old', bucket: 'kar' },
          { id: 'basalt', text: 'A basalt lava flow', bucket: 'kar' },
          { id: 'zircon', text: 'Zircon crystals in Sierra Nevada granite', bucket: 'upb' },
          { id: 'ancient', text: 'A 2-billion-year-old zircon grain', bucket: 'upb' },
        ],
        hint: 'Carbon-14 only exists in things that were once alive, and it is nearly gone after about ten half-lives. Volcanic rocks contain potassium; zircon crystals lock in uranium when they form.',
        explanation: 'Carbon-14 dates once-living material up to roughly 50,000 years. Potassium-bearing volcanic rocks such as ash beds and lava flows are dated by potassium-argon or argon-argon. Zircon traps uranium but rejects lead as it crystallizes, making uranium-lead the standard clock for granites and very old grains.',
      },
    ],
  },
  {
    courseId: 'geology-1',
    session: 4,
    title: 'Basin and Range: Faults and Nevada\'s Landscape',
    skill: 'Explain how crustal stretching creates normal faults and the alternating horst (range) and graben (basin) landscape of Nevada.',
    brief: 'Across Nevada, long mountain ranges alternate with flat valleys. This Basin and Range landscape forms because the crust here is being stretched apart. Stretching breaks the crust along normal faults, where the block above the fault (the hanging wall) slides down. Uplifted blocks become ranges (horsts) and dropped blocks become basins (grabens) that fill with sediment. Reno\'s valley, the Truckee Meadows, is a fault-bounded basin at the western edge of the province, and Nevada is among the most seismically active U.S. states.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Crustal Deformation and Earthquakes"; USGS Earthquake Hazards Program; Nevada Bureau of Mines and Geology.',
    steps: [
      {
        type: 'quiz',
        prompt: 'What kind of stress built the alternating ranges and valleys of the Basin and Range?',
        choices: [
          'Tension: the crust is being stretched and pulled apart',
          'Compression: two plates are colliding head-on',
          'Shear along one single transform fault',
          'Erosion by glaciers, with no faulting involved',
        ],
        answer: 0,
        hint: 'GPS measurements show the Sierra Nevada and the Colorado Plateau slowly moving farther apart. What does that do to the crust between them?',
        explanation: 'The Basin and Range is a region of crustal extension (tension). As the crust stretches, it breaks into blocks along normal faults; some blocks drop to form basins while others stand high as ranges.',
      },
      {
        type: 'diagram',
        prompt: 'This cross-section shows crust being stretched. A red marker layer has been offset by faulting. Label the numbered features.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Blocks
            { tag: 'polygon', points: '20,70 100,70 150,200 20,200', fill: '#57534e', stroke: '#a8a29e', strokeWidth: 1.5 },
            { tag: 'polygon', points: '119.2,120 240.8,120 210,200 150,200', fill: '#6b6560', stroke: '#a8a29e', strokeWidth: 1.5 },
            // Basin-fill sediment on top of the dropped block
            { tag: 'polygon', points: '111.5,100 248.5,100 240.8,120 119.2,120', fill: '#a16207', stroke: AMBER, strokeWidth: 1.5 },
            { tag: 'polygon', points: '260,70 340,70 340,200 210,200', fill: '#57534e', stroke: '#a8a29e', strokeWidth: 1.5 },
            // Offset marker layer
            { tag: 'polygon', points: '20,100 111.5,100 115.4,110 20,110', fill: '#b91c1c' },
            { tag: 'polygon', points: '130.8,150 229.2,150 225.4,160 134.6,160', fill: '#b91c1c' },
            { tag: 'polygon', points: '248.5,100 340,100 340,110 244.6,110', fill: '#b91c1c' },
            // Fault planes
            { tag: 'line', x1: 100, y1: 70, x2: 150, y2: 200, stroke: ROSE, strokeWidth: 3, strokeDasharray: '7,4' },
            { tag: 'line', x1: 260, y1: 70, x2: 210, y2: 200, stroke: ROSE, strokeWidth: 3, strokeDasharray: '7,4' },
            // Extension arrows
            { tag: 'line', x1: 60, y1: 42, x2: 30, y2: 42, stroke: CYAN, strokeWidth: 3 },
            { tag: 'polygon', points: '20,42 32,35 32,49', fill: CYAN },
            { tag: 'line', x1: 300, y1: 42, x2: 330, y2: 42, stroke: CYAN, strokeWidth: 3 },
            { tag: 'polygon', points: '340,42 328,35 328,49', fill: CYAN },
            { tag: 'text', x: 180, y: 214, text: 'Cross-section, not to scale', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'horst', x: 55, y: 150, label: 'Horst (uplifted range block)' },
          { id: 'graben', x: 180, y: 138, label: 'Graben (down-dropped basin)' },
          { id: 'fault', x: 250, y: 96, label: 'Normal fault' },
          { id: 'ext', x: 316, y: 42, label: 'Extension (crust pulled apart)' },
        ],
        distractors: ['Thrust fault', 'Anticline fold'],
        hint: 'Compare the height of the red layer in each block: which block moved down relative to its neighbors? The dashed lines are where blocks slipped past each other.',
        explanation: 'The arrows show the crust being pulled apart. The middle block slid down along two normal faults, dropping the red layer, so it is a graben that fills with sediment; the higher blocks on either side are horsts that form ranges.',
      },
      {
        type: 'sort',
        prompt: 'Sort each description by the type of fault it describes.',
        buckets: [
          { id: 'normal', label: 'Normal fault (tension)' },
          { id: 'reverse', label: 'Reverse or thrust fault (compression)' },
          { id: 'strike', label: 'Strike-slip fault (shear)' },
        ],
        items: [
          { id: 'hwdown', text: 'Hanging wall slides down relative to the footwall', bucket: 'normal' },
          { id: 'bnr', text: 'Faults bounding Nevada\'s ranges and basins', bucket: 'normal' },
          { id: 'hwup', text: 'Hanging wall is pushed up over the footwall', bucket: 'reverse' },
          { id: 'squeeze', text: 'Forms where the crust is squeezed and shortened', bucket: 'reverse' },
          { id: 'side', text: 'Blocks slide past each other horizontally', bucket: 'strike' },
          { id: 'sanandreas', text: 'California\'s San Andreas Fault', bucket: 'strike' },
        ],
        hint: 'Match the motion to the stress: pulling apart lets a block drop, squeezing shoves a block up, and side-by-side shear moves blocks horizontally.',
        explanation: 'Normal faults (hanging wall down) form under tension, as in the Basin and Range. Reverse and thrust faults (hanging wall up) form under compression. Strike-slip faults, like the San Andreas, move blocks sideways.',
      },
    ],
  },
]);
