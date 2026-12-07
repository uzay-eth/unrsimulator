// Course geology-4 "Geological Sciences Capstone" (Geological Sciences & Engineering, College of Science).
// Four capstone-level interactive lessons. Schema and safety rules: server/year/lessons/validate.js.
// Simulation numbers (ore values, forces, isotope calibrations) are illustrative teaching values, not real assays.

const BG = '#0b1829';
const PANEL = '#16324f';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

const marker = (x, y) => [
  { tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
];

export default Object.freeze([
  {
    courseId: 'geology-4',
    session: 1,
    title: 'Plate Tectonics: Convergent, Divergent and Transform Boundaries',
    skill: 'Match landforms and hazards to the plate boundary that creates them, and explain subduction versus rifting.',
    brief: 'Earth\'s rigid outer shell, the lithosphere, is split into plates moving over the ductile asthenosphere. At divergent boundaries plates pull apart and magma fills the gap, making mid-ocean ridges and rifts like the East African Rift; Iceland sits on the Mid-Atlantic Ridge. At convergent boundaries plates collide: denser oceanic crust sinks in a subduction zone, digging a trench and feeding a volcanic arc as in the Andes, while continent collisions build mountains like the Himalayas. At transform boundaries plates slide past each other, as on California\'s San Andreas Fault, causing earthquakes with little volcanism.',
    source: 'USGS, "This Dynamic Earth: The Story of Plate Tectonics" (Kious & Tilling, pubs.usgs.gov); OpenGeology, An Introduction to Geology (opengeology.org), plate tectonics chapter.',
    steps: [
      {
        type: 'quiz',
        prompt: 'At a convergent boundary where oceanic crust meets continental crust, which features form?',
        choices: [
          'A mid-ocean ridge and new ocean floor',
          'A deep-sea trench where the oceanic plate subducts, plus a volcanic arc on the continent',
          'Only strike-slip earthquakes, with no volcanoes',
          'A continental rift valley that widens over time',
        ],
        answer: 1,
        hint: 'Oceanic crust is denser than continental crust. Think about what happens when the denser plate is pushed against the lighter one, and what melting at depth feeds.',
        explanation: 'The denser oceanic plate bends down into the mantle at a deep-sea trench (subduction). Water released from the sinking slab lowers the melting point of the overlying mantle, and the magma rises to build a volcanic arc on the continent, like the Andes or the Cascades.',
      },
      {
        type: 'sort',
        prompt: 'Sort each real-world feature or place by the type of plate boundary that creates it.',
        buckets: [
          { id: 'conv', label: 'Convergent' },
          { id: 'div', label: 'Divergent' },
          { id: 'trans', label: 'Transform' },
        ],
        items: [
          { id: 'andes', text: 'Andean-style volcanic mountain belt on a continental edge', bucket: 'conv' },
          { id: 'himal', text: 'The Himalaya collision zone', bucket: 'conv' },
          { id: 'mar', text: 'The Mid-Atlantic Ridge splitting the ocean floor', bucket: 'div' },
          { id: 'ear', text: 'The East African Rift valley', bucket: 'div' },
          { id: 'sa', text: 'California\'s San Andreas Fault', bucket: 'trans' },
          { id: 'ice', text: 'Iceland, split by a ridge and dotted with volcanoes', bucket: 'div' },
        ],
        hint: 'Ridges and rifts form where plates separate, trenches and volcanic arcs where they collide, and linear fault zones with earthquakes where they slide past each other.',
        explanation: 'The Andes and Himalayas are convergent (subduction and continent collision). The Mid-Atlantic Ridge, East African Rift and Iceland are divergent. The San Andreas is a transform boundary, where plates shear past each other horizontally.',
      },
      {
        type: 'diagram',
        prompt: 'This cross-section shows an oceanic plate diving beneath a continent. Label the marked features (sketch, not to scale).',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 22, text: 'Subduction zone cross-section', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Mantle background
            { tag: 'rect', x: 30, y: 80, width: 310, height: 120, fill: '#44403c' },
            // Ocean water over the oceanic plate
            { tag: 'rect', x: 30, y: 64, width: 172, height: 16, fill: '#164e63', stroke: CYAN, strokeWidth: 1 },
            // Oceanic plate: flat, then bending down beneath the continent
            { tag: 'polygon', points: '30,80 190,80 290,200 257,200 172,98 30,98', fill: '#57534e', stroke: '#a8a29e', strokeWidth: 1.5 },
            // Continental crust wedge sitting above the slab (mantle wedge visible between them)
            { tag: 'polygon', points: '200,76 340,76 340,140 258,140', fill: '#78716c', stroke: '#a8a29e', strokeWidth: 1.5 },
            // Trench where the plates meet
            { tag: 'polygon', points: '172,80 186,97 200,80', fill: BG, stroke: AMBER, strokeWidth: 2 },
            // Mountain and arc volcano on the continent, with melt rising from above the slab
            { tag: 'polygon', points: '298,76 316,54 336,76', fill: '#57534e', stroke: '#a8a29e', strokeWidth: 1 },
            { tag: 'polygon', points: '262,76 277,40 292,76', fill: '#7f1d1d', stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 255, y1: 150, x2: 277, y2: 48, stroke: ROSE, strokeWidth: 2, strokeDasharray: '6,4' },
            ...marker(230, 140),
            ...marker(186, 86),
            ...marker(277, 62),
            ...marker(315, 110),
            ...marker(110, 160),
          ],
        },
        hotspots: [
          { id: 'slab', x: 230, y: 140, label: 'Subducting oceanic slab' },
          { id: 'trench', x: 186, y: 86, label: 'Deep-sea trench' },
          { id: 'arc', x: 277, y: 62, label: 'Volcanic arc fed by melting above the slab' },
          { id: 'cont', x: 315, y: 110, label: 'Continental crust' },
          { id: 'asth', x: 110, y: 160, label: 'Mantle asthenosphere' },
        ],
        distractors: ['Mid-ocean ridge', 'Transform fault'],
        hint: 'Follow the subducting plate down from the trench; the dashed red line shows melt rising from the sinking slab to feed the volcano on the continent.',
        explanation: 'The oceanic plate bends down at the trench and sinks as a slab into the asthenosphere. Fluids released from the slab trigger melting, and magma rises through the continental crust to erupt at the volcanic arc. Ridges and transform faults belong to other boundary types.',
      },
    ],
  },
  {
    courseId: 'geology-4',
    session: 2,
    title: 'Economic Geology: Ore Grade, Cutoff Grade and Critical Minerals',
    skill: 'Compute profit from ore grade and costs, find the cutoff grade, and distinguish brine versus hard-rock lithium and mine reclamation duties.',
    brief: 'Economic geology asks which rocks are worth mining. Ore grade is the concentration of the valuable element, in percent or grams per tonne. Rock is mined only where the metal value per tonne exceeds mining, milling and reclamation costs; the break-even grade is the cutoff grade, and rock below it is waste. Critical minerals such as lithium, cobalt and rare earths drive batteries and electronics: lithium comes from hard-rock spodumene pegmatites, from salt-flat brines that are pumped and evaporated, and increasingly from clays such as Nevada\'s Thacker Pass. Mines must also fund reclamation and restore land after closure.',
    source: 'USGS Mineral Commodity Summaries: Lithium, Cobalt, Rare Earths (usgs.gov); Nevada Bureau of Mines and Geology on Nevada lithium; BLM surface management rules (43 CFR 3809) on reclamation bonding.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Illustrative numbers: ore is worth $40 per 1% of grade per tonne, and mining plus processing costs $120 per tonne. What is the cutoff grade?',
        choices: ['2%', '3%', '4%', '40%'],
        answer: 1,
        hint: 'Profit per tonne = 40 x grade - 120. The cutoff is where profit is exactly zero.',
        explanation: 'Setting 40g - 120 = 0 gives g = 3%: below 3% grade the rock loses money and is waste, above it the ore is economic. Cutoff grade is always a break-even calculation between value per tonne and cost per tonne.',
      },
      {
        type: 'sort',
        prompt: 'Sort each deposit or commodity by where it comes from.',
        buckets: [
          { id: 'brine', label: 'Brine lithium (evaporative)' },
          { id: 'hard', label: 'Hard-rock lithium (spodumene)' },
          { id: 'other', label: 'Other critical minerals' },
        ],
        items: [
          { id: 'ponds', text: 'Brine pumped from beneath a salt flat and evaporated in ponds', bucket: 'brine' },
          { id: 'clayton', text: 'Nevada-style lithium brine in a closed-basin valley', bucket: 'brine' },
          { id: 'spod', text: 'Spodumene pegmatite ore, crushed, roasted and leached', bucket: 'hard' },
          { id: 'green', text: 'A large spodumene mine in Australia', bucket: 'hard' },
          { id: 'cobalt', text: 'Cobalt recovered as a byproduct of copper mining', bucket: 'other' },
          { id: 'ree', text: 'Rare earths from ion-adsorption clay deposits', bucket: 'other' },
        ],
        hint: 'Ask whether the lithium is dissolved in salty groundwater that evaporates, or locked in a hard silicate mineral that must be mined and processed.',
        explanation: 'Brine lithium (salt-flat brines, including Nevada\'s Clayton Valley) is pumped, evaporated and chemically converted. Hard-rock lithium comes from spodumene pegmatites that are mined and processed. Cobalt and rare earths are other critical minerals with their own deposit types.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative mine economics: each 1% of grade is worth $40 per tonne of ore, and mining plus processing costs a fixed $120 per tonne. Set the ore grade so the profit per tonne is comfortably positive (between $40 and $80).',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'oreValue', label: 'Ore value', bias: 0, weights: { grade: 40 }, unit: '$/t (illustrative)', decimals: 0, gaugeMax: 400 },
            { id: 'cost', label: 'Mining + processing cost', bias: 120, unit: '$/t', decimals: 0 },
            { id: 'profit', label: 'Profit per tonne', bias: -120, weights: { grade: 40 }, unit: '$/t', decimals: 0, gaugeMax: 300 },
          ],
        },
        goalText: 'Profit per tonne between $40 and $80 (clearly above the break-even cutoff).',
        controls: [
          { id: 'grade', label: 'Ore grade', min: 0, max: 10, step: 0.5, initial: 1, unit: '%' },
        ],
        check: { profit: { min: 40, max: 80 } },
        solution: { grade: 4 },
        hint: 'Profit = 40 x grade - 120. Break-even is at grade 3; pick a grade above it that lands the profit in the $40 to $80 window.',
        explanation: 'At 4% grade the ore is worth $160/t against $120/t cost, a $40/t profit. The cutoff grade here is 3%: rock above it is ore, rock below it is waste, and reclamation of the mined land is part of the real cost per tonne.',
      },
    ],
  },
  {
    courseId: 'geology-4',
    session: 3,
    title: 'Slope Stability, Mass Wasting and Engineering Hazards',
    skill: 'Classify mass-wasting events and compute a slope stability margin from resisting and driving forces, interpreting the factor of safety.',
    brief: 'Mass wasting is rock, soil and debris moving downslope under gravity, classified by motion: falls (free-falling rock), slides (movement along a surface), and flows (fluid-like, including debris flows). Engineers judge slopes with the factor of safety FS = resisting / driving forces; FS above 1 is stable, below 1 fails. Resisting strength comes from cohesion and friction; driving force comes mainly from the weight of material on the slope, worsened by water. The 2014 Oso (SR 530), Washington landslide showed how saturation can collapse a slope, which is why engineering geologists survey slopes before roads and homes are built.',
    source: 'USGS Landslide Hazards Program (usgs.gov), landslide types and the Oso/SR530 event; OpenGeology, An Introduction to Geology, ch. on mass wasting; Hoek & Bray, Rock Slope Engineering, factor-of-safety method.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A slope has factor of safety FS = resisting / driving = 0.8. What does that mean?',
        choices: [
          'The slope is stable with 20% spare capacity',
          'Driving forces exceed resisting forces, so the slope will fail',
          'The slope is exactly at the threshold and may hold',
          'The slope is immune to water',
        ],
        answer: 1,
        hint: 'FS above 1 is stable, FS of exactly 1 is the knife edge, and below 1 the driving side wins.',
        explanation: 'FS = 0.8 < 1 means driving forces are 25% larger than resisting forces, so failure is expected. Engineers require FS well above 1, often 1.5 for slopes near infrastructure, with extra margin for water and seismic shaking.',
      },
      {
        type: 'sort',
        prompt: 'Sort each mass-wasting description by its motion type.',
        buckets: [
          { id: 'fall', label: 'Fall (free-fall)' },
          { id: 'slide', label: 'Slide (along a surface)' },
          { id: 'flow', label: 'Flow (fluid-like)' },
        ],
        items: [
          { id: 'rockfall', text: 'Rockfall from a steep cliff face', bucket: 'fall' },
          { id: 'roadcut', text: 'Boulders dropping from a highway road cut onto the pavement', bucket: 'fall' },
          { id: 'plane', text: 'A rockslide moving down a planar joint surface', bucket: 'slide' },
          { id: 'slump', text: 'A rotational slump leaving a curved scarp', bucket: 'slide' },
          { id: 'debris', text: 'A fast debris flow after intense rain', bucket: 'flow' },
          { id: 'earthflow', text: 'A slow earthflow of water-saturated clay soil', bucket: 'flow' },
        ],
        hint: 'Falls drop through the air, slides move as a block along a surface, and flows behave like a fluid.',
        explanation: 'Cliff and road-cut rockfalls are falls. Planar rockslides and rotational slumps are slides. Debris flows and earthflows are flows; water saturation is the classic trigger that turns a marginally stable slope into a flow.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative slope model: resisting force = 50 + 100 x cohesion (kN), driving force = 200 + 2 x block weight (kN). Set the block weight and cohesion so the stability margin (resisting minus driving) lands between 40 and 100 kN, i.e. a factor of safety above 1.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'resisting', label: 'Resisting force', bias: 50, weights: { cohesion: 100 }, unit: 'kN (illustrative)', decimals: 0, gaugeMax: 600 },
            { id: 'driving', label: 'Driving force', bias: 200, weights: { weight: 2 }, unit: 'kN (illustrative)', decimals: 0, gaugeMax: 600 },
            { id: 'margin', label: 'Stability margin (resisting - driving)', bias: -150, weights: { cohesion: 100, weight: -2 }, unit: 'kN', decimals: 0, gaugeMax: 400 },
          ],
        },
        goalText: 'Stability margin between 40 and 100 kN (positive margin means factor of safety above 1).',
        controls: [
          { id: 'weight', label: 'Block weight', min: 20, max: 200, step: 10, initial: 100, unit: 'kN' },
          { id: 'cohesion', label: 'Cohesion (roots, cement)', min: 0, max: 5, step: 0.5, initial: 1, unit: 'kPa' },
        ],
        check: { margin: { min: 40, max: 100 } },
        solution: { weight: 50, cohesion: 3 },
        hint: 'Margin = 50 + 100 x cohesion - 200 - 2 x weight. Raising cohesion helps; adding weight hurts. Start from cohesion 1 and weight 100, where the margin is negative.',
        explanation: 'With weight 50 kN and cohesion 3, resisting = 350 kN and driving = 300 kN, a margin of +50 kN, so FS = 350/300 = 1.17 > 1: stable. Water adds weight and raises pore pressure, which cuts frictional strength and apparent cohesion, which is why saturated slopes fail.',
      },
    ],
  },
  {
    courseId: 'geology-4',
    session: 4,
    title: 'Paleoclimate Archives: Ice Cores, Oxygen Isotopes and Varves',
    skill: 'Interpret delta-18O in ice cores and ocean sediments as a temperature proxy, and match each paleoclimate archive to what it records.',
    brief: 'Past climates are reconstructed from natural archives. Ice cores from Greenland and Antarctica trap annual snow layers and ancient air bubbles: their oxygen isotope ratio delta-18O (the 18O-to-16O ratio relative to a standard) becomes more negative in colder periods, because the heavier 18O condenses out of the vapor earlier as air masses cool, and trapped CO2 records past atmospheric composition. Sediment cores from oceans and lakes hold foraminifera shells whose delta-18O also tracks ice volume and temperature, and many lakes show varves, annual light-dark couplet layers. Tree rings and corals add high-resolution chronologies.',
    source: 'NOAA Paleoclimatology, ice core and isotope primer (noaa.gov); Jouzel et al., EPICA Dome C 800,000-year record (Science, 2007); Ruddiman, Earth\'s Climate: Past and Future (textbook).',
    steps: [
      {
        type: 'quiz',
        prompt: 'In an ice core, a layer with a more negative delta-18O (relatively more 16O than 18O) means what about the climate when that snow fell?',
        choices: [
          'It was warmer than today',
          'It was colder; the heavier 18O was preferentially rained out of the cooling air mass',
          'There was more volcanic ash that year',
          'The sun was more active',
        ],
        answer: 1,
        hint: 'The heavier isotope 18O condenses more easily. As an air mass cools on its way to the ice sheet, which isotope is preferentially removed first?',
        explanation: 'Colder conditions leave the remaining vapor, and hence the snow, depleted in 18O, so more negative delta-18O indicates colder temperatures. Ocean sediment cores flip the sign: glacial ice locks up 16O on land, so seawater and foraminifera shells grow richer in 18O (more positive delta-18O) in cold periods.',
      },
      {
        type: 'sort',
        prompt: 'Sort each archive by the family it belongs to.',
        buckets: [
          { id: 'ice', label: 'Ice cores' },
          { id: 'sed', label: 'Sediment cores (marine/lacustrine)' },
          { id: 'other', label: 'Other archives' },
        ],
        items: [
          { id: 'layers', text: 'Annual snow layers in Greenland or Antarctic ice', bucket: 'ice' },
          { id: 'bubbles', text: 'Air bubbles in ice preserving ancient CO2 and methane', bucket: 'ice' },
          { id: 'varves', text: 'Varved lake sediments: annual light-dark couplets', bucket: 'sed' },
          { id: 'foram', text: 'Foraminifera shells with delta-18O in ocean sediment cores', bucket: 'sed' },
          { id: 'tree', text: 'Tree-ring width chronologies (dendrochronology)', bucket: 'other' },
          { id: 'coral', text: 'Coral growth bands with their own delta-18O record', bucket: 'other' },
        ],
        hint: 'Ice cores come from ice sheets, sediment cores from oceans and lakes, and tree rings and corals are biological archives.',
        explanation: 'Ice cores preserve annual layers, isotopes and trapped gases. Marine and lake sediment cores carry foraminifera isotope records and, in many lakes, varves. Tree rings and corals are separate biological archives that extend the record to the present.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative calibration: temperature anomaly = 2 deg C per per mil of delta-18O change relative to modern ice (a slope inside the range of published Greenland estimates). Slide the delta-18O change to give a -6 degree C anomaly, a cold period.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'temp', label: 'Calibrated temperature anomaly', bias: 0, weights: { d18o: 2 }, unit: 'deg C (illustrative)', decimals: 1 },
          ],
        },
        goalText: 'Temperature anomaly between -6.5 and -5.5 degrees C.',
        controls: [
          { id: 'd18o', label: 'delta-18O change vs modern ice', min: -5, max: 2, step: 0.1, initial: 0, unit: 'per mil' },
        ],
        check: { temp: { min: -6.5, max: -5.5 } },
        solution: { d18o: -3 },
        hint: 'Solve 2 x change = -6 for the change. Remember more negative delta-18O in ice means colder.',
        explanation: 'A delta-18O shift of -3 per mil gives 2 x (-3) = -6 degrees C. Real Greenland calibrations are measured locally, roughly 0.3 to 0.7 per mil per degree C (about 1.5 to 3 degrees per per mil), but the direction is universal: more negative delta-18O in ice, colder climate.',
      },
    ],
  },
]);
