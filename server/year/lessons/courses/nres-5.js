// Course nres-5 "NRES 210 · Environmental Pollution & Water Quality" (Natural Resources & Environmental Science, CO4/CO9).
// Four interactive college lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const AMBER = '#f5b942';
const ROSE = '#fb7185';
const CYAN = '#4fc3f7';
const EMERALD = '#34d399';

export default Object.freeze([
  {
    courseId: 'nres-5',
    session: 1,
    title: 'Nutrient Cycles & Cultural Eutrophication',
    skill: 'Explain how excess nitrogen, phosphorus, and fine sediment trigger algal blooms, deep-water hypoxia, and clarity loss in freshwater lakes.',
    brief: 'Nitrogen and phosphorus are essential plant nutrients, and in most freshwater lakes phosphorus acts as the limiting nutrient keeping algal growth in check. When fertilizer runoff, septic seepage, or urban stormwater delivers extra nutrients—cultural eutrophication—surface algae multiply into dense blooms. As those algae die and sink below the summer thermocline, decomposer bacteria consume dissolved oxygen faster than mixing can replenish it, creating hypoxic bottom waters. At Lake Tahoe, watershed managers target both phosphorus and ultra-fine urban sediment (<16 µm) to protect deep-blue optical clarity.',
    source: 'U.S. EPA, Nutrient Pollution & Lake Water Quality Guides; UC Davis Tahoe Environmental Research Center (TERC) State of the Lake; OpenStax Biology 2e, chapter 46.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This cross-section shows a thermally stratified lake undergoing cultural eutrophication. Label each numbered zone or driver.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Watershed slope on left
            { tag: 'polygon', points: '16,42 96,68 128,186 16,186', fill: '#57534e', stroke: '#a8a29e', strokeWidth: 1.5 },
            // Right shoreline
            { tag: 'polygon', points: '316,68 344,50 344,186 286,186', fill: '#57534e', stroke: '#a8a29e', strokeWidth: 1.5 },
            // Upper warm epilimnion water
            { tag: 'polygon', points: '96,68 316,68 302,124 112,124', fill: '#0284c7', opacity: 0.75 },
            // Lower cold hypoxic hypolimnion water
            { tag: 'polygon', points: '112,124 302,124 286,186 128,186', fill: '#1e1b4b', opacity: 0.9 },
            // Surface algal bloom mat
            { tag: 'rect', x: 120, y: 66, width: 170, height: 14, rx: 6, fill: '#15803d', stroke: EMERALD, strokeWidth: 1.5 },
            // Dashed thermocline line
            { tag: 'line', x1: 112, y1: 124, x2: 302, y2: 124, stroke: AMBER, strokeWidth: 2.5, strokeDasharray: '7,4' },
            // Runoff arrow into lake
            { tag: 'line', x1: 30, y1: 58, x2: 88, y2: 76, stroke: ROSE, strokeWidth: 3 },
            { tag: 'polygon', points: '98,79 86,70 83,82', fill: ROSE },
            // Sinking dead organic matter dots
            { tag: 'circle', cx: 155, cy: 100, r: 2.5, fill: EMERALD },
            { tag: 'circle', cx: 215, cy: 106, r: 2.5, fill: EMERALD },
            { tag: 'circle', cx: 185, cy: 138, r: 2.5, fill: AMBER },
            // Top & bottom labels clear of hotspots
            { tag: 'text', x: 52, y: 18, text: 'Watershed', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 218, y: 18, text: 'Stratified Lake Cross-Section', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Cultural Eutrophication & Deep-Water Hypoxia', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'runoff', x: 64, y: 74, label: 'Nutrient-rich watershed runoff' },
          { id: 'bloom', x: 196, y: 74, label: 'Surface algal bloom' },
          { id: 'thermocline', x: 274, y: 124, label: 'Thermocline density barrier' },
          { id: 'hypoxia', x: 196, y: 162, label: 'Hypoxic bottom water' },
        ],
        distractors: ['Artesian bedrock spring', 'Glacial terminal moraine'],
        hint: 'Follow the pathway from land to lake bottom: runoff enters at the shore, fuels green growth at the sunlit top, and sinks past the dashed temperature boundary into oxygen-starved deep water.',
        explanation: 'Runoff delivers phosphorus and nitrogen into the sunlit epilimnion, triggering an algal bloom. When dead algae sink below the dashed thermocline, bacterial decay depletes dissolved oxygen in the isolated hypolimnion.',
      },
      {
        type: 'quiz',
        prompt: 'Why do Lake Tahoe clarity restoration programs require stormwater basins that capture ultra-fine urban sediment (<16 µm) alongside phosphorus?',
        choices: [
          'Fine particles sink instantly to the bottom and have no effect on sunlight',
          'Ultra-fine particles stay suspended for months scattering light directly, and they carry attached phosphorus that fuels algae',
          'Fine urban dust turns lake water alkaline enough to dissolve trout gills',
          'Removing fine sediment warms the lake surface by 10 °C each summer',
        ],
        answer: 1,
        hint: 'Think about what makes alpine lake water cloudy: tiny suspended mineral grains plus microscopic phytoplankton.',
        explanation: 'Research at Lake Tahoe shows fine inorganic particles smaller than 16 micrometers remain suspended in the water column scattering light—accounting for over half of clarity loss—while also transporting bound phosphorus into the lake.',
      },
      {
        type: 'sort',
        prompt: 'Sort each limnological trait into whether it describes an oligotrophic or a eutrophic lake.',
        buckets: [
          { id: 'oligo', label: 'Oligotrophic (Low-Nutrient)' },
          { id: 'eutro', label: 'Eutrophic (Nutrient-Enriched)' },
        ],
        items: [
          { id: 'secchi', text: 'Deep Secchi-disk visibility exceeding 15–20 meters', bucket: 'oligo' },
          { id: 'lowp', text: 'Very low dissolved phosphorus and sparse phytoplankton biomass', bucket: 'oligo' },
          { id: 'coldfish', text: 'Well-oxygenated cold bottom water supporting lake trout', bucket: 'oligo' },
          { id: 'murky', text: 'Turbid green water with frequent late-summer cyanobacteria blooms', bucket: 'eutro' },
          { id: 'lowdo', text: 'Seasonal hypolimnetic oxygen depletion and fish kills', bucket: 'eutro' },
          { id: 'muck', text: 'Thick organic-rich bottom muck from rapid algal turnover', bucket: 'eutro' },
        ],
        hint: 'Contrast clear, cold, nutrient-poor mountain lakes like Tahoe with green, productive, nutrient-loaded lowland lakes.',
        explanation: 'Oligotrophic lakes have scarce nutrients, clear deep water, and oxygenated cold bottoms. Eutrophic lakes receive heavy nutrient loads that drive dense algal blooms, murky water, organic sediment buildup, and deep-water hypoxia.',
      },
    ],
  },
  {
    courseId: 'nres-5',
    session: 2,
    title: 'Air Quality, Fine Particulates (PM2.5) & Wildfire Smoke',
    skill: 'Distinguish primary from secondary air pollutants, interpret EPA AQI health bands, and evaluate indoor smoke mitigation.',
    brief: 'Air pollutants fall into two categories: primary pollutants emitted directly from a source (such as carbon monoxide, sulfur dioxide, and wildfire smoke particulates) and secondary pollutants created by chemical reactions in the atmosphere (such as ground-level ozone formed when NOx and VOCs react in sunlight). Fine particulates smaller than 2.5 micrometers (PM2.5) are the dominant health threat during western wildfire smoke events because they penetrate deep into lung alveoli. The U.S. EPA Air Quality Index (AQI) translates pollutant levels into a 0–500 health scale from Good (0–50) through Unhealthy (151–200) to Hazardous (301+).',
    source: 'U.S. EPA, AirNow AQI Basics & Particulate Matter (PM) Pollution; Washoe County Air Quality Management Division; OpenStax Environmental Science.',
    steps: [
      {
        type: 'sort',
        prompt: 'Classify each air pollutant as a primary pollutant (emitted directly) or a secondary pollutant (formed by atmospheric reactions).',
        buckets: [
          { id: 'primary', label: 'Primary Pollutant' },
          { id: 'secondary', label: 'Secondary Pollutant' },
        ],
        items: [
          { id: 'co', text: 'Carbon monoxide (CO) released from vehicle tailpipes', bucket: 'primary' },
          { id: 'soot', text: 'Direct wildfire smoke black carbon and PM2.5 ash', bucket: 'primary' },
          { id: 'so2', text: 'Sulfur dioxide (SO2) emitted from industrial smelting stacks', bucket: 'primary' },
          { id: 'o3', text: 'Ground-level ozone (O3) formed from NOx + VOCs + sunlight', bucket: 'secondary' },
          { id: 'h2so4', text: 'Sulfate acid aerosol formed after SO2 oxidizes in humid air', bucket: 'secondary' },
          { id: 'pan', text: 'Photochemical peroxyacyl nitrates (PANs) built in summer smog', bucket: 'secondary' },
        ],
        hint: 'Ask whether the molecule leaves the smokestack or wildfire flame already in that form, or assembles later in sunlit air.',
        explanation: 'CO, SO2, and direct smoke soot are emitted straight from combustion sources (primary). Ground-level ozone, sulfate aerosols, and PANs do not come directly out of tailpipes; they form through photochemical oxidation in the atmosphere (secondary).',
      },
      {
        type: 'quiz',
        prompt: 'During an August Sierra wildfire, a morning temperature inversion traps smoke in Reno\'s Truckee Meadows at AQI 175 (Unhealthy), driven by PM2.5. Why is PM2.5 far more harmful to heart and lung health than coarse dust (PM10)?',
        choices: [
          'PM2.5 particles are large enough to block the nasal passages completely',
          'PM2.5 particles bypass upper-airway defenses, reach deep lung alveoli, and trigger systemic cardiovascular inflammation',
          'PM2.5 consists strictly of pure oxygen gas trapped in fog',
          'PM2.5 dissolves harmlessly on skin contact without being inhaled',
        ],
        answer: 1,
        hint: 'Compare how far a 10-micrometer dust grain travels in the respiratory tract versus a particle under 2.5 micrometers.',
        explanation: 'Nose hairs and bronchial mucus trap most coarse PM10 dust in the upper airways. Tiny PM2.5 smoke particles evade those filters, lodge deep in pulmonary alveoli, and allow inflammatory compounds to enter the bloodstream.',
      },
      {
        type: 'sim',
        prompt: 'Wildfire smoke pushes indoor PM2.5 in a campus study room to 98 µg/m³. Adjust portable HEPA filtration and window weather-sealing to drop indoor PM2.5 to 15 µg/m³ or less while keeping indoor CO2 at or below 900 ppm.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'indoorPm25', label: 'Indoor PM2.5', bias: 98, weights: { hepaFlow: -0.7, sealPct: -0.2 }, unit: 'µg/m³', decimals: 1, gaugeMax: 100 },
            { id: 'co2Ppm', label: 'Indoor CO2 Level', bias: 500, weights: { sealPct: 5 }, unit: 'ppm', decimals: 0, gaugeMax: 1200 },
          ],
        },
        goalText: 'Bring Indoor PM2.5 down to 15 µg/m³ or lower without letting Indoor CO2 rise above 900 ppm.',
        controls: [
          { id: 'hepaFlow', label: 'HEPA purifier fan setting', min: 0, max: 100, step: 10, initial: 0, unit: '%' },
          { id: 'sealPct', label: 'Window/door draft sealing', min: 0, max: 100, step: 10, initial: 0, unit: '%' },
        ],
        check: {
          indoorPm25: { max: 15 },
          co2Ppm: { max: 900 },
        },
        solution: { hepaFlow: 100, sealPct: 80 },
        hint: 'Crank HEPA filtration to maximum first—it removes smoke without raising CO2—then add just enough draft sealing without crossing 900 ppm CO2.',
        explanation: 'Running HEPA filtration at 100% with 80% draft sealing cuts indoor PM2.5 from 98 to 12 µg/m³ while keeping CO2 at 900 ppm. Relying on sealing alone without filtration would trap exhaled CO2 without cleaning particles already indoors.',
      },
    ],
  },
  {
    courseId: 'nres-5',
    session: 3,
    title: 'Groundwater Plumes, Darcy\'s Law & Bioremediation',
    skill: 'Calculate groundwater flux with Darcy\'s Law, interpret subsurface contaminant plumes, and compare physical and biological remediation.',
    brief: 'Contaminants leaked from industrial tanks or landfills percolate through the unsaturated vadose zone until they reach the water table, forming a dissolved plume that migrates downgradient with flowing groundwater. Darcy\'s Law governs that specific discharge: q = K × i, where K is hydraulic conductivity and i = Δh / ΔL is the hydraulic gradient. Cleaning contaminated aquifers relies on hydraulic containment (pump-and-treat extraction wells) or biological strategies such as in-situ bioremediation (stimulating native microbes to break down hydrocarbons) and phytoremediation (using deep-rooted plants).',
    source: 'USGS, Ground Water and Surface Water & Darcy\'s Law primers; U.S. EPA, Citizen\'s Guide to Bioremediation and Pump-and-Treat; Earle, Physical Geology (BCcampus), chapter 14.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This unconfined aquifer cross-section tracks a leaking industrial fuel tank. Label each numbered hydrogeologic feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Vadose (unsaturated) zone
            { tag: 'rect', x: 16, y: 48, width: 328, height: 68, fill: '#78350f', opacity: 0.45 },
            // Saturated aquifer below sloping water table
            { tag: 'polygon', points: '16,104 344,128 344,188 16,188', fill: '#0c4a6e', opacity: 0.8 },
            // Ground surface
            { tag: 'line', x1: 16, y1: 48, x2: 344, y2: 48, stroke: EMERALD, strokeWidth: 2.5 },
            // Sloping water table
            { tag: 'line', x1: 16, y1: 104, x2: 344, y2: 128, stroke: CYAN, strokeWidth: 2.5, strokeDasharray: '6,4' },
            // Leaking underground storage tank
            { tag: 'rect', x: 46, y: 60, width: 36, height: 22, rx: 5, fill: '#9f1239', stroke: ROSE, strokeWidth: 2 },
            // Vertical infiltration drip to water table
            { tag: 'polygon', points: '58,82 70,82 78,108 52,108', fill: '#b45309', opacity: 0.85 },
            // Migrating dissolved contaminant plume
            { tag: 'path', d: 'M 64 110 C 125 112 205 124 274 148 C 212 170 120 162 66 132 Z', fill: '#d97706', stroke: AMBER, strokeWidth: 2, opacity: 0.85 },
            // Downgradient recovery/monitoring well
            { tag: 'rect', x: 292, y: 38, width: 8, height: 126, fill: '#cbd5e1', stroke: INK, strokeWidth: 1 },
            { tag: 'line', x1: 292, y1: 132, x2: 300, y2: 132, stroke: BG, strokeWidth: 2 },
            { tag: 'line', x1: 292, y1: 142, x2: 300, y2: 142, stroke: BG, strokeWidth: 2 },
            { tag: 'line', x1: 292, y1: 152, x2: 300, y2: 152, stroke: BG, strokeWidth: 2 },
            // Top & bottom labels clear of hotspots
            { tag: 'text', x: 64, y: 18, text: 'Upgradient', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 248, y: 18, text: 'Groundwater Flow Direction ->', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Unconfined Aquifer Contaminant Plume', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'source', x: 64, y: 71, label: 'Point source (leaking tank)' },
          { id: 'watertable', x: 146, y: 112, label: 'Sloping water table' },
          { id: 'plume', x: 204, y: 148, label: 'Dissolved contaminant plume' },
          { id: 'well', x: 296, y: 106, label: 'Monitoring and recovery well' },
        ],
        distractors: ['Confined artesian aquiclude', 'Surface stormwater weir'],
        hint: 'Trace the spill from the buried red tank downward to the dashed blue boundary, then rightward along the orange dissolved cloud toward the vertical pipe.',
        explanation: 'Fuel leaks from the underground tank through the unsaturated zone until reaching the sloping water table. Advection carries the dissolved plume downgradient toward the monitoring and recovery well.',
      },
      {
        type: 'quiz',
        prompt: 'A sandy valley aquifer has hydraulic conductivity K = 4.0 m/day, and the water table drops 2.0 m over a 400 m horizontal distance. According to Darcy\'s Law (q = K × Δh / ΔL), what is the Darcy flux q?',
        choices: [
          '0.02 m/day',
          '0.20 m/day',
          '2.0 m/day',
          '800 m/day',
        ],
        answer: 0,
        hint: 'First divide the head drop (2.0 m) by the horizontal distance (400 m) to get the hydraulic gradient, then multiply by K = 4.0 m/day.',
        explanation: 'The hydraulic gradient is i = 2.0 / 400 = 0.005 (dimensionless). Multiplying by K = 4.0 m/day gives q = 4.0 × 0.005 = 0.02 m/day (2 cm per day of bulk specific discharge).',
      },
      {
        type: 'sort',
        prompt: 'Sort each aquifer cleanup technique into physical containment/extraction or biological remediation.',
        buckets: [
          { id: 'phys', label: 'Physical Containment & Extraction' },
          { id: 'bio', label: 'Bioremediation & Phytoremediation' },
        ],
        items: [
          { id: 'pump', text: 'Pump-and-treat extraction wells pulling polluted water to surface carbon filters', bucket: 'phys' },
          { id: 'slurry', text: 'Impermeable subsurface slurry wall blocking plume migration', bucket: 'phys' },
          { id: 'sparge', text: 'Air stripping tower volatilizing chlorinated solvents out of pumped groundwater', bucket: 'phys' },
          { id: 'biostim', text: 'Injecting oxygen and nutrients so native bacteria digest gasoline hydrocarbons', bucket: 'bio' },
          { id: 'poplar', text: 'Planting deep-rooted hybrid poplars to uptake and degrade shallow nitrates', bucket: 'bio' },
          { id: 'bioaug', text: 'Introducing specialized dechlorinating microbes directly into an anoxic plume', bucket: 'bio' },
        ],
        hint: 'Ask whether the method mechanically pumps, blocks, or strips contaminants versus relying on living microbes or plants to transform them.',
        explanation: 'Pump-and-treat wells, slurry walls, and air strippers physically capture or separate pollutants. Biostimulation, bioaugmentation, and phytoremediation harness microbial and plant metabolism to degrade contaminants in place.',
      },
    ],
  },
  {
    courseId: 'nres-5',
    session: 4,
    title: 'Wastewater Treatment Stages & Safe Drinking Water Standards',
    skill: 'Sequence primary, secondary, and tertiary wastewater treatment stages and apply U.S. EPA drinking-water MCL rules.',
    brief: 'Municipal wastewater plants clean sewage in three progressive stages: primary treatment physically screens debris and settles heavy solids; secondary treatment uses aerated microbes (activated sludge) to digest dissolved organic waste; and tertiary treatment removes leftover nitrogen/phosphorus and disinfects pathogens with UV light, ozone, or chlorine. On the drinking-water side, the U.S. Safe Drinking Water Act establishes non-enforceable health goals (MCLGs) alongside legally enforceable Maximum Contaminant Levels (MCLs)—such as 10 µg/L for naturally occurring arsenic in Great Basin groundwater.',
    source: 'U.S. EPA, Primer for Municipal Wastewater Treatment Systems & National Primary Drinking Water Regulations (Safe Drinking Water Act).',
    steps: [
      {
        type: 'sort',
        prompt: 'Assign each municipal wastewater treatment unit to its correct stage.',
        buckets: [
          { id: 'prim', label: 'Primary (Physical)' },
          { id: 'sec', label: 'Secondary (Biological)' },
          { id: 'tert', label: 'Tertiary (Polishing & Disinfection)' },
        ],
        items: [
          { id: 'screens', text: 'Bar screens and grit chambers trapping rags, gravel, and sand', bucket: 'prim' },
          { id: 'clarifier', text: 'Primary settling clarifier removing suspended sludge by gravity', bucket: 'prim' },
          { id: 'aeration', text: 'Activated-sludge aeration basin where aerobic bacteria digest organics', bucket: 'sec' },
          { id: 'trickling', text: 'Biological trickling filter covered in waste-eating microbial biofilm', bucket: 'sec' },
          { id: 'uv', text: 'Ultraviolet (UV) light bank inactivating remaining bacteria and viruses', bucket: 'tert' },
          { id: 'nutr', text: 'Advanced sand filtration and chemical phosphorus precipitation', bucket: 'tert' },
        ],
        hint: 'Follow the flow: mechanical screens and gravity settling come first, microbial digestion second, and nutrient removal plus pathogen disinfection last.',
        explanation: 'Primary treatment physically separates trash, grit, and settleable solids. Secondary treatment relies on aerobic microbes to consume dissolved organic matter. Tertiary treatment polishes out nutrients and disinfects pathogens before release.',
      },
      {
        type: 'quiz',
        prompt: 'Under the U.S. Safe Drinking Water Act, how does an MCL (Maximum Contaminant Level) differ from an MCLG (Maximum Contaminant Level Goal)?',
        choices: [
          'An MCL applies only to bottled water, while an MCLG applies to rivers',
          'An MCLG is a non-enforceable health-based goal, whereas an MCL is a legally enforceable limit accounting for treatment feasibility and cost',
          'An MCL is always lower than an MCLG because utilities prefer stricter targets',
          'An MCLG regulates taste and odor only, while an MCL ignores health risk',
        ],
        answer: 1,
        hint: 'Notice the word "Goal" versus "Level": for carcinogens like arsenic, the health goal is 0 µg/L, yet utilities need a measurable, enforceable standard.',
        explanation: 'The EPA sets the MCLG strictly from human-health risk with zero regard for cost (often 0 for carcinogens). The legally enforceable MCL is then set as close to the MCLG as practical using best available treatment technology and testing methods.',
      },
      {
        type: 'sim',
        prompt: 'A Nevada community well draws natural geothermal groundwater containing 40 µg/L arsenic—four times the EPA drinking-water MCL of 10 µg/L. Blend well water with treated Truckee River water (~0 µg/L arsenic) to supply at least 500 kL/day while keeping final arsenic at or below 9 µg/L.',
        formula: 'dilution',
        params: {
          cStock: 40,
          stockUnit: 'µg/L',
          volUnit: 'kL',
          maxVol: 1000,
        },
        goalText: 'Deliver at least 500 kL total water with final arsenic concentration between 1 and 9 µg/L (safely under the 10 µg/L MCL).',
        controls: [
          { id: 'stock', label: 'Geothermal well water (40 µg/L As)', min: 0, max: 500, step: 25, initial: 400, unit: 'kL' },
          { id: 'water', label: 'Treated river water (0 µg/L As)', min: 0, max: 800, step: 25, initial: 100, unit: 'kL' },
        ],
        check: {
          totalVol: { min: 500 },
          concentration: { min: 1, max: 9 },
        },
        solution: { stock: 100, water: 400 },
        hint: 'Use C1 * V1 = C2 * Vtotal. To dilute 40 µg/L down to 8 µg/L (a 5-fold drop), well water should be only one-fifth of the total blend.',
        explanation: 'Blending 100 kL of 40 µg/L well water with 400 kL of treated river water delivers 500 kL at 8.0 µg/L arsenic—meeting daily demand with a safety margin below the 10 µg/L federal MCL.',
      },
    ],
  },
]);
