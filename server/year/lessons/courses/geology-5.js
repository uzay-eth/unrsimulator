// Course geology-5 "GEOL 102 · Historical Geology & Earth Time" (Geological Sciences & Engineering, Silver Core CO4).
// Four interactive college lessons. Schema and safety rules: server/year/lessons/validate.js.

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
    courseId: 'geology-5',
    session: 1,
    title: 'The Geologic Time Scale: Eons, Eras & Periods',
    skill: 'Organize Earth history into eons, eras, and periods, and interpret major erosional gaps such as the Great Unconformity.',
    brief: 'Earth is roughly 4.54 billion years old, and geologists divide that vast span into nested units: eons, eras, periods, and epochs. The Hadean, Archean, and Proterozoic eons—collectively called the Precambrian—account for about 88% of planetary time, long before animals left widespread hard-shelled fossils. The Phanerozoic Eon spans only the last 541 million years and is split into the Paleozoic, Mesozoic, and Cenozoic eras. Across much of western North America, a dramatic erosional gap called the Great Unconformity separates ancient Precambrian basement rock from much younger Cambrian marine layers.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Geologic Time"; Earle, Physical Geology (BCcampus), chapter 8 "Measuring Geological Time"; USGS Geologic Time Scale.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This generalized geologic column shows major rock intervals and a wavy erosional contact across western North America. Label each numbered feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Cenozoic unit
            { tag: 'rect', x: 40, y: 24, width: 170, height: 30, fill: '#b45309', stroke: AMBER, strokeWidth: 1.5 },
            // Mesozoic unit
            { tag: 'rect', x: 40, y: 54, width: 170, height: 34, fill: '#065f46', stroke: EMERALD, strokeWidth: 1.5 },
            // Paleozoic unit
            { tag: 'rect', x: 40, y: 88, width: 170, height: 48, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 1.5 },
            // Precambrian crystalline basement
            { tag: 'rect', x: 40, y: 140, width: 170, height: 54, fill: '#4c1d95', stroke: VIOLET, strokeWidth: 1.5 },
            // Foliation/crystalline hatch lines in Precambrian basement
            { tag: 'line', x1: 56, y1: 154, x2: 72, y2: 184, stroke: '#c4b5fd', strokeWidth: 1.5, opacity: 0.7 },
            { tag: 'line', x1: 148, y1: 154, x2: 164, y2: 184, stroke: '#c4b5fd', strokeWidth: 1.5, opacity: 0.7 },
            { tag: 'line', x1: 182, y1: 152, x2: 198, y2: 184, stroke: '#c4b5fd', strokeWidth: 1.5, opacity: 0.7 },
            // Wavy Great Unconformity contact
            { tag: 'path', d: 'M 40 138 Q 54 132 68 138 T 96 138 T 124 138 T 152 138 T 180 138 T 210 138', fill: 'none', stroke: ROSE, strokeWidth: 3 },
            // Right-side age bracket labels (kept far right x >= 224)
            { tag: 'text', x: 224, y: 43, text: '66 Ma to Present', fill: INK, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            { tag: 'text', x: 224, y: 75, text: '252 to 66 Ma', fill: INK, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            { tag: 'text', x: 224, y: 115, text: '541 to 252 Ma', fill: INK, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            { tag: 'text', x: 224, y: 172, text: '4.54 to 0.54 Ga', fill: INK, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            { tag: 'text', x: 180, y: 214, text: 'Generalized Western North America Column', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'cenozoic', x: 125, y: 39, label: 'Cenozoic Era' },
          { id: 'paleozoic', x: 96, y: 112, label: 'Paleozoic Era' },
          { id: 'unconformity', x: 170, y: 138, label: 'Great Unconformity' },
          { id: 'precambrian', x: 112, y: 170, label: 'Precambrian Basement' },
        ],
        distractors: ['Basaltic Lava Flow', 'San Andreas Fault'],
        hint: 'Read from oldest at the bottom to youngest at the top, and notice the wavy red contact marking a huge span of missing rock.',
        explanation: 'Youngest Cenozoic beds cap the section, underlain by Mesozoic and Paleozoic strata. The wavy red line is the Great Unconformity, where hundreds of millions of years of erosion removed rock above ancient deformed Precambrian basement.',
      },
      {
        type: 'sim',
        prompt: 'Allocate 100% of Earth\'s 4.54-billion-year timeline across its four major intervals so each block reflects its true share of geologic time.',
        formula: 'budget',
        params: {
          totalBudget: 100,
          unit: '%',
          categories: [
            { id: 'precambrian', label: 'Precambrian' },
            { id: 'paleozoic', label: 'Paleozoic' },
            { id: 'mesozoic', label: 'Mesozoic' },
            { id: 'cenozoic', label: 'Cenozoic' },
          ],
        },
        goalText: 'Use all 100% of Earth history with Precambrian at 87–89%, Paleozoic at 6–7%, Mesozoic at 4%, and Cenozoic at 1–2%.',
        controls: [
          { id: 'precambrian', label: 'Precambrian (4.54–0.54 Ga)', min: 0, max: 100, step: 1, initial: 25, unit: '%' },
          { id: 'paleozoic', label: 'Paleozoic (541–252 Ma)', min: 0, max: 50, step: 1, initial: 25, unit: '%' },
          { id: 'mesozoic', label: 'Mesozoic (252–66 Ma)', min: 0, max: 50, step: 1, initial: 25, unit: '%' },
          { id: 'cenozoic', label: 'Cenozoic (66–0 Ma)', min: 0, max: 50, step: 1, initial: 25, unit: '%' },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_precambrian: { min: 87, max: 89 },
          pct_paleozoic: { min: 6, max: 7 },
          pct_mesozoic: { min: 4, max: 4 },
          pct_cenozoic: { min: 1, max: 2 },
        },
        solution: { precambrian: 88, paleozoic: 6, mesozoic: 4, cenozoic: 2 },
        hint: 'Divide each span by 4,540 million years: Precambrian is ~4,000 Myr (~88%), Paleozoic is 289 Myr (~6%), Mesozoic is 186 Myr (~4%), and Cenozoic is 66 Myr (~1.5%).',
        explanation: 'Nearly nine-tenths of Earth history belongs to the Precambrian. The entire Phanerozoic Eon—Paleozoic (~6.4%), Mesozoic (~4.1%), and Cenozoic (~1.5%)—occupies only about 12% of the planet\'s timeline.',
      },
      {
        type: 'quiz',
        prompt: 'In the Grand Canyon and parts of eastern Nevada, horizontal Cambrian sandstone rests directly on tilted, metamorphosed rocks over 1.7 billion years old. What does this Great Unconformity record?',
        choices: [
          'A single volcanic eruption that melted all intermediate rocks into glass',
          'Over a billion years of uplift, erosion, and non-deposition missing from the rock record',
          'Instantaneous deposition of Cambrian seas before Earth had cooled',
          'A reversed sequence caused by younger magma sinking beneath older crust',
        ],
        answer: 1,
        hint: 'Ask what happens to rock layers when a continent is uplifted above sea level for hundreds of millions of years.',
        explanation: 'An unconformity is a buried surface of erosion or non-deposition representing missing time. At the Great Unconformity, ancient mountain roots were beveled flat by long-term erosion before Cambrian seas flooded the continent.',
      },
    ],
  },
  {
    courseId: 'geology-5',
    session: 2,
    title: 'Fossilization Modes & Index Fossils',
    skill: 'Distinguish common pathways of fossil preservation and apply index fossil criteria to correlate rock strata across regions.',
    brief: 'Only a tiny fraction of once-living organisms become fossils, usually when rapid burial shields remains from scavengers and oxygen. Groundwater can precipitate silica or calcite inside porous bone or wood (permineralization), dissolve a shell to leave a cavity (mold) that later fills with sediment (cast), or trap insects intact in hardened tree resin (amber). To match rock ages across distant outcrops, biostratigraphers rely on index fossils: species that lived briefly in geologic time, spread across wide geographic areas, occurred in large numbers, and are easy to identify.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Geologic Time" (biostratigraphy); Earle, Physical Geology (BCcampus), chapter 8; USGS Paleontology resources.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each fossil example into the preservation mode that created it.',
        buckets: [
          { id: 'perm', label: 'Permineralization' },
          { id: 'mold', label: 'Mold or Cast' },
          { id: 'amber', label: 'Unaltered / Amber' },
        ],
        items: [
          { id: 'wood', text: 'Petrified wood with silica filling microscopic cell pores', bucket: 'perm' },
          { id: 'dino', text: 'Dinosaur limb bone made heavy by calcite inside marrow spaces', bucket: 'perm' },
          { id: 'imprint', text: 'Hollow shell impression left after acidic groundwater dissolved a clam', bucket: 'mold' },
          { id: 'replica', text: 'Sandstone replica formed when mud filled an empty snail cavity', bucket: 'mold' },
          { id: 'mosquito', text: 'Mesozoic gnat preserved whole inside fossilized conifer resin', bucket: 'amber' },
          { id: 'mammoth', text: 'Ice-Age steppe bison tissues preserved in Arctic permafrost', bucket: 'amber' },
        ],
        hint: 'Check whether minerals infiltrated tiny pores, whether the original shell dissolved away leaving a shape, or whether original tissue stayed intact.',
        explanation: 'Permineralization infills pore spaces in wood and bone with dissolved minerals. Molds and casts preserve external or internal shape after the original shell dissolves. Amber and permafrost shield soft tissues from decay almost unaltered.',
      },
      {
        type: 'quiz',
        prompt: 'A paleontologist wants to correlate marine limestone beds in Nevada with beds of the same age in Europe. Which fossil organism makes the best index fossil?',
        choices: [
          'A deep-sea clam lineage that survived unchanged for 300 million years in one bay',
          'A swimming ammonite species abundant across global oceans for only 2 million years',
          'A rare forest mammal found in a single river channel deposit',
          'A delicate jellyfish with no hard parts preserved at only two quarries',
        ],
        answer: 1,
        hint: 'An index fossil must narrow down a tight window of time while appearing in many distant places.',
        explanation: 'Ideal index fossils evolve and go extinct quickly (narrow time range), disperse widely across marine basins (broad geographic range), and preserve abundantly. Swimming ammonites and Paleozoic trilobites excel for global correlation.',
      },
      {
        type: 'quiz',
        prompt: 'In an outcrop, Species A lived from 480–450 Ma, Species B lived from 465–440 Ma, and Species C lived from 460–420 Ma. A single limestone bed contains all three fossils together. What is the narrowest age range for that bed?',
        choices: [
          '480 to 420 Ma',
          '465 to 450 Ma',
          '460 to 450 Ma',
          '450 to 440 Ma',
        ],
        answer: 2,
        hint: 'The bed must have been deposited during the time interval when all three species were alive simultaneously.',
        explanation: 'This concurrent range zone method finds the overlap of all three lifespans: the latest appearance is 460 Ma (Species C) and the earliest extinction is 450 Ma (Species A), pinning the limestone to 460–450 Ma.',
      },
    ],
  },
  {
    courseId: 'geology-5',
    session: 3,
    title: 'Supercontinents, Paleogeography & Western Terranes',
    skill: 'Trace how the supercontinent cycle and accreted volcanic terranes assembled the continental crust of Nevada and western North America.',
    brief: 'Over hundreds of millions of years, plate tectonics repeatedly gathers continents into supercontinents and tears them apart. Rifting of the Neoproterozoic supercontinent Rodinia formed a passive western shoreline across ancient Utah and eastern Nevada. Later, continents collided into Pangaea around 300 million years ago before breaking apart in the Mesozoic. As North America drifted westward over the subducting Pacific seafloor, offshore volcanic island arcs and oceanic plateaus were scraped off and welded onto the continent as accreted terranes, building western Nevada and the Sierra Nevada.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Plate Tectonics"; Nevada Bureau of Mines and Geology (NBMG), Geologic History of Nevada; USGS Western Cordillera summaries.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This Mesozoic cross-section shows how western Nevada grew westward through terrane accretion. Label each numbered tectonic element.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Ocean water
            { tag: 'rect', x: 16, y: 68, width: 204, height: 42, fill: '#0c4a6e', opacity: 0.75 },
            // Subducting oceanic plate bending down to right
            { tag: 'polygon', points: '16,108 158,108 268,186 246,196 146,126 16,126', fill: '#334155', stroke: '#94a3b8', strokeWidth: 1.5 },
            // Volcanic island arc terrane riding on oceanic crust
            { tag: 'polygon', points: '54,108 85,56 116,108', fill: '#9f1239', stroke: ROSE, strokeWidth: 2 },
            // Accretionary wedge at trench
            { tag: 'polygon', points: '146,108 188,88 188,124 156,120', fill: '#92400e', stroke: AMBER, strokeWidth: 1.5 },
            // North American continental craton on right
            { tag: 'polygon', points: '188,68 344,68 344,174 268,174 188,124', fill: '#475569', stroke: INK, strokeWidth: 1.5 },
            // Plate motion arrow on oceanic crust
            { tag: 'line', x1: 28, y1: 146, x2: 112, y2: 146, stroke: CYAN, strokeWidth: 2.5 },
            { tag: 'polygon', points: '122,146 110,140 110,152', fill: CYAN },
            // Top & bottom labels well clear of hotspots
            { tag: 'text', x: 64, y: 18, text: 'WEST (Oceanic)', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 292, y: 18, text: 'EAST (Continent)', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 212, text: 'Mesozoic Terrane Accretion Along Western Margin', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'arc', x: 85, y: 86, label: 'Volcanic island arc terrane' },
          { id: 'trench', x: 168, y: 106, label: 'Trench and accretionary wedge' },
          { id: 'slab', x: 218, y: 162, label: 'Subducting oceanic lithosphere' },
          { id: 'craton', x: 294, y: 102, label: 'North American continental craton' },
        ],
        distractors: ['Mid-ocean spreading ridge', 'Glacial outwash plain'],
        hint: 'Follow the dark oceanic slab moving eastward: it carries a tall volcanic island toward the scraped-up wedge beside the continental margin.',
        explanation: 'Buoyant volcanic island arcs resist sinking into the mantle at a subduction trench. Instead, they collide with and suture onto the accretionary margin of the North American craton, adding belts of exotic rock across western Nevada.',
      },
      {
        type: 'sort',
        prompt: 'Sort each paleogeographic milestone into the tectonic stage in which it occurred.',
        buckets: [
          { id: 'rodinia', label: 'Rodinia Rifting (Late Precambrian)' },
          { id: 'pangaea', label: 'Pangaea Cycle (Late Paleozoic–Jurassic)' },
          { id: 'terranes', label: 'Western Terrane Accretion (Mesozoic)' },
        ],
        items: [
          { id: 'passive', text: 'Creation of a shallow passive sea margin across eastern Nevada', bucket: 'rodinia' },
          { id: 'break1', text: 'Breakup of the pre-Paleozoic supercontinent ~750 million years ago', bucket: 'rodinia' },
          { id: 'appalachian', text: 'Assembly of nearly all continents into one landmass with Appalachian uplift', bucket: 'pangaea' },
          { id: 'atlantic', text: 'Opening of the modern Atlantic Ocean as North America split from Africa', bucket: 'pangaea' },
          { id: 'sierra', text: 'Docking of offshore island arcs and Sierra Nevada batholith emplacement', bucket: 'terranes' },
          { id: 'golconda', text: 'Thrusting of deep-marine volcanic belts onto Nevada\'s western edge', bucket: 'terranes' },
        ],
        hint: 'Keep the sequence straight: Rodinia rifted before the Cambrian, Pangaea assembled and opened the Atlantic, and westward drift welded Pacific arcs onto Nevada.',
        explanation: 'Rodinia\'s breakup built western North America\'s early passive margin. Pangaea\'s assembly and breakup later opened the Atlantic, driving North America westward into Pacific island arcs that accreted as western Nevada and Sierra terranes.',
      },
      {
        type: 'quiz',
        prompt: 'Geologists in northwestern Nevada find Triassic coral reefs and volcanic arc rocks whose paleomagnetic signals and fossils differ sharply from rocks of the same age in Utah. What best explains this mismatch?',
        choices: [
          'The rocks formed hundreds of kilometers offshore as an exotic terrane and were later sutured onto North America',
          'Great Basin windstorms blew tropical coral reefs inland from the Pacific coast',
          'Radiometric clocks always run slower in western Nevada than in Utah',
          'Triassic glaciers pushed volcanic islands southward from the Arctic Ocean',
        ],
        answer: 0,
        hint: 'Think about how plate subduction transports crustal fragments across ocean basins until they collide with a continent.',
        explanation: 'Suspect or exotic terranes originate in distant marine or island-arc settings with distinct fossils and magnetic inclinations, then ride oceanic plates until subduction welds them against the continental margin along major thrust faults.',
      },
    ],
  },
  {
    courseId: 'geology-5',
    session: 4,
    title: 'Mass Extinctions & Evolutionary Radiations',
    skill: 'Compare the geologic triggers and stratigraphic evidence of major mass extinctions and analyze post-extinction biological recovery.',
    brief: 'Five times during the Phanerozoic, global biodiversity plunged in geologically brief mass extinctions. The largest, at the End-Permian boundary (252 Ma), coincided with massive Siberian Traps flood-basalt eruptions that drove extreme warming, ocean acidification, and anoxia, eliminating most marine species. The Cretaceous–Paleogene (K–Pg) extinction (66 Ma) was triggered by the Chicxulub asteroid impact in Mexico, recorded worldwide by an iridium-rich clay layer and shocked quartz. After each crisis, surviving lineages radiated rapidly into emptied ecological niches—including mammals after the K–Pg.',
    source: 'OpenGeology, An Introduction to Geology, chapter "Geologic Time"; USGS, "End-Cretaceous Mass Extinction"; Earle, Physical Geology (BCcampus).',
    steps: [
      {
        type: 'sort',
        prompt: 'Match each geologic signature or ecological outcome to the mass extinction event it defines.',
        buckets: [
          { id: 'pt', label: 'End-Permian (252 Ma)' },
          { id: 'kpg', label: 'K–Pg Boundary (66 Ma)' },
        ],
        items: [
          { id: 'siberian', text: 'Massive flood-basalt volcanism in the Siberian Traps', bucket: 'pt' },
          { id: 'trilobites', text: 'Final disappearance of trilobites and >80% of marine species', bucket: 'pt' },
          { id: 'anoxia', text: 'Severe ocean warming, acidification, and widespread marine anoxia', bucket: 'pt' },
          { id: 'chicxulub', text: 'Chicxulub asteroid crater on the Yucatan Peninsula', bucket: 'kpg' },
          { id: 'iridium', text: 'Global boundary clay enriched in extraterrestrial iridium and shocked quartz', bucket: 'kpg' },
          { id: 'mammals', text: 'Loss of non-avian dinosaurs followed by rapid Cenozoic mammal radiation', bucket: 'kpg' },
        ],
        hint: 'Separate the 252 Ma volcanic-greenhouse crisis at the end of the Paleozoic from the 66 Ma asteroid impact that ended the Mesozoic.',
        explanation: 'The End-Permian "Great Dying" was driven by Siberian Traps volcanism and ocean anoxia, wiping out trilobites and most marine life. The K–Pg event was triggered by the Chicxulub impact, leaving a global iridium clay and opening niches for mammals.',
      },
      {
        type: 'quiz',
        prompt: 'Why was the thin clay layer enriched in iridium at the 66 Ma K–Pg boundary decisive evidence for an extraterrestrial impact?',
        choices: [
          'Iridium is created only by fossilized dinosaur bones during decay',
          'Iridium is scarce in Earth\'s continental crust but abundant in stony and iron meteorites, and it appears globally in the exact same thin horizon',
          'Iridium precipitates whenever sea level drops by ten meters',
          'Iridium forms only during slow cooling of Sierra Nevada granites',
        ],
        answer: 1,
        hint: 'Compare where heavy siderophile elements like iridium reside on Earth (mostly in the core) versus in rocky asteroids.',
        explanation: 'Earth\'s crust is strongly depleted in iridium because most sank into the metallic core early in planetary history. A worldwide iridium spike paired with shocked quartz and impact spherules at 66 Ma pointed directly to a giant asteroid collision.',
      },
      {
        type: 'sim',
        prompt: 'After the End-Permian extinction, surviving marine brachiopods shrank markedly—a pattern called the Lilliput effect. Given shell-length variability sigma = 2.0 mm, choose a fossil sample size n large enough to narrow the 95% margin of error to 0.50 mm or less.',
        formula: 'stats',
        params: {
          sigma: 2.0,
          z: 1.96,
          unit: 'mm',
        },
        goalText: 'Increase the sampled fossil count n until the 95% Margin of Error drops to 0.50 mm or lower.',
        controls: [
          { id: 'n', label: 'Measured fossil shells (n)', min: 4, max: 100, step: 4, initial: 4, unit: 'shells' },
        ],
        check: { moe: { max: 0.5 } },
        solution: { n: 64 },
        hint: 'Margin of error equals 1.96 * sigma / sqrt(n). Because sigma is 2.0 mm, you need sqrt(n) near 8 so SE drops to about 0.25 mm.',
        explanation: 'At n = 64 shells, Standard Error falls to 2.0 / 8 = 0.25 mm and the 95% Margin of Error reaches 0.49 mm. Large, carefully sampled fossil beds let paleontologists distinguish genuine post-extinction dwarfing from random sampling noise.',
      },
    ],
  },
]);
