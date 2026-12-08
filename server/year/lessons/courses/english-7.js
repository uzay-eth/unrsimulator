// english-7 · CH 202 The Modern World (Core Humanities, Silver Core CO5)
// Four modern world history & humanities mini-lessons. Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#13263d';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'english-7',
    session: 1,
    title: 'Renaissance Humanism, Print & the Scientific Revolution',
    skill: 'Connect Renaissance print culture and humanist textual scholarship to the empirical methods of the Scientific Revolution.',
    brief: 'Beginning in fifteenth-century Europe, movable-type printing presses modeled on Johannes Gutenberg\'s workshop slashed the cost of books, standardized diagrams and tables, and let scholars across borders critique identical texts. Renaissance humanists revived classical rhetoric and civic learning while turning critical eyes toward received authorities. By the sixteenth and seventeenth centuries, thinkers like Copernicus, Galileo, and Bacon combined mathematics, instruments, and repeatable experiments—replacing deference to ancient canon with testable empirical evidence.',
    source: 'OpenStax, World History, Volume 2: from 1400 (2023), Ch. 1 & Ch. 7; Library of Congress, Gutenberg Bible & Early Modern Science Collections.',
    steps: [
      {
        type: 'quiz',
        prompt: 'How did the spread of movable-type printing presses in fifteenth- and sixteenth-century Europe accelerate the Scientific Revolution?',
        choices: [
          'It restricted astronomical tables exclusively to royal courts',
          'It enabled identical copies of star charts, anatomical drawings, and experiments to circulate widely for independent checking and correction',
          'It eliminated the need for observation by printing older medieval commentaries faster',
          'It prevented vernacular translations so all debates stayed in ancient Greek',
        ],
        answer: 1,
        hint: 'Think about what happens to errors in hand-copied diagrams versus printed editions shared across dozens of cities.',
        explanation: 'Hand-copying introduced fresh mistakes with every manuscript. Print allowed astronomers, anatomists, and natural philosophers across Europe to inspect the exact same tables and diagrams, test them against observation, and publish corrected editions.',
      },
      {
        type: 'sort',
        prompt: 'Sort each scholarly practice into either Traditional Scholastic Authority or the Empirical Scientific Method.',
        buckets: [
          { id: 'schol', label: 'Traditional textual authority' },
          { id: 'empir', label: 'Empirical scientific method' },
        ],
        items: [
          { id: 't1', text: 'Settling a dispute over planetary motion by citing Aristotle\'s treatise alone', bucket: 'schol' },
          { id: 't2', text: 'Assuming heavens must be flawless spheres because ancient canon taught perfection', bucket: 'schol' },
          { id: 't3', text: 'Accepting classical medical descriptions without checking human anatomy directly', bucket: 'schol' },
          { id: 'e1', text: 'Pointing a telescope at Jupiter and logging the nightly orbits of its moons', bucket: 'empir' },
          { id: 'e2', text: 'Formulating a mathematical hypothesis and testing it with repeatable trials', bucket: 'empir' },
          { id: 'e3', text: 'Revising a planetary model when precise observational data contradict it', bucket: 'empir' },
        ],
        hint: 'Ask whether truth is decided by appealing to an inherited book or by testing claims against measurable observation.',
        explanation: 'The Scientific Revolution did not discard reason or classical learning, but it shifted ultimate proof from inherited textual authority to systematic observation, mathematical modeling, and repeatable testing.',
      },
      {
        type: 'diagram',
        prompt: 'This cycle shows how empirical inquiry and early print culture reinforced one another during the Scientific Revolution. Match each numbered pin to its stage.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Empirical print cycle', fill: MUTED, fontSize: 11 },
            // Node 1: Top-left (Observation)
            { tag: 'rect', x: 22, y: 34, width: 136, height: 60, rx: 6, fill: PANEL, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'circle', cx: 44, cy: 52, r: 10, fill: 'none', stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'circle', cx: 44, cy: 52, r: 3, fill: '#38bdf8' },
            { tag: 'text', x: 102, y: 86, text: 'Observe & log', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            // Node 2: Top-right (Math hypothesis)
            { tag: 'rect', x: 202, y: 34, width: 136, height: 60, rx: 6, fill: PANEL, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'polygon', points: '306,60 316,42 326,60', fill: 'none', stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'text', x: 256, y: 86, text: 'Math model', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            // Node 3: Bottom-right (Controlled test)
            { tag: 'rect', x: 202, y: 128, width: 136, height: 60, rx: 6, fill: PANEL, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'line', x1: 316, y1: 158, x2: 316, y2: 180, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'circle', cx: 316, cy: 174, r: 6, fill: '#fbbf24' },
            { tag: 'text', x: 256, y: 146, text: 'Controlled test', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            // Node 4: Bottom-left (Print & replication)
            { tag: 'rect', x: 22, y: 128, width: 136, height: 60, rx: 6, fill: PANEL, stroke: '#34d399', strokeWidth: 2 },
            { tag: 'rect', x: 34, y: 162, width: 20, height: 22, fill: '#14452f', stroke: '#34d399', strokeWidth: 1.5 },
            { tag: 'text', x: 102, y: 146, text: 'Print & verify', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            // Cycle arrows
            { tag: 'line', x1: 158, y1: 64, x2: 194, y2: 64, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '194,59 202,64 194,69', fill: MUTED },
            { tag: 'line', x1: 270, y1: 94, x2: 270, y2: 120, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '265,120 270,128 275,120', fill: MUTED },
            { tag: 'line', x1: 202, y1: 158, x2: 166, y2: 158, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '166,153 158,158 166,163', fill: MUTED },
            { tag: 'line', x1: 90, y1: 128, x2: 90, y2: 102, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '85,102 90,94 95,102', fill: MUTED },
          ],
        },
        hotspots: [
          { id: 'observe', label: 'Systematic instrument observation', x: 44, y: 52 },
          { id: 'model', label: 'Mathematical hypothesis & prediction', x: 316, y: 52 },
          { id: 'test', label: 'Repeatable experimental trial', x: 316, y: 174 },
          { id: 'print', label: 'Printed publication & peer replication', x: 44, y: 174 },
        ],
        distractors: ['Royal censorship decree', 'Astrological horoscope'],
        hint: 'Follow the arrows clockwise from upper-left: instrument sightings lead to a mathematical prediction, then a trial, and finally printed circulation for independent checking.',
        explanation: 'Observation, mathematical modeling, controlled testing, and printed publication formed a self-correcting loop: scholars across Europe could replicate an experiment and feed new measurements back into the cycle.',
      },
    ],
  },
  {
    courseId: 'english-7',
    session: 2,
    title: 'Enlightenment Rights, Social Contract & Atlantic Revolutions',
    skill: 'Compare Enlightenment arguments for natural rights and constitutional limits and evaluate how Atlantic revolutions tested them.',
    brief: 'Eighteenth-century Enlightenment writers challenged hereditary absolutism by grounding political authority in human reason and consent. John Locke argued that governments exist to protect natural rights to life, liberty, and property; Montesquieu urged dividing executive, legislative, and judicial powers; and Mary Wollstonecraft exposed the hypocrisy of excluding women from rational education and citizenship. Across the Atlantic, the American, French, and Haitian revolutions put these universal claims to severe tests—most dramatically in Saint-Domingue, where enslaved people forced the abolition of slavery and founded Haiti in 1804.',
    source: 'OpenStax, World History, Volume 2: from 1400 (2023), Ch. 7 Enlightenment & Revolutions; Library of Congress, Declaration of the Rights of Man (1789); Mary Wollstonecraft, A Vindication of the Rights of Woman (1792).',
    steps: [
      {
        type: 'sort',
        prompt: 'Match each Enlightenment argument to the thinker most famously associated with it.',
        buckets: [
          { id: 'locke', label: 'John Locke' },
          { id: 'mont', label: 'Baron de Montesquieu' },
          { id: 'woll', label: 'Mary Wollstonecraft' },
        ],
        items: [
          { id: 'l1', text: 'Legitimate rule rests on consent of the governed to protect life, liberty, and property', bucket: 'locke' },
          { id: 'l2', text: 'Citizens hold a right to replace a government that systematically violates natural rights', bucket: 'locke' },
          { id: 'm1', text: 'Liberty survives only when legislative, executive, and judicial powers check one another', bucket: 'mont' },
          { id: 'm2', text: 'Concentrating lawmaking and law enforcement in one ruler breeds tyranny', bucket: 'mont' },
          { id: 'w1', text: 'Women possess the same capacity for reason as men and deserve equal public education', bucket: 'woll' },
          { id: 'w2', text: 'Denying women civic rights contradicts the Enlightenment\'s own claim of universal reason', bucket: 'woll' },
        ],
        hint: 'Pair consent and natural rights with Locke, divided branches with Montesquieu, and women\'s rational equality with Wollstonecraft.',
        explanation: 'Together these thinkers reshaped modern politics: Locke justified constitutional consent, Montesquieu supplied institutional checks, and Wollstonecraft pressed Enlightenment universality against gender exclusion.',
      },
      {
        type: 'quiz',
        prompt: 'Why do historians treat the Haitian Revolution (1791–1804) as a decisive test of Enlightenment ideals of universal human rights?',
        choices: [
          'It restored the French monarchy across the Caribbean',
          'Enslaved people in Saint-Domingue seized the language of liberty to abolish plantation slavery and establish the first Black republic in the Americas',
          'It rejected written constitutions in favor of hereditary feudal estates',
          'It succeeded without any military or diplomatic conflict with European powers',
        ],
        answer: 1,
        hint: 'Consider how Saint-Domingue\'s enslaved majority responded when France proclaimed the Rights of Man while trying to preserve colonial sugar plantations.',
        explanation: 'While the American and early French revolutions left chattel slavery intact, Haitian revolutionaries led by Toussaint Louverture and Jean-Jacques Dessalines insisted that universal liberty applied to everyone, shattering colonial assumptions across the Atlantic.',
      },
      {
        type: 'quiz',
        prompt: 'Under John Locke\'s social contract theory, when does a ruler forfeit legitimate authority over citizens?',
        choices: [
          'Whenever taxes are debated in an elected parliament',
          'When the ruler breaks the trust by systematically violating citizens\' natural rights and ruling arbitrarily without consent',
          'Whenever the nation experiences a poor harvest',
          'Only when an outside empire invades the territory',
        ],
        answer: 1,
        hint: 'Locke viewed government as a conditional trust between citizens and magistrates, not a permanent surrender of rights.',
        explanation: 'Unlike Thomas Hobbes, who favored near-absolute stability, Locke argued that sovereign power is fiduciary: when rulers repeatedly abuse rights and govern outside the law, citizens may dissolve the government and form a new one.',
      },
    ],
  },
  {
    courseId: 'english-7',
    session: 3,
    title: 'Industrialization, Urbanization & Nineteenth-Century Reform',
    skill: 'Analyze how steam power and rail networks reshaped cities and sparked labor, public-health, and suffrage reform movements.',
    brief: 'Coal-fired steam engines, mechanized mills, and steel railways transformed production and compressed distance across the nineteenth century. Millions left rural villages for crowded factory towns where unregulated shifts, child labor, smoke, and contaminated water triggered waves of cholera and injury. At the same time, rapid urbanization and mass-circulation newspapers helped ordinary workers, abolitionists, and women\'s suffrage organizers build unions, lobby for sanitation and factory laws, and expand democratic participation.',
    source: 'OpenStax, World History, Volume 2: from 1400 (2023), Ch. 8–9 Industrialization & Reform; UK National Archives, 1833 Factory Act & Public Health Records.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This nineteenth-century industrial corridor shows both the engines of urban growth and the public-health crisis reformers confronted. Match each numbered pin to its feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Industrial city corridor', fill: MUTED, fontSize: 11 },
            // Factory building upper-left with smokestacks
            { tag: 'rect', x: 32, y: 66, width: 88, height: 42, fill: '#334155', stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'rect', x: 42, y: 38, width: 12, height: 28, fill: '#475569', stroke: '#fbbf24', strokeWidth: 1.5 },
            { tag: 'rect', x: 64, y: 42, width: 12, height: 24, fill: '#475569', stroke: '#fbbf24', strokeWidth: 1.5 },
            { tag: 'circle', cx: 52, cy: 32, r: 5, fill: MUTED, opacity: 0.5 },
            { tag: 'circle', cx: 66, cy: 30, r: 6, fill: MUTED, opacity: 0.4 },
            // Dense worker tenements upper-right
            { tag: 'rect', x: 234, y: 48, width: 98, height: 60, fill: '#1e293b', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'rect', x: 244, y: 58, width: 14, height: 14, fill: '#f87171', opacity: 0.45 },
            { tag: 'rect', x: 266, y: 58, width: 14, height: 14, fill: '#f87171', opacity: 0.45 },
            { tag: 'rect', x: 288, y: 58, width: 14, height: 14, fill: '#f87171', opacity: 0.45 },
            { tag: 'rect', x: 310, y: 58, width: 14, height: 14, fill: '#f87171', opacity: 0.45 },
            { tag: 'rect', x: 244, y: 80, width: 14, height: 14, fill: '#f87171', opacity: 0.45 },
            { tag: 'rect', x: 266, y: 80, width: 14, height: 14, fill: '#f87171', opacity: 0.45 },
            // Rail line & freight depot center-lower-right
            { tag: 'line', x1: 20, y1: 128, x2: 340, y2: 128, stroke: '#94a3b8', strokeWidth: 2.5 },
            { tag: 'line', x1: 20, y1: 135, x2: 340, y2: 135, stroke: '#94a3b8', strokeWidth: 2.5 },
            { tag: 'rect', x: 186, y: 144, width: 112, height: 34, rx: 4, fill: PANEL, stroke: '#c084fc', strokeWidth: 2 },
            // Municipal clean water & sewer works lower-left
            { tag: 'circle', cx: 76, cy: 162, r: 22, fill: '#0f2f42', stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'path', d: 'M66 164 Q76 150 86 164 Q76 176 66 164', fill: '#38bdf8', opacity: 0.7 },
            { tag: 'text', x: 180, y: 212, text: 'Steam, rail, housing & public works', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'factory', label: 'Coal-fired mechanized textile mill', x: 76, y: 84 },
          { id: 'tenements', label: 'Overcrowded worker tenements', x: 284, y: 78 },
          { id: 'rail', label: 'Rail freight depot linking raw materials and ports', x: 242, y: 160 },
          { id: 'water', label: 'Municipal clean-water & sanitation works', x: 76, y: 162 },
        ],
        distractors: ['Medieval castle keep', 'Suburban interstate cloverleaf'],
        hint: 'Identify the smokestack factory, the gridded dense apartment block, the depot along the twin rail tracks, and the water-drop public works basin.',
        explanation: 'Steam factories pulled thousands into cramped tenements beside rail hubs. Mounting cholera outbreaks eventually forced cities to fund clean-water reservoirs and underground sewer systems—turning public health into a core municipal duty.',
      },
      {
        type: 'sort',
        prompt: 'Sort each development into either Industrial Transformation Drivers or Nineteenth-Century Social Reform Responses.',
        buckets: [
          { id: 'driver', label: 'Industrial transformation driver' },
          { id: 'reform', label: 'Social & political reform response' },
        ],
        items: [
          { id: 'd1', text: 'Watt\'s rotary steam engine powering mechanized looms away from rivers', bucket: 'driver' },
          { id: 'd2', text: 'Bessemer steel rails cutting overland freight time and cost dramatically', bucket: 'driver' },
          { id: 'd3', text: 'Shift from home workshops to synchronized clock-regulated factory floors', bucket: 'driver' },
          { id: 'r1', text: 'Factory acts restricting child labor hours and requiring safety guards', bucket: 'reform' },
          { id: 'r2', text: 'Trade unions bargaining collectively for safer shifts and living wages', bucket: 'reform' },
          { id: 'r3', text: 'Suffrage campaigns organizing mass petitions via cheap print newspapers', bucket: 'reform' },
        ],
        hint: 'Separate technological and organizational changes in production from collective efforts to protect workers, health, and voting rights.',
        explanation: 'Steam, steel, and factory discipline generated immense output alongside acute social strain, prompting labor, public-health, abolitionist, and suffrage movements to redefine the responsibilities of modern states.',
      },
      {
        type: 'sim',
        prompt: 'You advise a nineteenth-century industrial city council balancing factory productivity against worker health and literacy. Set maximum daily factory hours, sanitation funding, and public schooling hours so Public Health >= 75, Child Literacy >= 70, and Industrial Output stays >= 60.',
        goalText: 'Reach Public Health >= 75, Child Literacy >= 70, and Industrial Output >= 60.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'health', label: 'Public Health Index', unit: 'pts', decimals: 0, bias: 60, weights: { shiftHrs: -3, sanitation: 6, schoolHrs: 2 }, gaugeMax: 100 },
            { id: 'literacy', label: 'Child Literacy Rate', unit: '%', decimals: 0, bias: 32, weights: { shiftHrs: -2, sanitation: 2, schoolHrs: 10 }, gaugeMax: 100 },
            { id: 'output', label: 'Industrial Output Index', unit: 'pts', decimals: 0, bias: 28, weights: { shiftHrs: 5, sanitation: -1, schoolHrs: -2 }, gaugeMax: 100 },
          ],
        },
        controls: [
          { id: 'shiftHrs', label: 'Max Daily Shift (hours)', min: 8, max: 14, step: 1, initial: 14 },
          { id: 'sanitation', label: 'Sanitation Works Investment (1–10)', min: 1, max: 10, step: 1, initial: 1 },
          { id: 'schoolHrs', label: 'Mandatory Youth Schooling (hrs/day)', min: 0, max: 6, step: 1, initial: 0 },
        ],
        check: {
          health: { min: 75 },
          literacy: { min: 70 },
          output: { min: 60 },
        },
        solution: { shiftHrs: 10, sanitation: 7, schoolHrs: 5 },
        hint: 'Cut exhausting 14-hour shifts down toward 9–10 hours, raise sanitation funding significantly, and introduce 5 hours of youth schooling while watching that output remains at least 60.',
        explanation: 'At a 10-hour workday with strong sanitation (7) and 5 hours of youth schooling, health climbs to 82, literacy reaches 76%, and output stays solid at 61—reflecting how nineteenth-century reforms improved urban life without collapsing industry.',
      },
    ],
  },
  {
    courseId: 'english-7',
    session: 4,
    title: 'Decolonization, Universal Human Rights & Global Modernity',
    skill: 'Evaluate the 1948 Universal Declaration of Human Rights, anti-colonial independence movements, and postwar multilateralism.',
    brief: 'Emerging from the devastation of World War II and the Holocaust, delegates from diverse legal and cultural traditions drafted the 1948 Universal Declaration of Human Rights (UDHR), affirming that inherent dignity belongs to every person regardless of nationality, race, or gender. Simultaneously, mass anti-colonial movements across Asia and Africa dismantled centuries-old European empires. Gathering at the 1955 Bandung Conference in Indonesia, newly independent states championed sovereignty, racial equality, and non-alignment amid Cold War pressures.',
    source: 'OpenStax, World History, Volume 2: from 1400 (2023), Ch. 14–15 Decolonization & Global Rights; United Nations, Universal Declaration of Human Rights (1948), un.org.',
    steps: [
      {
        type: 'quiz',
        prompt: 'What made the 1948 Universal Declaration of Human Rights a landmark departure in international law and ethics?',
        choices: [
          'It granted rights only to citizens of victorious Allied empires',
          'It proclaimed that fundamental rights belong inherently to all human beings everywhere, placing moral limits on how any state treats its own residents',
          'It replaced national constitutions with a single global police force',
          'It covered only maritime trade and tariff schedules',
        ],
        answer: 1,
        hint: 'Previously, international law dealt almost exclusively with relations between states rather than how governments treated people inside their own borders.',
        explanation: 'Adopted by the UN General Assembly without a single negative vote, the UDHR established a common global benchmark asserting that individual dignity and rights transcend national sovereignty and colonial boundaries.',
      },
      {
        type: 'sort',
        prompt: 'The 1948 UDHR bridges two major families of rights. Sort each provision into either Civil & Political Rights or Economic, Social & Cultural Rights.',
        buckets: [
          { id: 'civil', label: 'Civil & political rights' },
          { id: 'econ', label: 'Economic, social & cultural rights' },
        ],
        items: [
          { id: 'c1', text: 'Freedom of thought, conscience, expression, and peaceful assembly', bucket: 'civil' },
          { id: 'c2', text: 'Protection from arbitrary arrest and right to a fair public trial', bucket: 'civil' },
          { id: 'c3', text: 'Right to participate in government through free, periodic elections', bucket: 'civil' },
          { id: 'e1', text: 'Right to elementary education and wider access to technical and higher study', bucket: 'econ' },
          { id: 'e2', text: 'Right to just working conditions, equal pay, and joining trade unions', bucket: 'econ' },
          { id: 'e3', text: 'Right to an adequate standard of living including food, housing, and medical care', bucket: 'econ' },
        ],
        hint: 'Civil and political rights protect liberties and fair legal voice; economic and social rights address education, work, health, and livelihood.',
        explanation: 'Drafters including Eleanor Roosevelt, Peng-chun Chang, Hansa Mehta, and Charles Malik wove both political freedoms and social welfare guarantees into the UDHR, recognizing that civic liberty and material dignity reinforce one another.',
      },
      {
        type: 'sim',
        prompt: 'A newly independent state in 1960 is allocating a $500M five-year development budget after colonial rule left export railways intact but rural schools and clinics scarce. Allocate all $500M: primary schools 25–35%, rural clinics 20–30%, domestic roads & ports 20–30%, and smallholder farming support 15–25%.',
        goalText: 'Allocate all $500M: schools 25–35%, clinics 20–30%, roads/ports 20–30%, farming 15–25%.',
        formula: 'budget',
        params: {
          totalBudget: 500,
          unit: '$M',
          categories: [
            { id: 'schools', label: 'Primary Schools' },
            { id: 'clinics', label: 'Rural Clinics' },
            { id: 'infra', label: 'Domestic Roads & Ports' },
            { id: 'farming', label: 'Smallholder Farming' },
          ],
        },
        controls: [
          { id: 'schools', label: 'Primary Schools ($M)', min: 0, max: 500, step: 25, initial: 50 },
          { id: 'clinics', label: 'Rural Clinics ($M)', min: 0, max: 500, step: 25, initial: 50 },
          { id: 'infra', label: 'Domestic Roads & Ports ($M)', min: 0, max: 500, step: 25, initial: 350 },
          { id: 'farming', label: 'Smallholder Farming ($M)', min: 0, max: 500, step: 25, initial: 50 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_schools: { min: 25, max: 35 },
          pct_clinics: { min: 20, max: 30 },
          pct_infra: { min: 20, max: 30 },
          pct_farming: { min: 15, max: 25 },
        },
        solution: { schools: 150, clinics: 125, infra: 125, farming: 100 },
        hint: 'Each $50M equals 10% of the budget. Scale back export-heavy infrastructure from 70% to 20–30% and reinvest in schools, rural clinics, and smallholder agriculture.',
        explanation: 'A balanced postcolonial plan—$150M (30%) for schools, $125M (25%) for clinics, $125M (25%) for internal transport, and $100M (20%) for farmers—shifts investment from colonial extraction toward broad human development.',
      },
    ],
  },
]);
