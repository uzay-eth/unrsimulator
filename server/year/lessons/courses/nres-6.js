// Course nres-6 "NRES 410 · Forestry, Rangelands & Wildlife Habitat" (Natural Resources & Environmental Science).
// Four interactive upper-division lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const AMBER = '#f5b942';
const ROSE = '#fb7185';
const CYAN = '#4fc3f7';
const EMERALD = '#34d399';

export default Object.freeze([
  {
    courseId: 'nres-6',
    session: 1,
    title: 'Forest Stand Structure, Basal Area & Fuel Treatments',
    skill: 'Assess forest stand density via basal area and design ladder-fuel thinning prescriptions to protect Sierra conifer canopies.',
    brief: 'Foresters describe stand structure across vertical canopy strata—overstory crowns, midstory trees, understory saplings, and surface duff—and quantify tree density using basal area, the sum of trunk cross-sectional areas measured at breast height (1.37 m) per hectare. A century of fire suppression packed many Sierra Nevada ponderosa and Jeffrey pine forests with dense shade-tolerant fir saplings that act as ladder fuels, carrying surface flames into tall crowns. Shaded fuel breaks and "thinning from below" lower basal area and raise canopy base height while retaining large fire-resilient pines.',
    source: 'USDA Forest Service, General Technical Reports on Sierra Nevada Fuels Treatments & Stand Density; Society of American Foresters Forestry Handbook.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This vertical stand profile contrasts a dense untreated Sierra pine stand (left) with a thinned shaded fuel break (right). Label the numbered structural elements.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Ground & surface duff layer
            { tag: 'rect', x: 16, y: 172, width: 328, height: 10, fill: '#92400e', stroke: AMBER, strokeWidth: 1 },
            { tag: 'rect', x: 16, y: 182, width: 328, height: 12, fill: '#44403c' },
            // Left untreated tall pine
            { tag: 'rect', x: 64, y: 88, width: 12, height: 86, fill: '#78350f' },
            { tag: 'polygon', points: '34,96 70,38 106,96', fill: '#166534', stroke: EMERALD, strokeWidth: 1.5 },
            // Dense ladder-fuel fir saplings on left
            { tag: 'rect', x: 118, y: 126, width: 8, height: 48, fill: '#78350f' },
            { tag: 'polygon', points: '94,160 122,92 150,160', fill: '#9f1239', stroke: ROSE, strokeWidth: 1.5 },
            { tag: 'polygon', points: '132,166 154,114 176,166', fill: '#9f1239', stroke: ROSE, strokeWidth: 1.5 },
            // Divider line
            { tag: 'line', x1: 188, y1: 30, x2: 188, y2: 166, stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '5,5' },
            // Right thinned tall pines (open understory)
            { tag: 'rect', x: 268, y: 88, width: 14, height: 86, fill: '#78350f' },
            { tag: 'polygon', points: '234,96 275,38 316,96', fill: '#15803d', stroke: EMERALD, strokeWidth: 1.5 },
            // DBH measurement band at breast height (1.37 m)
            { tag: 'line', x1: 256, y1: 146, x2: 294, y2: 146, stroke: CYAN, strokeWidth: 3 },
            // Top & bottom labels far from hotspots
            { tag: 'text', x: 98, y: 18, text: 'Untreated Dense Stand', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 274, y: 18, text: 'Thinned Fuel Break', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Sierra Nevada Pine Stand Structure', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'overstory', x: 275, y: 70, label: 'Overstory fire-resilient pine canopy' },
          { id: 'ladder', x: 122, y: 126, label: 'Ladder fuels bridging to crowns' },
          { id: 'dbh', x: 275, y: 146, label: 'Breast height (1.37 m) for basal area' },
          { id: 'surface', x: 188, y: 176, label: 'Surface litter and duff layer' },
        ],
        distractors: ['Permafrost active layer', 'Riparian beaver dam'],
        hint: 'Notice the red understory saplings bridging flames up on the left, the blue trunk measurement mark on the right, and the brown litter bed at ground level.',
        explanation: 'Removing understory ladder fuels raises canopy base height beneath large fire-resistant overstory pines. Foresters measure trunk diameter at 1.37 m (breast height) to track stand basal area while also managing surface litter.',
      },
      {
        type: 'quiz',
        prompt: 'What is the primary ecological goal of "thinning from below" in an overgrown Sierra Nevada ponderosa pine stand?',
        choices: [
          'Harvesting the largest old-growth pines first while leaving dense saplings untouched',
          'Removing small-diameter understory trees that act as ladder fuels while retaining large thick-barked overstory pines',
          'Clearing every tree to create a permanent bare-soil parking strip',
          'Planting denser white fir seedlings underneath mature pines',
        ],
        answer: 1,
        hint: 'Ask which trees carry low surface flames up into high crowns, and which trees best survive low-intensity fire.',
        explanation: 'Thinning from below removes smaller, shade-tolerant understory trees that connect ground fuels to the upper canopy, reducing stand basal area and leaving mature, thick-barked pines that readily survive surface fires.',
      },
      {
        type: 'sim',
        prompt: 'An overgrown Jeffrey pine stand starts with basal area 52 m²/ha and dangerously low canopy base height (1.5 m). Adjust small-tree ladder removal and mid-canopy thinning to reach a healthy basal area of 20–30 m²/ha and raise canopy base height to at least 4.5 m.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'basalArea', label: 'Residual Basal Area', bias: 52, weights: { thinSmall: -0.12, thinMed: -0.4 }, unit: 'm²/ha', decimals: 1, gaugeMax: 60 },
            { id: 'crownBaseM', label: 'Canopy Base Height', bias: 1.5, weights: { thinSmall: 0.04, thinMed: 0.01 }, unit: 'm', decimals: 1, gaugeMax: 7 },
          ],
        },
        goalText: 'Bring Residual Basal Area into 20–30 m²/ha while raising Canopy Base Height to 4.5 m or higher.',
        controls: [
          { id: 'thinSmall', label: 'Understory ladder removal', min: 0, max: 100, step: 10, initial: 0, unit: '%' },
          { id: 'thinMed', label: 'Mid-canopy thinning', min: 0, max: 60, step: 10, initial: 0, unit: '%' },
        ],
        check: {
          basalArea: { min: 20, max: 30 },
          crownBaseM: { min: 4.5 },
        },
        solution: { thinSmall: 80, thinMed: 40 },
        hint: 'Understory ladder removal raises canopy base height fastest, while moderate mid-canopy thinning brings overall basal area down into the 20–30 m²/ha target band.',
        explanation: 'Removing 80% of small ladder fuels and 40% of mid-canopy stems lowers basal area to 26.4 m²/ha and lifts canopy base height to 5.1 m—allowing mature pines to withstand drought and surface fire.',
      },
    ],
  },
  {
    courseId: 'nres-6',
    session: 2,
    title: 'Western Rangeland Ecology & Grazing Capacity',
    skill: 'Calculate sustainable rangeland stocking rates in Animal Unit Months (AUMs) and apply rotational grazing and riparian protections.',
    brief: 'More than half of Nevada consists of sagebrush-steppe and salt-desert rangelands grazed by livestock and native ungulates. Rangeland managers measure forage supply in Animal Unit Months (AUMs)—the forage needed to support one 1,000-lb cow with calf for a month (~400 kg air-dry forage). To keep deep-rooted perennial bunchgrasses like bluebunch wheatgrass healthy, managers follow the "take half, leave half" proper-use rule (50% utilization), pair deferred-rotation pastures so plants can set seed, and fence riparian buffers along vulnerable desert streams.',
    source: 'USDA Natural Resources Conservation Service (NRCS), National Range and Pasture Handbook; Bureau of Land Management (BLM) Rangeland Health Standards; UNR Extension Rangeland guides.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A 1,000-hectare Great Basin allotment grows 400 kg/ha of usable perennial bunchgrass forage. Using a 50% proper-use factor ("take half, leave half") and 400 kg of forage per AUM, what is the sustainable annual stocking capacity?',
        choices: [
          '200 AUMs',
          '500 AUMs',
          '1,000 AUMs',
          '2,000 AUMs',
        ],
        answer: 1,
        hint: 'Multiply total hectares by forage per hectare, multiply by 0.50 for proper use, and divide by 400 kg per AUM.',
        explanation: 'Total forage is 1,000 ha × 400 kg/ha = 400,000 kg. Applying the 50% proper-use factor leaves 200,000 kg available for grazing; dividing by 400 kg/AUM yields exactly 500 AUMs.',
      },
      {
        type: 'sort',
        prompt: 'Sort each field practice or ecological indicator into sustainable rangeland management or overgrazing degradation.',
        buckets: [
          { id: 'sust', label: 'Sustainable Rangeland Management' },
          { id: 'over', label: 'Overgrazing & Degradation Sign' },
        ],
        items: [
          { id: 'rot', text: 'Deferred-rotation schedule resting key pastures during spring seed set', bucket: 'sust' },
          { id: 'rip', text: 'Fenced riparian exclosure with off-stream stock watering troughs', bucket: 'sust' },
          { id: 'half', text: 'Moving cattle when 50% of key perennial bunchgrass height is grazed', bucket: 'sust' },
          { id: 'cont', text: 'Continuous season-long congregation of herds along one meadow creek', bucket: 'over' },
          { id: 'incise', text: 'Trampled streambanks, widening bare soil patches, and gully erosion', bucket: 'over' },
          { id: 'annuals', text: 'Loss of native bunchgrasses replaced by annual weeds and unpalatable shrubs', bucket: 'over' },
        ],
        hint: 'Ask whether the practice gives perennial root systems time to recover and protects creek banks, or strips cover repeatedly.',
        explanation: 'Rotational rest, off-stream watering, and 50% utilization preserve deep-rooted bunchgrasses and stable streambanks. Continuous grazing near water degrades riparian corridors and shifts plant communities toward bare soil and weeds.',
      },
      {
        type: 'sim',
        prompt: 'Allocate a 400-AUM annual grazing capacity across four seasonal pastures. Protect spring-growing bunchgrasses (Spring Bench <= 20%), use Summer Upland for at least 25%, and keep at least 25% in Rested Reserve for drought resilience.',
        formula: 'budget',
        params: {
          totalBudget: 400,
          unit: 'AUM',
          categories: [
            { id: 'spring', label: 'Spring Bench' },
            { id: 'summer', label: 'Summer Upland' },
            { id: 'fall', label: 'Fall Meadow' },
            { id: 'rest', label: 'Rested Reserve' },
          ],
        },
        goalText: 'Allocate all 400 AUMs with Spring Bench <= 20%, Summer Upland >= 25%, and Rested Reserve >= 25%.',
        controls: [
          { id: 'spring', label: 'Spring Bench pasture', min: 0, max: 200, step: 20, initial: 160, unit: 'AUM' },
          { id: 'summer', label: 'Summer Upland pasture', min: 0, max: 200, step: 20, initial: 120, unit: 'AUM' },
          { id: 'fall', label: 'Fall Meadow pasture', min: 0, max: 200, step: 20, initial: 120, unit: 'AUM' },
          { id: 'rest', label: 'Rested Reserve pasture', min: 0, max: 200, step: 20, initial: 0, unit: 'AUM' },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_spring: { max: 20 },
          pct_summer: { min: 25 },
          pct_rest: { min: 25 },
        },
        solution: { spring: 60, summer: 140, fall: 100, rest: 100 },
        hint: 'Keep Spring Bench at 80 AUMs or less, set Rested Reserve to at least 100 AUMs, put at least 100 AUMs in Summer Upland, and make all four sum to 400.',
        explanation: 'Shifting heavy pressure off spring pastures and banking 100 AUMs (25%) in a rested reserve lets perennial bunchgrasses complete flowering and root recharge before winter dormancy.',
      },
    ],
  },
  {
    courseId: 'nres-6',
    session: 3,
    title: 'Wildlife Habitat Suitability, Telemetry & Migration Corridors',
    skill: 'Interpret GPS telemetry movement data, habitat suitability factors, edge effects, and highway wildlife crossing designs.',
    brief: 'Western wildlife such as Great Basin mule deer depend on connected seasonal ranges, migrating each autumn from snow-buried mountain aspen meadows down to lower-elevation sagebrush and bitterbrush winter range. Biologists track these routes with GPS telemetry collars and score landscapes with Habitat Suitability Indices (food, water, thermal cover, and disturbance). Expanding highways slice corridors and create edge effects—zones of noise, invasive weeds, and higher predation. Vegetated wildlife overpasses paired with directional exclusion fencing restore safe passage across major interstates like Nevada\'s I-80 and US-93.',
    source: 'Nevada Department of Wildlife (NDOW), Mule Deer Migration Corridor Reports; USGS Western Ecological Research Center; USDA Forest Service Wildlife Crossing Guidelines.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This landscape map shows a Great Basin mule deer seasonal migration corridor bisected by an interstate highway. Label each numbered habitat feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // High-elevation forested summer range (left)
            { tag: 'rect', x: 20, y: 32, width: 120, height: 158, rx: 8, fill: '#14532d', stroke: EMERALD, strokeWidth: 1.5 },
            // Low-elevation sagebrush winter range (right)
            { tag: 'rect', x: 222, y: 32, width: 118, height: 158, rx: 8, fill: '#713f12', stroke: AMBER, strokeWidth: 1.5 },
            // Road edge disturbance buffer strips
            { tag: 'rect', x: 148, y: 32, width: 66, height: 158, fill: '#7f1d1d', opacity: 0.4 },
            // Highway asphalt corridor
            { tag: 'rect', x: 166, y: 32, width: 30, height: 158, fill: '#334155', stroke: '#94a3b8', strokeWidth: 1.5 },
            { tag: 'line', x1: 181, y1: 36, x2: 181, y2: 186, stroke: AMBER, strokeWidth: 1.5, strokeDasharray: '6,5' },
            // Exclusion fencing lines flanking road
            { tag: 'line', x1: 158, y1: 34, x2: 158, y2: 92, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 158, y1: 124, x2: 158, y2: 188, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 204, y1: 34, x2: 204, y2: 92, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 204, y1: 124, x2: 204, y2: 188, stroke: ROSE, strokeWidth: 2 },
            // Vegetated wildlife overpass spanning highway
            { tag: 'rect', x: 154, y: 92, width: 54, height: 32, rx: 4, fill: '#15803d', stroke: CYAN, strokeWidth: 2 },
            // Migration path dashed line through overpass
            { tag: 'line', x1: 96, y1: 108, x2: 266, y2: 108, stroke: CYAN, strokeWidth: 2, strokeDasharray: '5,4' },
            // Top & bottom labels well clear of hotspots
            { tag: 'text', x: 78, y: 18, text: 'Mountain Range', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 181, y: 18, text: 'Interstate', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 282, y: 18, text: 'Basin Floor', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Mule Deer Seasonal Migration Corridor', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'summer', x: 74, y: 108, label: 'High-elevation summer forage range' },
          { id: 'overpass', x: 181, y: 108, label: 'Vegetated wildlife overpass' },
          { id: 'edge', x: 181, y: 166, label: 'Road-edge barrier and fence zone' },
          { id: 'winter', x: 288, y: 108, label: 'Low-elevation winter sagebrush range' },
        ],
        distractors: ['Hydroelectric spillway', 'Mine tailings impoundment'],
        hint: 'Follow the dashed blue migration arrow from the green mountain summer zone, over the vegetated highway bridge, into the tan valley winter range.',
        explanation: 'Mule deer migrate between green high-elevation summer forage and snow-free winter sagebrush range. Tall exclusion fences along the road-edge zone funnel herds safely across the vegetated wildlife overpass.',
      },
      {
        type: 'quiz',
        prompt: 'Why do transportation agencies pair highway wildlife overpasses with 2.4-meter exclusion fencing extending several kilometers along both approaches?',
        choices: [
          'To keep wildlife from ever leaving their summer mountain meadows',
          'To block animals from stepping into traffic lanes and funnel them directly onto the safe overpass',
          'To prevent snow from drifting across the highway asphalt',
          'To double vehicle speed limits along the migration corridor',
        ],
        answer: 1,
        hint: 'Without a guiding barrier, deer following habit will still attempt to cross directly over the pavement.',
        explanation: 'Studies across Nevada and Wyoming show that overpasses paired with miles of directional fencing cut deer–vehicle collisions by 80–90% by guiding herds onto the crossing structure rather than across active lanes.',
      },
      {
        type: 'sort',
        prompt: 'Sort each wildlife ecology tool or concept into movement tracking or habitat suitability and edge assessment.',
        buckets: [
          { id: 'track', label: 'Telemetry & Movement Tracking' },
          { id: 'hab', label: 'Habitat Quality & Edge Effects' },
        ],
        items: [
          { id: 'gps', text: 'Satellite GPS collar logging deer coordinates every two hours', bucket: 'track' },
          { id: 'vhf', text: 'Handheld VHF radio antenna triangulating a collared sage-grouse', bucket: 'track' },
          { id: 'bottle', text: 'Pinpointing narrow stopover bottlenecks along a 150-km migration route', bucket: 'track' },
          { id: 'thermal', text: 'Canopy closure providing winter thermal cover and snow interception', bucket: 'hab' },
          { id: 'bitter', text: 'Density of nutritious bitterbrush shrubs on south-facing winter slopes', bucket: 'hab' },
          { id: 'pred', text: 'Elevated songbird nest predation along fragmented road margins', bucket: 'hab' },
        ],
        hint: 'Separate instruments and analyses that follow where animals travel from metrics that measure forage, shelter, and edge disturbance.',
        explanation: 'GPS collars, VHF triangulation, and bottleneck mapping reveal how animals move across space. Thermal cover, winter shrub forage, and road-edge predation rates evaluate whether habitats actually support survival and reproduction.',
      },
    ],
  },
  {
    courseId: 'nres-6',
    session: 4,
    title: 'Prescribed Fire Planning & Post-Fire Watershed Recovery',
    skill: 'Evaluate prescribed-burn weather windows and select Burned Area Emergency Response (BAER) treatments to stabilize hydrophobic burned soils.',
    brief: 'Managers use planned prescribed fire to reduce surface fuels safely, igniting only inside a strict weather prescription window—balanced relative humidity, mild winds, and dry-enough surface fuels so flames stay low without scorching overstory crowns. When severe wildfires burn hot, volatilized plant resins condense just beneath the soil surface as a waxy hydrophobic (water-repellent) layer that blocks infiltration and triggers flash runoff. Post-fire Burned Area Emergency Response (BAER) teams stabilize steep slopes using aerial straw or wood-chip mulching, contour erosion barriers, and native reseeding before winter storms arrive.',
    source: 'USDA Forest Service, Burned Area Emergency Response (BAER) Handbook & Prescribed Fire Planning Guide; National Interagency Fire Center (NIFC).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why can even a moderate autumn rainstorm trigger destructive debris flows on a mountain watershed right after a high-severity forest fire?',
        choices: [
          'Ash absorbs ten times its weight in water and stops all surface runoff',
          'Intense heat creates a subsurface hydrophobic soil layer and strips canopy cover, causing rapid overland sheet runoff and erosion',
          'Wildfire freezes groundwater solid down to 20 meters depth',
          'Burned tree roots immediately pump excess water uphill',
        ],
        answer: 1,
        hint: 'Think about what happens to rainwater when waxy heat-distilled resins seal soil pores just below the ash.',
        explanation: 'Severe fire vaporizes organic waxes from litter that re-condense in cooler soil millimeters below, forming a water-repellent hydrophobic crust. With protective vegetation gone, rain runs rapidly off the surface and scours gullies and debris flows.',
      },
      {
        type: 'sort',
        prompt: 'Classify each management action as pre-fire prescribed burn planning or post-fire BAER watershed recovery.',
        buckets: [
          { id: 'rx', label: 'Prescribed Burn Planning' },
          { id: 'baer', label: 'Post-Fire BAER Recovery' },
        ],
        items: [
          { id: 'rhwin', text: 'Verifying forecast relative humidity, wind speed, and 10-hour fuel moisture', bucket: 'rx' },
          { id: 'smoke', text: 'Obtaining air-quality smoke dispersion clearance before ignition', bucket: 'rx' },
          { id: 'lines', text: 'Cutting hand containment lines and staging water engines around the unit', bucket: 'rx' },
          { id: 'mulch', text: 'Spreading certified weed-free straw or wood-chip mulch on steep burned slopes', bucket: 'baer' },
          { id: 'wattles', text: 'Installing contour-felled logs and straw wattles to slow hillslope runoff', bucket: 'baer' },
          { id: 'reseed', text: 'Seeding native perennial bunchgrasses before winter snowpack stabilizes soil', bucket: 'baer' },
        ],
        hint: 'Ask whether the step prepares for a controlled intentional burn or stabilizes raw burned hillslopes after a wildfire.',
        explanation: 'Prescribed fire planning verifies weather windows, smoke transport, and containment lines before ignition. Post-fire BAER teams apply mulch, contour erosion barriers, and native seed to protect soils and downstream drinking-water intakes.',
      },
      {
        type: 'sim',
        prompt: 'You are reviewing morning weather for a Sierra pine prescribed burn. Adjust relative humidity and mid-flame wind speed to stay inside the safe burn window: flame length between 0.6 and 1.5 m (hot enough to consume litter without crowning) and crown scorch index at or below 50.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'flameLenM', label: 'Predicted Flame Length', bias: 1.6, weights: { relHumidity: -0.03, windKmh: 0.08 }, unit: 'm', decimals: 2, gaugeMax: 4 },
            { id: 'scorchRisk', label: 'Crown Scorch Index', bias: 70, weights: { relHumidity: -1.2, windKmh: 1.5 }, unit: 'pts', decimals: 0, gaugeMax: 100 },
          ],
        },
        goalText: 'Find a prescription window with Flame Length in 0.60–1.50 m and Crown Scorch Index at 50 pts or lower.',
        controls: [
          { id: 'relHumidity', label: 'Relative humidity', min: 10, max: 60, step: 5, initial: 15, unit: '%' },
          { id: 'windKmh', label: 'Mid-flame wind speed', min: 0, max: 35, step: 5, initial: 30, unit: 'km/h' },
        ],
        check: {
          flameLenM: { min: 0.6, max: 1.5 },
          scorchRisk: { max: 50 },
        },
        solution: { relHumidity: 35, windKmh: 10 },
        hint: 'Too dry and windy drives severe crown scorch, while humidity too high with zero wind lets the fire fizzle below 0.6 m. Aim for moderate humidity (35–45%) and gentle wind (5–10 km/h).',
        explanation: 'At 35% relative humidity and 10 km/h wind, predicted flame length holds at 1.35 m with a scorch index of 43—inside prescription so flames cleanly reduce surface needles while keeping mature pine crowns healthy.',
      },
    ],
  },
]);
