// Course geology-6 "GEOL 333 · Structural Geology & Tectonics" (Geological Sciences & Engineering).
// Four interactive upper-division lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const AMBER = '#f5b942';
const ROSE = '#fb7185';
const CYAN = '#4fc3f7';
const EMERALD = '#34d399';
const VIOLET = '#a78bfa';

export default Object.freeze([
  {
    courseId: 'geology-6',
    session: 1,
    title: 'Stress, Strain & Brittle vs. Ductile Deformation',
    skill: 'Relate differential stress, depth, temperature, and strain rate to elastic, brittle, and ductile deformation regimes in continental crust.',
    brief: 'Tectonic forces apply stress (force per unit area) to rocks, and rocks respond by changing shape or volume—called strain. At shallow crustal depths where rocks are cool and confining pressure is low, strong differential stress breaks rock suddenly along fractures and faults (brittle deformation). Deeper down, elevated temperature and high confining pressure suppress cracking and allow mineral crystals to recrystallize and flow slowly without breaking (ductile deformation). In quartz-rich continental crust, the brittle–ductile transition typically sits near 300 °C, around 10–15 km depth.',
    source: 'Fossen, Structural Geology (open educational companion resources); OpenGeology, An Introduction to Geology, chapter "Crustal Deformation"; Earle, Physical Geology (BCcampus), chapter 12.',
    steps: [
      {
        type: 'sort',
        prompt: 'Classify each geologic condition or rock texture by whether it characterizes brittle or ductile deformation.',
        buckets: [
          { id: 'brittle', label: 'Brittle Regime (Fracturing)' },
          { id: 'ductile', label: 'Ductile Regime (Crystal Flow)' },
        ],
        items: [
          { id: 'shallow', text: 'Cool upper crust at 2–5 km depth under low confining pressure', bucket: 'brittle' },
          { id: 'fastrate', text: 'Rapid strain rate during sudden seismic rupture', bucket: 'brittle' },
          { id: 'breccia', text: 'Angular fault breccia and pulverized gouge along a slip plane', bucket: 'brittle' },
          { id: 'hotdeep', text: 'Mid-crustal temperatures above 350 °C and high confining pressure', bucket: 'ductile' },
          { id: 'slowrate', text: 'Very slow tectonic strain acting over millions of years', bucket: 'ductile' },
          { id: 'mylonite', text: 'Fine-grained foliated mylonite with stretched quartz ribbons', bucket: 'ductile' },
        ],
        hint: 'Think about what makes a candy bar snap versus bend: cold and fast causes snapping (brittle), while warm, squeezed, and slow allows bending (ductile).',
        explanation: 'Low temperature, low confining pressure, and rapid strain favor brittle fracturing and fault breccias. High temperature, high confining pressure, and slow strain rates allow mineral lattices to deform plastically into folds and mylonites.',
      },
      {
        type: 'quiz',
        prompt: 'How does increasing confining pressure (burial load from overlying rock) affect the way a solid sandstone deforms under tectonic compression?',
        choices: [
          'It opens microcracks more easily, lowering the rock\'s fracture strength',
          'It clamps cracks shut, raising fracture strength and promoting ductile flow instead of sudden breaking',
          'It immediately melts the sandstone at 2 km depth regardless of temperature',
          'It turns compressional stress into tensional stress automatically',
        ],
        answer: 1,
        hint: 'Imagine squeezing a rock tightly from all directions before pushing harder on two sides—is it easier or harder for a crack to open?',
        explanation: 'High confining pressure resists dilation and clamps microscopic fractures closed, increasing the differential stress needed for brittle rupture. Paired with rising temperature at depth, this shifts rock behavior from brittle faulting to ductile flow.',
      },
      {
        type: 'sim',
        prompt: 'In typical quartz-rich Basin and Range crust (surface 15 °C, geothermal gradient 25 °C/km, lithostatic gradient 27 MPa/km), adjust burial depth to locate the brittle–ductile transition where temperature reaches 300–340 °C and confining pressure lies between 300 and 360 MPa.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'tempC', label: 'Crustal Temperature', bias: 15, weights: { depthKm: 25 }, unit: '°C', decimals: 0, gaugeMax: 650 },
            { id: 'pressureMpa', label: 'Confining Pressure', bias: 0, weights: { depthKm: 27 }, unit: 'MPa', decimals: 0, gaugeMax: 700 },
          ],
        },
        goalText: 'Set crustal depth so temperature is 300–340 °C and confining pressure is 300–360 MPa.',
        controls: [
          { id: 'depthKm', label: 'Crustal depth', min: 0, max: 25, step: 1, initial: 2, unit: 'km' },
        ],
        check: {
          tempC: { min: 300, max: 340 },
          pressureMpa: { min: 300, max: 360 },
        },
        solution: { depthKm: 12 },
        hint: 'Solve 15 + 25 * depth >= 300 °C and 27 * depth >= 300 MPa. Both conditions meet near 12 km.',
        explanation: 'At 12 km depth, temperature reaches 315 °C and lithostatic pressure reaches 324 MPa—right at the onset of quartz crystal plasticity. Most Nevada crustal earthquakes nucleate above this brittle–ductile transition.',
      },
    ],
  },
  {
    courseId: 'geology-6',
    session: 2,
    title: 'Folds: Anticlines, Synclines, Plunge & Foliation',
    skill: 'Identify fold anatomy and age patterns in cross-section and map view, including plunging folds and axial-planar foliation.',
    brief: 'When layered sedimentary or metamorphic rocks shorten ductilely, they bend into folds. An anticline arches upward so its limbs dip away from the hinge and erosion exposes the oldest strata along the core; a syncline bends downward so its limbs dip inward and the youngest strata sit in the center. The axial plane connects the hinge lines of successive folded beds, and metamorphic compression often aligns platy minerals parallel to that plane as axial-planar foliation. When a fold axis tilts into the ground (a plunging fold), erosion carves V- or U-shaped outcrop patterns on geologic maps.',
    source: 'Earle, Physical Geology (BCcampus), chapter 12 "Geological Structures"; OpenGeology, An Introduction to Geology, chapter "Crustal Deformation".',
    steps: [
      {
        type: 'diagram',
        prompt: 'This eroded cross-section shows three folded sedimentary beds (oldest red at bottom, youngest gold on top). Label each numbered structural feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Folded bottom unit (oldest - dark rose/red)
            { tag: 'path', d: 'M 24 186 Q 110 72 182 142 Q 254 212 336 122 L 336 194 L 24 194 Z', fill: '#7f1d1d', stroke: ROSE, strokeWidth: 1.5 },
            // Middle folded unit (slate blue)
            { tag: 'path', d: 'M 24 146 Q 110 34 182 104 Q 254 174 336 86 L 336 122 Q 254 212 182 142 Q 110 72 24 186 Z', fill: '#1e3a5f', stroke: CYAN, strokeWidth: 1.5 },
            // Upper folded unit (youngest - amber)
            { tag: 'path', d: 'M 24 114 Q 110 2 182 72 Q 254 142 336 54 L 336 86 Q 254 174 182 104 Q 110 34 24 146 Z', fill: '#92400e', stroke: AMBER, strokeWidth: 1.5 },
            // Mask above erosion surface at y=72 to show eroded flat top
            { tag: 'rect', x: 20, y: 24, width: 320, height: 48, fill: BG },
            // Erosion surface line
            { tag: 'line', x1: 24, y1: 72, x2: 336, y2: 72, stroke: INK, strokeWidth: 2 },
            // Dashed axial planes
            { tag: 'line', x1: 110, y1: 58, x2: 110, y2: 192, stroke: EMERALD, strokeWidth: 2.5, strokeDasharray: '6,4' },
            { tag: 'line', x1: 255, y1: 58, x2: 255, y2: 192, stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '5,4' },
            // Top & bottom labels far from hotspots
            { tag: 'text', x: 180, y: 18, text: 'Eroded Folded Strata (Cross-Section)', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Red = Oldest Layer   |   Blue = Middle   |   Gold = Youngest', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'anticline', x: 110, y: 98, label: 'Anticline core (oldest strata)' },
          { id: 'axial', x: 110, y: 162, label: 'Axial plane' },
          { id: 'limb', x: 182, y: 118, label: 'Fold limb' },
          { id: 'syncline', x: 255, y: 98, label: 'Syncline trough (youngest strata)' },
        ],
        distractors: ['Normal fault scarp', 'Subduction trench'],
        hint: 'Look at which beds arch up toward the erosion surface on the left versus dip down into a trough on the right, and note the dashed green symmetry line.',
        explanation: 'On the left, erosion exposes the oldest red layer in the core of the upward-arching anticline, bisected by the dashed green axial plane. Between the folds lies a dipping limb, and on the right the youngest gold bed occupies the syncline trough.',
      },
      {
        type: 'quiz',
        prompt: 'While mapping flat terrain in central Nevada, you walk east across symmetrical rock stripes: Pennsylvanian sandstone, then Mississippian shale, then Devonian limestone at the center, then Mississippian shale and Pennsylvanian sandstone again. What fold are you crossing?',
        choices: [
          'A syncline, because the youngest rock lies in the center',
          'An anticline, because the oldest rock is exposed along the center',
          'A flat-lying sequence with no folding',
          'A strike-slip fault repeating the same single bed',
        ],
        answer: 1,
        hint: 'Check the geologic order of ages: Devonian is older than Mississippian, which is older than Pennsylvanian.',
        explanation: 'Devonian limestone is the oldest of the three units. When erosion bevels an upward-arching anticline flat, the oldest strata appear along the core flanked symmetrically by progressively younger limbs.',
      },
      {
        type: 'sort',
        prompt: 'Sort each map or cross-section clue into whether it describes an anticline or a syncline (assuming upright, non-overturned strata).',
        buckets: [
          { id: 'anti', label: 'Anticline' },
          { id: 'syn', label: 'Syncline' },
        ],
        items: [
          { id: 'oldcore', text: 'Oldest stratigraphic unit exposed along the eroded hinge core', bucket: 'anti' },
          { id: 'dipaway', text: 'Limb beds dip outward away from the central fold axis', bucket: 'anti' },
          { id: 'vpoint', text: 'Plunging map outcrop V-pattern closes in the direction of plunge', bucket: 'anti' },
          { id: 'youngcore', text: 'Youngest stratigraphic unit preserved along the trough axis', bucket: 'syn' },
          { id: 'dipin', text: 'Limb beds dip inward toward the central fold axis', bucket: 'syn' },
          { id: 'vopen', text: 'Plunging map outcrop V-pattern opens toward the direction of plunge', bucket: 'syn' },
        ],
        hint: 'Picture an arch versus a trough: beds dip away from an arch and expose old rock inside, while a trough cradles young rock inside inward-dipping limbs.',
        explanation: 'Upright anticlines arch older beds upward, have outward-dipping limbs, and close in the plunge direction on maps. Synclines preserve younger beds along inward-dipping troughs and open in the plunge direction.',
      },
    ],
  },
  {
    courseId: 'geology-6',
    session: 3,
    title: 'Fault Mechanics & Nevada\'s Walker Lane Shear Zone',
    skill: 'Diagnose fault slip sense from block geometry and explain how right-lateral transtension operates in Nevada\'s Walker Lane.',
    brief: 'Faults are classified by the relative motion of their wall blocks: along inclined dip-slip faults, the hanging wall sits above the fault plane and the footwall lies beneath it. Under Andersonian stress regimes, vertical maximum stress drives normal faults, horizontal compression drives reverse/thrust faults, and horizontal maximum/minimum stresses drive strike-slip faults. East of the Sierra Nevada through western Nevada runs the Walker Lane, a broad dextral (right-lateral) shear zone accommodating roughly 20–25% of Pacific–North America plate motion through combined strike-slip and normal faulting (transtension).',
    source: 'Nevada Bureau of Mines and Geology (NBMG), Walker Lane & Nevada Earthquake Studies; USGS Earthquake Hazards Program; Earle, Physical Geology (BCcampus), chapter 12.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This schematic tectonic map covers eastern California and Nevada. Label the four numbered regional structures.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Sierra Nevada microplate block (west)
            { tag: 'polygon', points: '28,44 106,36 122,188 38,188', fill: '#334155', stroke: INK, strokeWidth: 2 },
            // NW motion arrow on Sierra block
            { tag: 'line', x1: 82, y1: 158, x2: 58, y2: 76, stroke: CYAN, strokeWidth: 2.5 },
            { tag: 'polygon', points: '55,66 53,79 65,75', fill: CYAN },
            // Walker Lane corridor shading
            { tag: 'polygon', points: '116,36 226,36 238,188 132,188', fill: '#4c1d95', opacity: 0.35 },
            // Right-lateral fault strands in Walker Lane
            { tag: 'line', x1: 146, y1: 42, x2: 164, y2: 118, stroke: ROSE, strokeWidth: 3 },
            { tag: 'line', x1: 192, y1: 116, x2: 212, y2: 186, stroke: ROSE, strokeWidth: 3 },
            // Dextral slip arrows along northern strand
            { tag: 'line', x1: 138, y1: 92, x2: 132, y2: 64, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 168, y1: 56, x2: 174, y2: 84, stroke: ROSE, strokeWidth: 2 },
            // Pull-apart transtensional basin between step-over strands
            { tag: 'polygon', points: '164,118 192,116 202,168 168,172', fill: '#92400e', stroke: AMBER, strokeWidth: 2 },
            // Basin & Range extension blocks on east
            { tag: 'rect', x: 254, y: 46, width: 22, height: 136, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 1.5 },
            { tag: 'rect', x: 298, y: 46, width: 22, height: 136, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 1.5 },
            // Extension arrows on east
            { tag: 'line', x1: 244, y1: 114, x2: 230, y2: 114, stroke: EMERALD, strokeWidth: 2.5 },
            { tag: 'line', x1: 326, y1: 114, x2: 342, y2: 114, stroke: EMERALD, strokeWidth: 2.5 },
            // Top & bottom labels clear of hotspots
            { tag: 'text', x: 46, y: 18, text: 'NORTH', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 212, y: 18, text: 'Western Great Basin Tectonic Map', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Map view: Sierra Nevada, Walker Lane & Basin and Range', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'sierra', x: 74, y: 120, label: 'Sierra Nevada microplate' },
          { id: 'walker', x: 154, y: 74, label: 'Walker Lane right-lateral fault' },
          { id: 'pullapart', x: 184, y: 146, label: 'Transtensional pull-apart basin' },
          { id: 'bnr', x: 288, y: 114, label: 'Basin and Range normal extension' },
        ],
        distractors: ['Oceanic subduction trench', 'Continental thrust belt'],
        hint: 'Move west to east: the rigid mountain block moves northwest, shearing past Nevada along right-lateral faults with a step-over basin before reaching the stretched eastern ranges.',
        explanation: 'The Sierra Nevada behaves as a coherent microplate moving northwest relative to interior North America. That motion drives dextral strike-slip faults and pull-apart basins in Nevada\'s Walker Lane, transitioning eastward into Basin and Range extension.',
      },
      {
        type: 'quiz',
        prompt: 'GPS station networks across California and Nevada show that the San Andreas fault system does not carry 100% of Pacific–North America plate motion. Roughly what share is accommodated inland across Nevada\'s Walker Lane?',
        choices: [
          'Less than 1%, because the Sierra Nevada absorbs all slip elastically',
          'Roughly 20–25%, distributed across strike-slip and normal faults east of the Sierra',
          'Over 85%, making the San Andreas nearly inactive',
          'Exactly 0%, because Nevada experiences only north–south compression',
        ],
        answer: 1,
        hint: 'Think of the plate boundary as a wide zone rather than a single line: most motion stays near the coast, while a substantial fraction steps inland east of Reno and Lake Tahoe.',
        explanation: 'Geodetic GPS measurements show the Walker Lane carries about 10–12 mm/yr—roughly 20–25% of total Pacific–North America relative motion—explaining why western Nevada experiences both strike-slip and normal-fault earthquakes.',
      },
      {
        type: 'sort',
        prompt: 'Sort each fault feature or tectonic setting into its kinematic slip regime.',
        buckets: [
          { id: 'dip', label: 'Pure Dip-Slip (Normal / Reverse)' },
          { id: 'strike', label: 'Pure Strike-Slip (Dextral / Sinistral)' },
          { id: 'oblique', label: 'Transtension (Oblique Shear + Extension)' },
        ],
        items: [
          { id: 'hangdown', text: 'Vertical scarp where hanging wall drops straight down-dip', bucket: 'dip' },
          { id: 'thrust', text: 'Low-angle thrust fault pushing older rock vertically over younger beds', bucket: 'dip' },
          { id: 'stream', text: 'Stream channel offset purely sideways with negligible vertical cliff', bucket: 'strike' },
          { id: 'transform', text: 'Vertical transform boundary where opposite block moves to the right', bucket: 'strike' },
          { id: 'tahoe', text: 'Walker Lane step-over forming a deep fault-bounded basin like Pyramid Lake', bucket: 'oblique' },
          { id: 'bothslip', text: 'Slickensides plunging diagonally at 45° on an inclined fault surface', bucket: 'oblique' },
        ],
        hint: 'Check whether slip is strictly up/down the fault slope, strictly horizontal sideways, or a diagonal combination of shear and crustal stretching.',
        explanation: 'Dip-slip faults move blocks vertically up or down the fault plane, strike-slip faults translate blocks horizontally, and transtensional zones like the Walker Lane blend sideways shear with normal-fault basin opening.',
      },
    ],
  },
  {
    courseId: 'geology-6',
    session: 4,
    title: 'Balanced Cross-Sections & Crustal Extension',
    skill: 'Apply bed-length restoration to validate cross-sections and compute crustal extension across high-angle and detachment faults.',
    brief: 'A balanced cross-section is geometrically restorable: if you undo every fault offset and unfold every bed back to horizontal, bed lengths and cross-sectional rock area must match the undeformed initial state (l0). Structural geologists measure horizontal stretching as percent extension: e = ((lf - l0) / l0) × 100. Across parts of Nevada\'s Basin and Range—especially near metamorphic core complexes like the Ruby Mountains and Snake Range—crustal width nearly doubled (80–100% extension), requiring major low-angle detachment faults that exhume ductilely sheared mid-crustal rocks beneath tilted upper-crustal blocks.',
    source: 'Fossen, Structural Geology (open educational resources); Nevada Bureau of Mines and Geology (NBMG), Metamorphic Core Complexes of Eastern Nevada; USGS Basin and Range tectonic syntheses.',
    steps: [
      {
        type: 'quiz',
        prompt: 'When a structural geologist restores a cross-section of faulted sedimentary strata back to horizontal and discovers that the bottom limestone bed is 12 km longer than the overlying sandstone bed with no stratigraphic pinch-out, what does that indicate?',
        choices: [
          'The cross-section is not balanced and contains an impossible geometric interpretation',
          'Normal faulting automatically creates extra limestone volume out of thin air',
          'The sandstone must be older than the limestone beneath it',
          'Balanced cross-sections only apply to volcanic rocks, never sedimentary layers',
        ],
        answer: 0,
        hint: 'During upper-crustal brittle deformation without major dissolution, solid rock layers preserve their length and area.',
        explanation: 'A valid balanced cross-section obeys conservation of bed length and area. A 12 km mismatch between conformable strata proves the drawn fault geometries or subsurface depths are physically impossible and must be revised.',
      },
      {
        type: 'sim',
        prompt: 'An eastern Nevada transect originally spanned l0 = 50 km before extension and now measures 90 km wide (80% extension). Brittle upper-crust normal faults can supply at most 25 km of horizontal heave; adjust both fault heave and low-angle detachment slip to restore the observed 90 km width.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'finalWidth', label: 'Modern Stretched Width (lf)', bias: 50, weights: { heaveKm: 1, detachmentKm: 1 }, unit: 'km', decimals: 0, gaugeMax: 120 },
            { id: 'extPct', label: 'Percent Crustal Extension', bias: 0, weights: { heaveKm: 2, detachmentKm: 2 }, unit: '%', decimals: 0, gaugeMax: 140 },
            { id: 'detachmentSlip', label: 'Detachment Horizontal Slip', bias: 0, weights: { detachmentKm: 1 }, unit: 'km', decimals: 0, gaugeMax: 40 },
          ],
        },
        goalText: 'Reach a modern width of 89–91 km (78–82% extension) with at least 15 km accommodated on the low-angle detachment fault.',
        controls: [
          { id: 'heaveKm', label: 'Brittle normal-fault heave', min: 0, max: 25, step: 5, initial: 5, unit: 'km' },
          { id: 'detachmentKm', label: 'Low-angle detachment slip', min: 0, max: 40, step: 5, initial: 0, unit: 'km' },
        ],
        check: {
          finalWidth: { min: 89, max: 91 },
          extPct: { min: 78, max: 82 },
          detachmentSlip: { min: 15, max: 40 },
        },
        solution: { heaveKm: 20, detachmentKm: 20 },
        hint: 'You need 40 km of total horizontal stretching (50 km -> 90 km, which is 40/50 = 80%). Split that 40 km between brittle normal heave (<= 25 km) and detachment slip (>= 15 km).',
        explanation: 'Adding 40 km of horizontal extension to a 50 km initial section yields 90 km (80% extension). High-angle normal faults alone cannot easily exceed ~30–50% stretching without tilting flat, so low-angle detachment faults carry large displacements in core complexes.',
      },
      {
        type: 'sort',
        prompt: 'Sort each field observation into whether it belongs to the brittle upper plate or the exhumed lower plate of a Nevada metamorphic core complex.',
        buckets: [
          { id: 'upper', label: 'Brittle Upper Plate (Hanging Wall)' },
          { id: 'lower', label: 'Ductile Lower Plate (Core Complex)' },
        ],
        items: [
          { id: 'domino', text: 'Steeply tilted domino blocks of unmetamorphosed Paleozoic strata', bucket: 'upper' },
          { id: 'breccia2', text: 'Chloritic breccia and fractured cataclasite just above the detachment', bucket: 'upper' },
          { id: 'basinfill', text: 'Syn-extensional gravel fans tilting into listric normal faults', bucket: 'upper' },
          { id: 'mylonite2', text: 'Gently domed mylonitic gneiss with strong stretching lineations', bucket: 'lower' },
          { id: 'midcrust', text: 'High-grade metamorphic rocks exhumed from >15 km mid-crustal depth', bucket: 'lower' },
          { id: 'shearz', text: 'Ductile shear zone fabric overprinted by brittle cracks during unroofing', bucket: 'lower' },
        ],
        hint: 'Separate the shallow fractured rocks sliding off the top from the hot, sheared mid-crustal dome pulled up from underneath.',
        explanation: 'As a low-angle detachment fault pulls away the brittle upper plate of tilted fault blocks and gravels, the footwall rebounds upward into a domed metamorphic core complex exposing mylonitic mid-crustal gneiss.',
      },
    ],
  },
]);
