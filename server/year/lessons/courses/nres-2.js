// Course pack: nres-2 Watershed & Ecology Methods (Natural Resources & Environmental Science, CABNR).
// Four Reno-day sessions, three interactive mini-game steps each; all four game types appear across the course.
// Builds on nres-1 (Truckee watershed, energy flow, soil horizons, salinity and NPS pollution) with field and lab methods.
// Numbers marked "illustrative" are made up for practice.

const BG = { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' };
const PANEL = '#16324f';
const WATER = 'rgba(74,163,223,0.28)';
const CYAN = '#4aa3df';
const AMBER = '#ffd166';
const MINT = '#6bcf7f';
const ROSE = '#ff6b6b';
const INK = '#e2e8f0';
const MUTED = '#8fb3d9';
const SOIL = '#a07c4a';

// Stream cross-section for the midsection discharge method (bank to bank at x = 45..315, surface at y = 60).
const BED = '45,60 70,120 110,155 150,168 210,170 250,160 290,125 315,60';
const VERTICALS = [[90, 137.5], [135, 163], [180, 169], [225, 166], [270, 143]];

// Vegetation plot with a transect and four quadrats; plants are small dots.
const QUADRAT_X = [80, 150, 220, 290];
const PLANTS = [[290, 112], [146, 120], [180, 165], [100, 62], [250, 72], [62, 160], [300, 172], [205, 148], [122, 180], [270, 150]];

export default Object.freeze([
  {
    courseId: 'nres-2',
    session: 1,
    title: 'Measuring Stream Discharge',
    skill: 'Compute stream discharge with Q = A x v, read a midsection measurement layout, and predict how water management changes flow.',
    brief: 'Discharge (Q) is the volume of water passing a cross-section each second: Q = cross-sectional area x average velocity, in cubic meters per second. Hydrologists use the midsection method: they stretch a tape from bank to bank, divide the channel into subsections, measure depth and velocity at a vertical in each one, and add up width x depth x velocity. In shallow water the meter sits at 0.6 of the depth below the surface, where velocity is close to the vertical\'s average.',
    source: 'Turnipseed & Sauer, "Discharge Measurements at Gaging Stations", USGS Techniques and Methods 3-A8 (2010); USGS Water Science School, "How Streamflow is Measured".',
    steps: [
      {
        type: 'quiz',
        prompt: 'Illustrative numbers: a stream section is 5 m wide, averages 0.4 m deep, and the water moves at an average of 0.6 m/s. What is the discharge?',
        choices: ['1.2 cubic meters per second', '3.0 cubic meters per second', '0.24 cubic meters per second', '6.0 cubic meters per second'],
        answer: 0,
        hint: 'First find the cross-sectional area (width x depth), then multiply by the average velocity.',
        explanation: 'A = 5 m x 0.4 m = 2.0 square meters, and Q = 2.0 x 0.6 m/s = 1.2 cubic meters per second. Using the surface speed of a float instead of the average velocity would overestimate Q, because water near the bed moves slower.',
      },
      {
        type: 'diagram',
        prompt: 'This cross-section shows a midsection discharge measurement, looking downstream. Label the wetted width, the current meter, one subsection, and the streambed.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'polygon', points: BED, fill: WATER, stroke: 'none' },
            { tag: 'polyline', points: BED, fill: 'none', stroke: SOIL, strokeWidth: 3 },
            { tag: 'line', x1: 30, y1: 60, x2: 330, y2: 60, stroke: CYAN, strokeWidth: 2 },
            ...VERTICALS.map(([x, yb]) => ({ tag: 'line', x1: x, y1: 60, x2: x, y2: yb, stroke: MUTED, strokeWidth: 1, strokeDasharray: '3 3' })),
            { tag: 'rect', x: 157.5, y: 60, width: 45, height: 109, fill: 'none', stroke: AMBER, strokeWidth: 2, strokeDasharray: '5 3' },
            { tag: 'line', x1: 50, y1: 46, x2: 310, y2: 46, stroke: INK, strokeWidth: 1.5 },
            { tag: 'polygon', points: '45,46 53,42 53,50', fill: INK },
            { tag: 'polygon', points: '315,46 307,42 307,50', fill: INK },
            { tag: 'ellipse', cx: 135, cy: 122, rx: 9, ry: 5, fill: ROSE },
            { tag: 'polygon', points: '144,122 151,116 151,128', fill: ROSE },
          ],
        },
        hotspots: [
          { id: 'width', label: 'Wetted width (bank to bank)', x: 250, y: 46 },
          { id: 'meter', label: 'Current meter at 0.6 of depth', x: 135, y: 122 },
          { id: 'subsection', label: 'One subsection (width x depth)', x: 180, y: 100 },
          { id: 'bed', label: 'Streambed', x: 240, y: 162 },
        ],
        distractors: ['Stilling well'],
        hint: 'The tape spans the water from one bank to the other; dashed verticals split the channel into strips; the meter hangs on a vertical a little more than halfway down.',
        explanation: 'Each dashed vertical is a measuring station. The meter on the 135 vertical sits 0.6 of the way down from the surface, where speed is close to the average for that vertical. Q is the sum, over subsections like the boxed one, of width x depth x velocity.',
      },
      {
        type: 'sort',
        prompt: 'Sort each event by how it changes discharge at a gage downstream.',
        buckets: [
          { id: 'up', label: 'Discharge increases' },
          { id: 'down', label: 'Discharge decreases' },
        ],
        items: [
          { id: 'melt', text: 'Spring snowmelt runs off the Sierra Nevada', bucket: 'up' },
          { id: 'storm', text: 'A summer thunderstorm adds runoff from streets', bucket: 'up' },
          { id: 'release', text: 'An upstream reservoir releases stored water', bucket: 'up' },
          { id: 'derby', text: 'Water is diverted into the Truckee Canal at Derby Dam', bucket: 'down' },
          { id: 'drought', text: 'Drought lowers groundwater feeding the stream', bucket: 'down' },
          { id: 'storage', text: 'A reservoir stores spring runoff for summer use', bucket: 'down' },
        ],
        hint: 'Discharge is the water actually in the channel at the gage. Ask whether each event adds water upstream of the gage or takes it away.',
        explanation: 'Snowmelt, storm runoff and reservoir releases add water. Derby Dam diverts Truckee River water to the Newlands Project, and drought cuts the groundwater baseflow that sustains summer flow. A reservoir holding runoff also lowers flow downstream until it is released.',
      },
    ],
  },
  {
    courseId: 'nres-2',
    session: 2,
    title: 'Dissolved Oxygen, BOD and Water Quality Testing',
    skill: 'Explain what controls dissolved oxygen, set up a valid BOD5 test dilution, and interpret water-quality field indicators.',
    brief: 'Fish and aquatic insects need dissolved oxygen (DO). Cold water holds more of it: about 14.6 mg/L at 0 degrees C but only about 8.3 mg/L at 25 degrees C. Bacteria breaking down organic waste use up oxygen, measured as biochemical oxygen demand (BOD). In the standard 5-day test (BOD5), a diluted sample sits in a sealed 300 mL bottle at 20 degrees C in the dark, and the drop in DO is measured. The test is valid only if DO falls by at least 2.0 mg/L and at least 1.0 mg/L remains.',
    source: 'Standard Methods for the Examination of Water and Wastewater, Method 5210 B "5-Day BOD Test"; U.S. EPA, Volunteer Stream Monitoring: A Methods Manual (EPA 841-B-97-003), ch. 5.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why does a warm, slow stretch of river in August usually hold less dissolved oxygen than a cold mountain stream?',
        choices: [
          'Cold water can hold more dissolved oxygen than warm water, and turbulence adds more',
          'Warm water contains more oxygen atoms in each water molecule',
          'Fish add oxygen to cold water when they breathe',
          'Sunlight removes all oxygen from water',
        ],
        answer: 0,
        hint: 'Think of a soda: does it lose its fizz faster when warm or when cold?',
        explanation: 'Gases dissolve better in cold water, so saturation falls from about 14.6 mg/L at 0 degrees C to about 8.3 mg/L at 25 degrees C. Riffles mix in air, while warm, slow pools hold less and can drop further at night when algae stop photosynthesizing.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative numbers: wastewater with an expected BOD of about 150 mg/L goes into a 300 mL BOD bottle, topped up with aerated dilution water starting at 8.5 mg/L DO. Choose a sample volume that gives a valid test.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'depletion', label: 'Expected DO drop in 5 days', unit: 'mg/L', bias: 0, weights: { sampleMl: 0.5 }, decimals: 1, gaugeMax: 15 },
            { id: 'residual', label: 'DO left after 5 days', unit: 'mg/L', bias: 8.5, weights: { sampleMl: -0.5 }, decimals: 1, gaugeMax: 8.5 },
          ],
        },
        goalText: 'Make the DO drop at least 2.0 mg/L while keeping at least 1.0 mg/L of oxygen left in the bottle.',
        controls: [
          { id: 'sampleMl', label: 'Wastewater sample in bottle (mL)', min: 0, max: 30, step: 1, initial: 0 },
        ],
        check: { depletion: { min: 2 }, residual: { min: 1 } },
        solution: { sampleMl: 10 },
        hint: 'DO drop = BOD x (sample mL / 300 mL) = 150 x V / 300 = 0.5 x V. You need 0.5V >= 2 and 8.5 - 0.5V >= 1.',
        explanation: 'Any volume from 4 to 15 mL works: 10 mL gives a 5.0 mg/L drop with 3.5 mg/L left. Too little sample and the drop is too small to measure reliably; too much and the bottle runs out of oxygen, so the true BOD is unknown.',
      },
      {
        type: 'sort',
        prompt: 'Sort these field and lab results into signs of a healthy stream or warning signs.',
        buckets: [
          { id: 'healthy', label: 'Healthy stream signs' },
          { id: 'warning', label: 'Warning signs' },
        ],
        items: [
          { id: 'do', text: 'Dissolved oxygen near saturation all day', bucket: 'healthy' },
          { id: 'ept', text: 'Many mayfly, stonefly and caddisfly larvae', bucket: 'healthy' },
          { id: 'shade', text: 'Shaded, cool water under streamside trees', bucket: 'healthy' },
          { id: 'algae', text: 'Thick algal mats and green, cloudy water', bucket: 'warning' },
          { id: 'banks', text: 'Eroding, undercut banks with bare soil', bucket: 'warning' },
          { id: 'bod', text: 'High BOD just below a wastewater outfall', bucket: 'warning' },
        ],
        hint: 'Healthy streams are cool, oxygen-rich and support pollution-sensitive insects. Excess nutrients, sediment and organic waste all lower oxygen or smother habitat.',
        explanation: 'High DO, EPT insects (mayflies, stoneflies, caddisflies, which need clean, oxygen-rich water) and shade are good signs. Algal mats point to excess nutrients, bare banks to erosion and sediment, and high BOD to organic waste that will draw down oxygen.',
      },
    ],
  },
  {
    courseId: 'nres-2',
    session: 3,
    title: 'Quadrat Sampling and Population Estimates',
    skill: 'Lay out transects and quadrats, plan how many quadrats a survey needs, and scale quadrat counts up to a population estimate.',
    brief: 'Ecologists rarely count every plant. Instead they lay out a transect (a measured line) or random points, place quadrats (square frames of known area) along it, and count what falls inside. Density = total count / total area sampled, and multiplying by the study area gives a population estimate. Because quadrats vary, the estimate has a margin of error that shrinks with the square root of the number of quadrats, so planning a survey means choosing enough of them.',
    source: 'BLM/USFS/NRCS, Sampling Vegetation Attributes, Interagency Technical Reference 1734-4 (1999); OpenStax, Biology 2e, 45.1 "Population Demography" (quadrats).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This sketch shows a vegetation survey plot from above. Label the transect, a quadrat frame, a plant that will be counted, a plant that will not be sampled, and the plot boundary.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'rect', x: 40, y: 40, width: 280, height: 150, fill: '#13261a', stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 48, y1: 115, x2: 312, y2: 115, stroke: AMBER, strokeWidth: 2, strokeDasharray: '6 3' },
            ...QUADRAT_X.map((x) => ({ tag: 'rect', x: x - 12, y: 103, width: 24, height: 24, fill: 'none', stroke: CYAN, strokeWidth: 2 })),
            ...PLANTS.map(([x, y]) => ({ tag: 'circle', cx: x, cy: y, r: 3.5, fill: MINT })),
          ],
        },
        hotspots: [
          { id: 'transect', label: 'Transect line', x: 115, y: 115 },
          { id: 'quadrat', label: 'Quadrat frame', x: 220, y: 103 },
          { id: 'counted', label: 'Plant counted (inside a quadrat)', x: 290, y: 112 },
          { id: 'missed', label: 'Plant not sampled', x: 180, y: 165 },
          { id: 'boundary', label: 'Study plot boundary', x: 180, y: 40 },
        ],
        distractors: ['Pitfall trap'],
        hint: 'The dashed line is laid out first; square frames are placed along it at set intervals; only plants inside a frame are recorded.',
        explanation: 'Quadrats spaced along a transect sample the plot systematically. Only plants inside a frame are counted, and the estimate scales those counts to the whole plot, so plants between frames are represented, not ignored.',
      },
      {
        type: 'quiz',
        prompt: 'Illustrative numbers: you count 36 sagebrush plants in 9 quadrats, each 1 square meter, inside a 2,500 square-meter study plot. What is the estimated sagebrush population of the plot?',
        choices: ['10,000 plants', '90,000 plants', '900 plants', '400 plants'],
        answer: 0,
        hint: 'Find the density first (plants per square meter sampled), then multiply by the plot\'s area.',
        explanation: 'Density = 36 plants / 9 square meters = 4 per square meter, and 4 x 2,500 = 10,000 plants. Multiplying the raw count by the plot area (90,000) forgets that only 9 square meters were sampled.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative numbers: plant cover in a pilot survey varied with a standard deviation of 12 percentage points between quadrats. Choose how many quadrats to sample so the 95% margin of error on mean cover is at most 2 points.',
        formula: 'stats',
        params: { sigma: 12, z: 1.96, mu0: 0, unit: 'pts' },
        goalText: 'Find a number of quadrats that brings the 95% margin of error on mean plant cover to 2 percentage points or less.',
        controls: [
          { id: 'n', label: 'Quadrats sampled (n)', min: 5, max: 400, step: 5, initial: 5 },
        ],
        check: { moe: { max: 2 } },
        solution: { n: 140 },
        hint: 'MOE = 1.96 x 12 / sqrt(n). Solve sqrt(n) >= 1.96 x 12 / 2, then square it.',
        explanation: 'n >= (1.96 x 12 / 2)^2 = 11.76^2, about 138.3, so 140 quadrats gives MOE = 23.52 / sqrt(140), about 1.99 points. Halving the margin of error would take four times as many quadrats, which is why pilot data on variability matter.',
      },
    ],
  },
  {
    courseId: 'nres-2',
    session: 4,
    title: 'Restoration Budgets and Monitoring Design',
    skill: 'Allocate a restoration grant under its rules, match practices to the problems they fix, and choose a monitoring design that can show results.',
    brief: 'Watershed restoration turns a limited budget into on-the-ground practices: planting willows and fencing livestock out of riparian zones to stop bank erosion, and bioswales or permeable pavement to treat urban stormwater. Grants usually set rules for how money is split. To show a project worked, monitoring should compare the restored site with an untouched control site both before and after the work, a before-after-control-impact (BACI) design.',
    source: 'U.S. EPA, Handbook for Developing Watershed Plans to Restore and Protect Our Waters (EPA 841-B-08-002, 2008); Stewart-Oaten, Murdoch & Parker, Ecology 67 (1986), on BACI designs.',
    steps: [
      {
        type: 'sim',
        prompt: 'Illustrative grant: $50,000 for a creek project. The rules say spend at least $49,000 but no more than $50,000, give riparian planting at least 40 percent, and keep education to 20 percent or less. Split the money.',
        formula: 'budget',
        params: {
          totalBudget: 50000,
          unit: '$',
          categories: [
            { id: 'planting', label: 'Riparian planting' },
            { id: 'retrofit', label: 'Stormwater retrofit' },
            { id: 'education', label: 'Education' },
          ],
        },
        goalText: 'Spend $49,000-$50,000 with riparian planting at 40% or more and education at 20% or less.',
        controls: [
          { id: 'planting', label: 'Riparian planting ($)', min: 0, max: 50000, step: 1000, initial: 0 },
          { id: 'retrofit', label: 'Stormwater retrofit ($)', min: 0, max: 50000, step: 1000, initial: 0 },
          { id: 'education', label: 'Education ($)', min: 0, max: 50000, step: 1000, initial: 0 },
        ],
        check: { spent: { min: 49000, max: 50000 }, pct_planting: { min: 40 }, pct_education: { max: 20 } },
        solution: { planting: 25000, retrofit: 17000, education: 8000 },
        hint: '40 percent of $50,000 is $20,000 and 20 percent is $10,000. Give planting at least $20,000, education at most $10,000, and make the three add to $49,000-$50,000.',
        explanation: 'Planting $25,000 (50%), retrofit $17,000 and education $8,000 (16%) spends exactly $50,000 within all three rules. Each share is measured against the full $50,000 grant, and capping education leaves most of the money for work in and along the creek.',
      },
      {
        type: 'sort',
        prompt: 'Sort each restoration practice by the main problem it addresses.',
        buckets: [
          { id: 'erosion', label: 'Bank erosion and sediment' },
          { id: 'storm', label: 'Urban stormwater pollution' },
        ],
        items: [
          { id: 'willows', text: 'Planting willows along an eroding bank', bucket: 'erosion' },
          { id: 'fence', text: 'Fencing cattle out of the riparian zone', bucket: 'erosion' },
          { id: 'logs', text: 'Anchoring root wads to protect the outside of a bend', bucket: 'erosion' },
          { id: 'swale', text: 'Building a bioswale beside a parking lot', bucket: 'storm' },
          { id: 'pavement', text: 'Replacing asphalt with permeable pavement', bucket: 'storm' },
          { id: 'sweeping', text: 'Street sweeping before the rainy season', bucket: 'storm' },
        ],
        hint: 'Ask where the problem starts: at the channel edge, where banks and vegetation are damaged, or on hard city surfaces, where rain picks up pollutants and rushes into drains.',
        explanation: 'Roots, fencing and bank protection hold soil at the stream edge. Bioswales and permeable pavement let runoff soak in and be filtered, and street sweeping removes pollutants before rain washes them into storm drains.',
      },
      {
        type: 'quiz',
        prompt: 'Your team plants a creek reach and wants to show the project improved water quality. Which monitoring plan gives the strongest evidence?',
        choices: [
          'Measure the restored reach and an untouched control reach, both before and after the work (BACI)',
          'Measure the restored reach once, after the work is finished',
          'Measure the restored reach before and after, with no control reach',
          'Ask nearby residents whether the creek looks better',
        ],
        answer: 0,
        hint: 'Weather and flow change from year to year. How can you tell your project\'s effect apart from a wet year?',
        explanation: 'A control reach shows what would have happened anyway, for example after a wet winter, and before data show where each reach started. Comparing the change at the restored reach with the change at the control isolates the project\'s effect.',
      },
    ],
  },
]);
