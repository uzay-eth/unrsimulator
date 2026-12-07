// nres-1 · Environmental Foundations (Natural Resources & Environmental Science, CABNR)
// Four intro environmental-science mini-lessons grounded in the Truckee River and Great Basin.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const WATER = '#38bdf8';

export default Object.freeze([
  {
    courseId: 'nres-1',
    session: 1,
    title: 'Watersheds and the Truckee River',
    skill: 'Trace how water moves through a watershed and use a simple water balance to explain why a terminal lake rises or falls.',
    brief: 'A watershed is all the land that drains to the same outlet, bounded by ridgelines called drainage divides. The Truckee River leaves Lake Tahoe at Tahoe City, flows through Reno, and ends in Pyramid Lake. Like most of the Great Basin, it never reaches the sea: Pyramid Lake is a terminal lake, so water leaves only by evaporation and seepage. Its level depends on a simple balance of what flows in versus what evaporates.',
    source: 'USGS Water Science School, "Watersheds and Drainage Basins"; EPA Watershed Academy; USGS Nevada Water Science Center, Truckee River basin studies.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This map sketch shows a Great Basin watershed like the Truckee\'s (south-west at bottom left). Match each numbered pin to the feature it marks.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 18, text: 'A Great Basin watershed', fill: MUTED, fontSize: 11 },
            { tag: 'polygon', points: '20,120 40,50 150,30 300,30 345,95 330,185 230,205 90,205 30,180', fill: '#0f2236', stroke: MUTED, strokeWidth: 2, strokeDasharray: '7 5' },
            // mountains near the divide
            { tag: 'polygon', points: '36,112 62,62 88,112', fill: '#334155', stroke: '#64748b', strokeWidth: 1 },
            { tag: 'polygon', points: '70,100 98,50 126,100', fill: '#334155', stroke: '#64748b', strokeWidth: 1 },
            { tag: 'polygon', points: '55,74 62,62 69,74', fill: INK },
            { tag: 'polygon', points: '91,63 98,50 105,63', fill: INK },
            { tag: 'polygon', points: '40,200 62,150 84,200', fill: '#334155', stroke: '#64748b', strokeWidth: 1 },
            // headwater lake
            { tag: 'ellipse', cx: 88, cy: 160, rx: 34, ry: 18, fill: WATER, stroke: '#7dd3fc', strokeWidth: 2 },
            // tributary
            { tag: 'path', d: 'M108 96 C130 104 160 112 188 128', fill: 'none', stroke: WATER, strokeWidth: 2.5 },
            // main river
            { tag: 'path', d: 'M122 158 C150 150 168 140 190 128 C220 112 240 92 262 74', fill: 'none', stroke: WATER, strokeWidth: 4.5 },
            // terminal lake
            { tag: 'ellipse', cx: 296, cy: 62, rx: 36, ry: 20, fill: '#0ea5e9', stroke: '#7dd3fc', strokeWidth: 2 },
            // city marker
            { tag: 'rect', x: 166, y: 142, width: 8, height: 8, fill: '#fbbf24' },
            { tag: 'text', x: 180, y: 158, text: 'Reno', fill: INK, fontSize: 10 },
          ],
        },
        hotspots: [
          { id: 'divide', label: 'Drainage divide (ridgeline)', x: 40, y: 50 },
          { id: 'headwater', label: 'Headwater lake', x: 88, y: 160 },
          { id: 'tributary', label: 'Tributary stream', x: 146, y: 109 },
          { id: 'main', label: 'Main river channel', x: 229, y: 102 },
          { id: 'terminal', label: 'Terminal lake (no outlet)', x: 296, y: 62 },
        ],
        distractors: ['Ocean outlet'],
        hint: 'Water runs downhill from the dashed boundary along the ridges. A small stream joins a larger one, and the river starts at one lake and ends at another.',
        explanation: 'The dashed ridgeline is the drainage divide: rain falling inside it drains toward the same outlet. The headwater lake (Lake Tahoe\'s role) feeds the main river, a tributary joins it, and the river ends in a terminal lake (Pyramid Lake\'s role). There is no ocean outlet: the Great Basin drains internally.',
      },
      {
        type: 'quiz',
        prompt: 'Where does water in the Truckee River, flowing through downtown Reno, ultimately end up?',
        choices: [
          'The Pacific Ocean, by way of the Sacramento River',
          'Pyramid Lake, a terminal lake with no outlet to the sea',
          'The Colorado River and the Gulf of California',
          'The Great Salt Lake in Utah',
        ],
        answer: 1,
        hint: 'Reno sits in the Great Basin, a region where rivers do not drain to any ocean. Which choice fits a closed basin close to Reno?',
        explanation: 'The Truckee flows from Lake Tahoe through Reno and Sparks and ends in Pyramid Lake, on the Pyramid Lake Paiute Reservation. In the Great Basin, rivers end in terminal lakes or dry playas, and water leaves only by evaporation and soaking into the ground.',
      },
      {
        type: 'sim',
        prompt: 'Water balance for a terminal lake (illustrative numbers): change in storage = river inflow + rain and snow on the lake − evaporation. The river carries 500 units/yr upstream, the lake gets 60 units/yr of precipitation and loses 440 units/yr to evaporation. How much can farms divert upstream before the lake starts shrinking?',
        goalText: 'Set the upstream diversion so the lake\'s storage change stays within ±10 units per year.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'inflow', label: 'River inflow reaching lake', bias: 500, weights: { diversion: -1 }, unit: 'units/yr', decimals: 0, gaugeMax: 500 },
            { id: 'precip', label: 'Rain and snow on lake', bias: 60, unit: 'units/yr', decimals: 0 },
            { id: 'evap', label: 'Evaporation from lake', bias: 440, unit: 'units/yr', decimals: 0 },
            { id: 'deltaS', label: 'Change in lake storage', bias: 120, weights: { diversion: -1 }, unit: 'units/yr', decimals: 0 },
          ],
        },
        controls: [
          { id: 'diversion', label: 'Upstream diversion (units/yr)', min: 0, max: 400, step: 20, initial: 300 },
        ],
        check: { deltaS: { min: -10, max: 10 } },
        solution: { diversion: 120 },
        hint: 'Inflow to the lake is 500 minus the diversion. Add precipitation and subtract evaporation, then find the diversion that makes the total close to zero.',
        explanation: '(500 − 120) + 60 − 440 = 0, so a 120-unit diversion holds the lake steady; anything more and it shrinks every year. This happened for real: after Derby Dam (1905) began sending Truckee water to farms near Fallon, Pyramid Lake dropped dramatically and neighbouring Winnemucca Lake dried up.',
      },
    ],
  },
  {
    courseId: 'nres-1',
    session: 2,
    title: 'Energy Flow and the Ten Percent Rule',
    skill: 'Place Great Basin organisms on trophic levels and estimate how much energy reaches each level using the roughly 10% transfer rule.',
    brief: 'Energy enters an ecosystem when producers such as sagebrush capture sunlight. When a herbivore eats a plant, and a predator eats the herbivore, only a small share of the energy moves up each step, on average about 10% (often 5 to 20%). The rest is used for living (respiration, lost as heat) or is never eaten or digested. That is why food chains are short and top predators are few, even in a healthy ecosystem.',
    source: 'OpenStax, Biology 2e (2018), ch. 46 "Ecosystems": energy flow and trophic-level transfer efficiency; National Park Service, Great Basin National Park plant and animal pages.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why does only about 10% of the energy at one trophic level end up in the next level?',
        choices: [
          'Most energy is used for respiration and lost as heat, or is never eaten or digested',
          'Digestion destroys about 90% of the energy in food',
          'Predators only ever eat 10% of the prey species around them',
          'Only 10% of sunlight reaches plants in the Great Basin',
        ],
        answer: 0,
        hint: 'Energy cannot be created or destroyed, only changed in form. Where does an animal\'s food energy go besides building new body tissue?',
        explanation: 'Energy is not destroyed (that would break the first law of thermodynamics); it leaves the food chain. Organisms burn most of it in respiration, releasing it as heat, and much of each level (roots, bones, fur, waste) is never eaten or absorbed. Energy flows one way through an ecosystem, while nutrients cycle.',
      },
      {
        type: 'sort',
        prompt: 'Sort these sagebrush-steppe organisms of the Great Basin by trophic level.',
        buckets: [
          { id: 'producer', label: 'Producer' },
          { id: 'primary', label: 'Primary consumer (herbivore)' },
          { id: 'secondary', label: 'Secondary consumer (eats herbivores)' },
        ],
        items: [
          { id: 'sage', text: 'Big sagebrush', bucket: 'producer' },
          { id: 'bitter', text: 'Antelope bitterbrush', bucket: 'producer' },
          { id: 'jack', text: 'Black-tailed jackrabbit', bucket: 'primary' },
          { id: 'deer', text: 'Mule deer', bucket: 'primary' },
          { id: 'snake', text: 'Great Basin rattlesnake (eats mice and kangaroo rats)', bucket: 'secondary' },
          { id: 'eagle', text: 'Golden eagle (hunts jackrabbits)', bucket: 'secondary' },
        ],
        hint: 'Ask what each organism eats. Plants make their own food from sunlight; browsers eat plants; hunters eat the browsers.',
        explanation: 'Sagebrush and bitterbrush are producers that photosynthesize. Jackrabbits and mule deer browse on shrubs and grasses, so they are primary consumers. Rattlesnakes and golden eagles eat those plant-eaters, making them secondary consumers.',
      },
      {
        type: 'sim',
        prompt: 'Using the 10% rule (illustrative energy units), each level gets one-tenth of the level below. A population of top predators at the third consumer level needs at least 10 units of energy. Set how much energy the producers must capture.',
        goalText: 'Set producer energy so the tertiary consumer level receives at least 10 energy units.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'primary', label: 'Primary consumers', weights: { producers: 0.1 }, unit: 'units', decimals: 0 },
            { id: 'secondary', label: 'Secondary consumers', weights: { producers: 0.01 }, unit: 'units', decimals: 1 },
            { id: 'tertiary', label: 'Tertiary consumers', weights: { producers: 0.001 }, unit: 'units', decimals: 1, gaugeMax: 20 },
          ],
        },
        controls: [
          { id: 'producers', label: 'Producer energy (units)', min: 0, max: 20000, step: 1000, initial: 5000 },
        ],
        check: { tertiary: { min: 10 } },
        solution: { producers: 10000 },
        hint: 'Three steps up the pyramid means multiplying by 0.1 three times, or 0.001 overall. Work backwards from the 10 units the predators need.',
        explanation: '10,000 × 0.1 × 0.1 × 0.1 = 10. Producers must capture 1,000 times the energy the top level needs, which is why there are far fewer golden eagles than jackrabbits, and far less jackrabbit than sagebrush, in the same valley.',
      },
    ],
  },
  {
    courseId: 'nres-1',
    session: 3,
    title: 'Soil Horizons and Soil Texture',
    skill: 'Name the master soil horizons in a profile and classify sand, silt and clay by particle size and how they handle water.',
    brief: 'Soil forms in layers called horizons. From the top: O (organic litter), A (dark topsoil mixed with organic matter), B (subsoil where clay and minerals accumulate), C (weathered parent material) and R (bedrock). Soil texture is the mix of particle sizes: sand (0.05 to 2 mm), silt (0.002 to 0.05 mm) and clay (smaller than 0.002 mm). Texture controls how fast water soaks in and how much the soil holds for plants.',
    source: 'USDA NRCS, Soil Survey Manual (Agriculture Handbook 18, 2017): master horizons and USDA particle-size classes; USDA NRCS soil texture triangle.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This is a cut-away soil profile, from the surface down to solid rock. Match each numbered pin to its horizon.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // grass
            { tag: 'line', x1: 72, y1: 22, x2: 68, y2: 10, stroke: '#4ade80', strokeWidth: 2 },
            { tag: 'line', x1: 110, y1: 22, x2: 114, y2: 9, stroke: '#4ade80', strokeWidth: 2 },
            { tag: 'line', x1: 150, y1: 22, x2: 146, y2: 11, stroke: '#4ade80', strokeWidth: 2 },
            { tag: 'line', x1: 196, y1: 22, x2: 200, y2: 10, stroke: '#4ade80', strokeWidth: 2 },
            // horizons
            { tag: 'rect', x: 60, y: 22, width: 170, height: 24, fill: '#4a3420', stroke: '#a16207', strokeWidth: 1 },
            { tag: 'rect', x: 60, y: 46, width: 170, height: 46, fill: '#6b4423', stroke: '#a16207', strokeWidth: 1 },
            { tag: 'rect', x: 60, y: 92, width: 170, height: 48, fill: '#9a5b2e', stroke: '#c2410c', strokeWidth: 1 },
            { tag: 'rect', x: 60, y: 140, width: 170, height: 42, fill: '#c8a165', stroke: '#a16207', strokeWidth: 1 },
            { tag: 'rect', x: 60, y: 182, width: 170, height: 30, fill: '#6b7280', stroke: '#9ca3af', strokeWidth: 1 },
            // litter and roots
            { tag: 'line', x1: 140, y1: 30, x2: 160, y2: 34, stroke: '#d9a066', strokeWidth: 2 },
            { tag: 'line', x1: 205, y1: 36, x2: 222, y2: 31, stroke: '#d9a066', strokeWidth: 2 },
            { tag: 'path', d: 'M120 46 L118 62 L112 74 M118 62 L126 76', fill: 'none', stroke: '#e7c9a0', strokeWidth: 1.5 },
            { tag: 'path', d: 'M200 46 L203 64 L210 80', fill: 'none', stroke: '#e7c9a0', strokeWidth: 1.5 },
            // rock fragments in C
            { tag: 'ellipse', cx: 90, cy: 160, rx: 9, ry: 6, fill: '#e7d3a8', stroke: '#78716c', strokeWidth: 1 },
            { tag: 'ellipse', cx: 140, cy: 168, rx: 7, ry: 5, fill: '#e7d3a8', stroke: '#78716c', strokeWidth: 1 },
            { tag: 'ellipse', cx: 212, cy: 152, rx: 8, ry: 5, fill: '#e7d3a8', stroke: '#78716c', strokeWidth: 1 },
            // cracks in bedrock
            { tag: 'polyline', points: '130,182 136,194 132,212', fill: 'none', stroke: '#374151', strokeWidth: 2 },
            { tag: 'polyline', points: '190,182 184,196 192,212', fill: 'none', stroke: '#374151', strokeWidth: 2 },
            // depth axis
            { tag: 'line', x1: 250, y1: 24, x2: 250, y2: 204, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '245,204 250,214 255,204', fill: MUTED },
            { tag: 'text', x: 258, y: 30, text: 'Surface', fill: INK, fontSize: 10 },
            { tag: 'text', x: 258, y: 210, text: 'Depth', fill: INK, fontSize: 10 },
          ],
        },
        hotspots: [
          { id: 'o', label: 'O horizon (organic litter)', x: 100, y: 35 },
          { id: 'a', label: 'A horizon (topsoil)', x: 180, y: 68 },
          { id: 'b', label: 'B horizon (subsoil)', x: 100, y: 116 },
          { id: 'c', label: 'C horizon (parent material)', x: 180, y: 161 },
          { id: 'r', label: 'R layer (bedrock)', x: 100, y: 195 },
        ],
        hint: 'Read from the top down: fallen leaves first, then dark root-filled soil, then denser subsoil, then broken rock, then solid rock.',
        explanation: 'From the surface: O (leaf litter and organic matter), A (dark topsoil where roots and organisms mix organic matter into minerals), B (subsoil where clay, iron and carbonates accumulate), C (weathered parent material) and R (bedrock). In dry Great Basin sagebrush soils the O horizon is often thin or missing.',
      },
      {
        type: 'sort',
        prompt: 'Sort each description into the soil particle size it belongs to.',
        buckets: [
          { id: 'sand', label: 'Sand' },
          { id: 'silt', label: 'Silt' },
          { id: 'clay', label: 'Clay' },
        ],
        items: [
          { id: 's1', text: 'Particles 0.05 to 2.0 mm across', bucket: 'sand' },
          { id: 's2', text: 'Feels gritty when rubbed between your fingers', bucket: 'sand' },
          { id: 'i1', text: 'Particles 0.002 to 0.05 mm across', bucket: 'silt' },
          { id: 'i2', text: 'Feels smooth and floury, like talc, when dry', bucket: 'silt' },
          { id: 'c1', text: 'Particles smaller than 0.002 mm', bucket: 'clay' },
          { id: 'c2', text: 'Sticky and easy to mould into a ribbon when wet', bucket: 'clay' },
        ],
        hint: 'Order the three from largest to smallest grains, then think about the "feel test" soil scientists use in the field.',
        explanation: 'USDA size classes: sand 0.05 to 2 mm (gritty), silt 0.002 to 0.05 mm (smooth, floury) and clay below 0.002 mm (sticky, plastic when wet). Clay\'s tiny plate-shaped particles give it a huge surface area that holds water and nutrients.',
      },
      {
        type: 'quiz',
        prompt: 'After a summer thunderstorm, which soil lets rainwater soak in fastest, but holds the least water for plants afterwards?',
        choices: [
          'A clay soil',
          'A silty soil',
          'A sandy soil',
          'All textures behave the same',
        ],
        answer: 2,
        hint: 'Bigger particles leave bigger gaps between them. What do big pores do to water moving through, and to water that needs to stay?',
        explanation: 'Sandy soil has large pores, so water infiltrates and drains quickly, but little is held against gravity for roots. Clay\'s tiny pores hold a lot of water but take it in slowly, so heavy rain on clay is more likely to run off. Loams, balanced mixes of all three, are often best for plants.',
      },
    ],
  },
  {
    courseId: 'nres-1',
    session: 4,
    title: 'Salinity, Dilution and Pollution Sources',
    skill: 'Explain why terminal lakes grow salty, prepare a lab dilution with C1V1 = C2V2, and tell point-source from nonpoint-source pollution.',
    brief: 'When a lake has no outlet, evaporation removes water but leaves dissolved salts behind, so terminal lakes such as Pyramid Lake and Walker Lake are saline. Measuring salty water often means diluting a sample into an instrument\'s range using C1 × V1 = C2 × V2, then multiplying the reading back by the dilution factor. Protecting water quality also means knowing where pollution comes from: one pipe, or a whole landscape.',
    source: 'USGS Water Science School, "Saline Water and Salinity"; EPA, "Basic Information about Nonpoint Source (NPS) Pollution"; EPA NPDES program overview.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why do terminal lakes like Pyramid Lake become salty over thousands of years, even though the river feeding them is fresh?',
        choices: [
          'Seawater seeps in underground from the Pacific Ocean',
          'Evaporation removes water but leaves dissolved salts behind, so salts accumulate',
          'Fish and algae produce salt as a waste product',
          'Rain over Nevada is saltier than rain elsewhere',
        ],
        answer: 1,
        hint: 'Fresh river water still carries a little dissolved mineral matter. If water can leave only as vapour, what happens to the minerals?',
        explanation: 'River water carries small amounts of dissolved salts weathered from rocks. In a lake with an outlet, those salts flow on downstream. In a terminal lake, water leaves only by evaporation, which takes pure water vapour and leaves salts behind, so they concentrate over time.',
      },
      {
        type: 'sim',
        prompt: 'A saline lake-water sample contains 4.0 g/L of dissolved salts (illustrative). Your lab meter is only accurate near 0.5 g/L. Mix sample with distilled water to make between 200 and 300 mL of diluted sample at 0.45 to 0.55 g/L.',
        goalText: 'Dilute the sample to 0.45-0.55 g/L with a total volume of 200-300 mL.',
        formula: 'dilution',
        params: { cStock: 4.0, stockUnit: 'g/L', volUnit: 'mL', maxVol: 400 },
        controls: [
          { id: 'stock', label: 'Lake sample (mL)', min: 0, max: 100, step: 5, initial: 50 },
          { id: 'water', label: 'Distilled water (mL)', min: 0, max: 300, step: 5, initial: 50 },
        ],
        check: {
          concentration: { min: 0.45, max: 0.55 },
          totalVol: { min: 200, max: 300 },
        },
        solution: { stock: 25, water: 175 },
        hint: 'You need to cut the concentration by a factor of about 8, so the sample should be about one-eighth of the final volume. C1 × V1 = C2 × V2.',
        explanation: '4.0 g/L × 25 mL = 0.5 g/L × 200 mL, so 25 mL of sample plus 175 mL of water works (an 8× dilution). After measuring, multiply the meter reading by the dilution factor (8) to report the original concentration. Forgetting this step is a classic lab error.',
      },
      {
        type: 'sort',
        prompt: 'Under the Clean Water Act, pollution is either point source (a discrete conveyance like a pipe) or nonpoint source (diffuse runoff). Sort each example.',
        buckets: [
          { id: 'point', label: 'Point source' },
          { id: 'nonpoint', label: 'Nonpoint source' },
        ],
        items: [
          { id: 'p1', text: 'Treated effluent from a wastewater plant\'s discharge pipe', bucket: 'point' },
          { id: 'p2', text: 'A factory outfall pipe emptying into a river', bucket: 'point' },
          { id: 'p3', text: 'Water draining from a mine tunnel portal', bucket: 'point' },
          { id: 'n1', text: 'Fertilizer washing off many farm fields after irrigation', bucket: 'nonpoint' },
          { id: 'n2', text: 'Sediment eroding from a hillside burned by wildfire', bucket: 'nonpoint' },
          { id: 'n3', text: 'Pollutants settling out of the air onto a lake', bucket: 'nonpoint' },
        ],
        hint: 'Can you point to one specific spot where the pollution enters the water? If it comes from a broad area, it is diffuse.',
        explanation: 'Point sources discharge from an identifiable conveyance (pipe, ditch, tunnel) and need EPA NPDES permits. Nonpoint pollution comes from rain, snowmelt or irrigation water moving across and through the land, or from the air, picking up pollutants from a wide area. EPA calls it the leading remaining cause of U.S. water-quality problems.',
      },
    ],
  },
]);
