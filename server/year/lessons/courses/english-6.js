// english-6 · CH 201 Ancient & Medieval Cultures (Core Humanities, Silver Core CO5)
// Four ancient-to-medieval humanities mini-lessons. Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#13263d';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'english-6',
    session: 1,
    title: 'Bronze Age Cities, Gilgamesh & Early Law',
    skill: 'Interpret Mesopotamian urban culture through the Epic of Gilgamesh and the social hierarchy of Hammurabi\'s Code.',
    brief: 'Along the floodplains of the Tigris and Euphrates, Bronze Age cities built irrigation canals, grain stores, and monumental temple ziggurats administered through wedge-shaped cuneiform records. Two surviving classics open windows into that world: the Epic of Gilgamesh confronts grief, friendship, and human mortality, while the Code of Hammurabi inscribes public law onto a black basalt stele—protecting commerce and contracts while enforcing sharp penalties graded by social rank.',
    source: 'OpenStax, World History, Volume 1: to 1500 (2023), Ch. 3 Early Civilizations; Louvre Museum Archive, Stele of Hammurabi; British Museum, Flood Tablet of Gilgamesh.',
    steps: [
      {
        type: 'quiz',
        prompt: 'What does the Code of Hammurabi reveal about justice and social structure in Old Babylonian society (~1755 BCE)?',
        choices: [
          'Every resident received identical punishments regardless of legal status',
          'Laws were publicly inscribed to curb arbitrary rulings, yet penalties varied sharply by rank—nobles, commoners, and enslaved people',
          'Judges relied solely on oral proverbs and refused written contracts',
          'Women had no property or dowry protections under Babylonian law',
        ],
        answer: 1,
        hint: 'Remember that "an eye for an eye" applied between social equals, whereas harming a commoner or enslaved person often resulted in a silver fine.',
        explanation: 'Hammurabi\'s stele made statutes publicly visible and standardized commercial and family rules, but it codified hierarchy: exact retaliation applied among free elites, while offenses against lower-status residents carried monetary fines.',
      },
      {
        type: 'sort',
        prompt: 'Sort each cultural motif or practice into either the Epic of Gilgamesh or the Code of Hammurabi.',
        buckets: [
          { id: 'gilg', label: 'Epic of Gilgamesh' },
          { id: 'hamm', label: 'Code of Hammurabi' },
        ],
        items: [
          { id: 'g1', text: 'Grief over the death of Enkidu drives a quest for immortality', bucket: 'gilg' },
          { id: 'g2', text: 'Utnapishtim recounts surviving a primordial flood sent by the gods', bucket: 'gilg' },
          { id: 'g3', text: 'A proud king learns to take lasting pride in the walls of Uruk', bucket: 'gilg' },
          { id: 'h1', text: 'Specifies silver fines or retaliation when a builder\'s house collapses', bucket: 'hamm' },
          { id: 'h2', text: 'Regulates irrigation upkeep so negligent farmers repay flooded neighbors', bucket: 'hamm' },
          { id: 'h3', text: 'Carved in Akkadian cuneiform on a public basalt monument', bucket: 'hamm' },
        ],
        hint: 'Separate the poetic narrative about mortality, friendship, and the flood from statutory regulations governing building, farming, and courts.',
        explanation: 'Gilgamesh explores existential limits—friendship, loss, and civic legacy—while Hammurabi\'s Code sets actionable legal rules for irrigation, construction, contracts, and public accountability.',
      },
      {
        type: 'diagram',
        prompt: 'This schematic shows a Bronze Age Mesopotamian city-state built along a river floodplain. Match each numbered pin to its urban feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Mesopotamian city-state', fill: MUTED, fontSize: 11 },
            // River on left
            { tag: 'path', d: 'M34 26 Q52 80 36 132 Q22 178 44 214', fill: 'none', stroke: '#38bdf8', strokeWidth: 12, opacity: 0.7 },
            // Irrigation canals branching into fields
            { tag: 'line', x1: 42, y1: 148, x2: 118, y2: 148, stroke: '#38bdf8', strokeWidth: 3 },
            { tag: 'line', x1: 40, y1: 170, x2: 118, y2: 170, stroke: '#38bdf8', strokeWidth: 3 },
            { tag: 'rect', x: 64, y: 138, width: 58, height: 42, fill: '#14452f', opacity: 0.6, stroke: '#34d399', strokeWidth: 1.5 },
            // City wall polygon on right half
            { tag: 'rect', x: 144, y: 40, width: 192, height: 148, rx: 8, fill: '#152538', stroke: '#d97706', strokeWidth: 4 },
            // Stepped ziggurat in center-top of city
            { tag: 'rect', x: 186, y: 98, width: 108, height: 16, fill: '#92400e', stroke: '#fbbf24', strokeWidth: 1.5 },
            { tag: 'rect', x: 202, y: 82, width: 76, height: 16, fill: '#b45309', stroke: '#fbbf24', strokeWidth: 1.5 },
            { tag: 'rect', x: 218, y: 66, width: 44, height: 16, fill: '#d97706', stroke: '#fbbf24', strokeWidth: 1.5 },
            // Scribal archive building lower right inside wall
            { tag: 'rect', x: 256, y: 136, width: 56, height: 34, rx: 4, fill: PANEL, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'line', x1: 266, y1: 147, x2: 302, y2: 147, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'line', x1: 266, y1: 155, x2: 296, y2: 155, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'line', x1: 266, y1: 163, x2: 300, y2: 163, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'text', x: 180, y: 208, text: 'Tigris-Euphrates urban core', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'canals', label: 'Irrigated barley fields and canals', x: 92, y: 158 },
          { id: 'ziggurat', label: 'Stepped temple ziggurat', x: 240, y: 82 },
          { id: 'archive', label: 'Cuneiform tablet archive & granary ledger', x: 284, y: 153 },
          { id: 'wall', label: 'Mud-brick defensive city wall', x: 148, y: 54 },
        ],
        distractors: ['Roman stone aqueduct', 'Medieval cathedral cloister'],
        hint: 'Identify the stepped pyramid temple, the ruled clay-ledger building inside the walls, the thick outer rampart, and the watered fields beside the river.',
        explanation: 'Canal irrigation fed dense populations, mud-brick walls protected the polis, the stepped ziggurat anchored religious and economic redistribution, and scribal archives tracked grain taxes and legal agreements in cuneiform.',
      },
    ],
  },
  {
    courseId: 'english-6',
    session: 2,
    title: 'Classical Athens: The Polis, Drama & Socratic Inquiry',
    skill: 'Analyze Athenian democratic institutions, tragic civic reflection, Socratic questioning, and Aristotle\'s ethical mean.',
    brief: 'Fifth-century BCE Athens invented a bold experiment in direct citizenship: male citizens debated laws directly in the Assembly (Ecclesia), attended civic tragedies by Sophocles and Euripides that probed hubris and moral conflict, and argued over justice in the marketplace. Yet democracy excluded women, resident foreigners (metics), and enslaved workers. Philosophers responded critically: Socrates exposed unexamined assumptions through dialogue, while Aristotle argued that virtue lies in a reasoned mean between deficiency and excess.',
    source: 'OpenStax, World History, Volume 1: to 1500 (2023), Ch. 6 Classical Greece; Plato, Apology; Aristotle, Nicomachean Ethics, Book II (MIT Classics Archive).',
    steps: [
      {
        type: 'quiz',
        prompt: 'In Plato\'s early dialogues, how does the Socratic method (elenchus) push a conversation partner toward deeper understanding?',
        choices: [
          'By delivering an uninterrupted lecture while listeners memorize definitions',
          'By asking probing questions that uncover contradictions in the partner\'s own assumptions',
          'By calling a majority vote in the Assembly to settle philosophical truths',
          'By rejecting reason in favor of mythic prophecy',
        ],
        answer: 1,
        hint: 'Think of Socrates\'s claim that recognizing what you do not yet know is the first step toward wisdom.',
        explanation: 'The elenchus tests a partner\'s definition through targeted follow-up questions until internal contradictions appear, clearing away false certainty so genuine inquiry can begin.',
      },
      {
        type: 'sort',
        prompt: 'Sort each group or institution in fifth-century BCE Athens into either Active Democratic Participation or Excluded from Citizenship Rights.',
        buckets: [
          { id: 'citizen', label: 'Active democratic participation' },
          { id: 'excluded', label: 'Excluded from voting citizenship' },
        ],
        items: [
          { id: 'c1', text: 'Adult free Athenian-born men voting directly in the Ecclesia (Assembly)', bucket: 'citizen' },
          { id: 'c2', text: 'Citizens selected by lot to serve on the Council of 500 (Boule) and juries', bucket: 'citizen' },
          { id: 'c3', text: 'Citizen playwrights and audiences debating civic duty at the City Dionysia', bucket: 'citizen' },
          { id: 'e1', text: 'Athenian women, who held religious roles but could not vote or hold office', bucket: 'excluded' },
          { id: 'e2', text: 'Metics—free resident foreigners who paid taxes and traded in Piraeus', bucket: 'excluded' },
          { id: 'e3', text: 'Enslaved people laboring in households, workshops, and silver mines', bucket: 'excluded' },
        ],
        hint: 'Athenian democracy broadened power among male citizens while sharply restricting who counted as a citizen.',
        explanation: 'Athenian institutions like the Assembly, lot-chosen juries, and civic theater gave male citizens remarkable direct voice, while women, metics, and enslaved laborers—the majority of residents—remained excluded from formal political power.',
      },
      {
        type: 'sim',
        prompt: 'In the Nicomachean Ethics, Aristotle defines virtues like courage and generosity as a golden mean between deficiency and excess. Tune boldness, prudence, giving, and stewardship so Courage Index sits in 45–55 and Generosity Index sits in 45–55 without sliding into recklessness, cowardice, stinginess, or waste.',
        goalText: 'Place both Courage Index and Generosity Index inside the 45–55 golden mean range.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'courage', label: 'Courage Index (45–55 = Mean)', unit: 'pts', decimals: 0, bias: 50, weights: { boldness: 5, prudence: -5 }, gaugeMax: 100 },
            { id: 'generosity', label: 'Generosity Index (45–55 = Mean)', unit: 'pts', decimals: 0, bias: 50, weights: { giving: 5, stewardship: -5 }, gaugeMax: 100 },
            { id: 'balance', label: 'Civic Temperance Score', unit: 'pts', decimals: 0, bias: 0, weights: { boldness: 2, prudence: 2, giving: 2, stewardship: 2 }, gaugeMax: 80 },
          ],
        },
        controls: [
          { id: 'boldness', label: 'Boldness in Risk (1–10)', min: 1, max: 10, step: 1, initial: 10 },
          { id: 'prudence', label: 'Prudent Restraint (1–10)', min: 1, max: 10, step: 1, initial: 2 },
          { id: 'giving', label: 'Open-Handed Giving (1–10)', min: 1, max: 10, step: 1, initial: 2 },
          { id: 'stewardship', label: 'Careful Stewardship (1–10)', min: 1, max: 10, step: 1, initial: 9 },
        ],
        check: {
          courage: { min: 45, max: 55 },
          generosity: { min: 45, max: 55 },
          balance: { min: 40 },
        },
        solution: { boldness: 6, prudence: 6, giving: 6, stewardship: 6 },
        hint: 'Right now high boldness with low prudence creates recklessness (90), while low giving with high stewardship creates stinginess (15). Bring each paired trait close together at moderate-to-strong levels.',
        explanation: 'Aristotle stresses that virtue is not timid mediocrity; it requires active practical wisdom (phronesis) that pairs substantial boldness with equal prudence and generous giving with responsible stewardship.',
      },
    ],
  },
  {
    courseId: 'english-6',
    session: 3,
    title: 'Roman Republic to Empire: Law, Rhetoric & Stoicism',
    skill: 'Trace checks on power in the Roman Republic, public codification in the Twelve Tables, and Stoic ethics under empire.',
    brief: 'After expelling its kings in 509 BCE, Rome developed a mixed constitution designed so no single magistrate could monopolize authority: two annual consuls led armies, the Senate advised on finance and foreign policy, assemblies voted on laws, and Tribunes of the Plebs wielded the veto to shield ordinary citizens. Written law began with the Twelve Tables (~450 BCE). As civil wars transformed the Republic into the Principate, thinkers from Cicero to Marcus Aurelius turned to rhetoric and Stoicism to define duty under political turbulence.',
    source: 'OpenStax, World History, Volume 1: to 1500 (2023), Ch. 6–7 Rome; Polybius, Histories Book VI; Marcus Aurelius, Meditations (MIT Classics Archive).',
    steps: [
      {
        type: 'diagram',
        prompt: 'Historian Polybius admired the Roman Republic\'s mixed constitution because each branch checked the others. Match each numbered pin to its Republican institution.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Roman Republic checks', fill: MUTED, fontSize: 11 },
            // Top box: Consuls
            { tag: 'rect', x: 118, y: 34, width: 124, height: 50, rx: 6, fill: PANEL, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'text', x: 180, y: 76, text: 'Two annual chiefs', fill: '#fbbf24', fontSize: 9.5, textAnchor: 'middle' },
            // Left box: Senate
            { tag: 'rect', x: 18, y: 98, width: 122, height: 52, rx: 6, fill: PANEL, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'text', x: 79, y: 142, text: 'Treasury & treaties', fill: '#38bdf8', fontSize: 9.5, textAnchor: 'middle' },
            // Right box: Assemblies
            { tag: 'rect', x: 220, y: 98, width: 122, height: 52, rx: 6, fill: PANEL, stroke: '#34d399', strokeWidth: 2 },
            { tag: 'text', x: 281, y: 142, text: 'Citizen law votes', fill: '#34d399', fontSize: 9.5, textAnchor: 'middle' },
            // Bottom box: Tribunes
            { tag: 'rect', x: 112, y: 162, width: 136, height: 48, rx: 6, fill: '#3a1f2d', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'text', x: 180, y: 202, text: 'Plebeian veto', fill: '#fca5a5', fontSize: 9.5, textAnchor: 'middle' },
            // Connecting check lines
            { tag: 'line', x1: 118, y1: 64, x2: 88, y2: 98, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 242, y1: 64, x2: 272, y2: 98, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 140, y1: 124, x2: 220, y2: 124, stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '4 3' },
            { tag: 'line', x1: 180, y1: 84, x2: 180, y2: 162, stroke: '#f87171', strokeWidth: 1.5, strokeDasharray: '3 3' },
          ],
        },
        hotspots: [
          { id: 'consuls', label: 'Consuls (annual executive & military command)', x: 180, y: 42 },
          { id: 'senate', label: 'Senate (deliberative elders, finance & foreign policy)', x: 79, y: 106 },
          { id: 'assemblies', label: 'Popular Assemblies (elect magistrates & pass laws)', x: 281, y: 106 },
          { id: 'tribunes', label: 'Tribunes of the Plebs (veto power protecting citizens)', x: 180, y: 169 },
        ],
        distractors: ['Praetorian Guard', 'Feudal Parliament'],
        hint: 'Match the two annual executives at top, the financial council on the left, the voting citizens on the right, and the veto-holding defenders at the bottom.',
        explanation: 'Each branch restrained the others: two Consuls could veto one another and served only one year, the Senate held the purse strings, Popular Assemblies passed statutes, and Tribunes could halt decrees harmful to plebeians.',
      },
      {
        type: 'sort',
        prompt: 'Sort each political feature into either the Roman Republic or the Roman Empire (Principate) established under Augustus.',
        buckets: [
          { id: 'rep', label: 'Roman Republic' },
          { id: 'emp', label: 'Roman Empire (Principate)' },
        ],
        items: [
          { id: 'r1', text: 'Two annually elected consuls sharing executive command', bucket: 'rep' },
          { id: 'r2', text: 'Open political competition among aristocratic factions in the Forum', bucket: 'rep' },
          { id: 'r3', text: 'Public posting of the Twelve Tables to limit patrician legal secrecy', bucket: 'rep' },
          { id: 'e1', text: 'A single princeps holding lifelong command over frontier legions', bucket: 'emp' },
          { id: 'e2', text: 'Dynastic or adoptive succession replacing contested consular elections', bucket: 'emp' },
          { id: 'e3', text: 'Centralized imperial bureaucracy governing provinces from Britain to Egypt', bucket: 'emp' },
        ],
        hint: 'Look for shared annual offices and contested civic politics versus lifelong centralized command.',
        explanation: 'Augustus kept Republican titles like "Senate" and "Consul" for legitimacy, but real military and administrative authority concentrated in the emperor\'s hands across a vast Mediterranean state.',
      },
      {
        type: 'quiz',
        prompt: 'Writing his personal Meditations on campaign, Emperor Marcus Aurelius draws on Stoic philosophy. Which core Stoic principle guides his reflections?',
        choices: [
          'Withdraw completely from civic duties to chase sensory pleasure',
          'Distinguish clearly between external events you cannot control and your own reasoned judgments and duty, which you can',
          'Measure moral worth solely by inherited wealth and military conquest',
          'Reject written law because natural impulses always point to justice',
        ],
        answer: 1,
        hint: 'Stoics from Epictetus to Marcus Aurelius focused on rational self-governance and service to the wider human community (cosmopolis).',
        explanation: 'Stoicism teaches that fortune, illness, and others\' praise lie outside our control, whereas integrity, fairness, and rational response remain within our power—calling citizens to steady public duty.',
      },
    ],
  },
  {
    courseId: 'english-6',
    session: 4,
    title: 'Medieval Crossroads: Silk Road, House of Wisdom & Universities',
    skill: 'Trace cross-cultural knowledge exchange across Afro-Eurasia from the Silk Road and Baghdad to medieval universities.',
    brief: 'Far from being an isolated "dark age," the medieval centuries connected East Asia, the Islamic world, and Europe through bustling overland and maritime networks. In Abbasid Baghdad, scholars at the House of Wisdom (Bayt al-Hikma) translated and expanded Greek, Persian, and Sanskrit works in algebra, optics, astronomy, and medicine. Centuries later, those Arabic texts and commentaries traveled through Toledo and Sicily into Europe\'s newly chartered universities, fueling Scholastic disputation and laying groundwork for later scientific breakthroughs.',
    source: 'OpenStax, World History, Volume 1: to 1500 (2023), Ch. 11–14; UNESCO Silk Roads Programme Archive; British Library, Medieval Manuscripts.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why was the Abbasid translation movement centered in Baghdad\'s House of Wisdom pivotal to global intellectual history?',
        choices: [
          'It banned non-Arabic scientific treatises so only poetry survived',
          'Scholars of diverse faiths translated Greek, Persian, and Indian works into Arabic and added original advances in algebra, optics, and medicine',
          'It replaced paper with stone tablets to slow the copying of books',
          'It closed trade routes between Baghdad, Samarkand, and the Mediterranean',
        ],
        answer: 1,
        hint: 'Think of thinkers like al-Khwarizmi (algebra) and Ibn al-Haytham (optics), who built on translated manuscripts rather than merely storing them.',
        explanation: 'The House of Wisdom was an active research hub where Muslim, Christian, and Jewish scholars synthesized Greek geometry, Indian numerals, and Persian astronomy—creating foundational works later translated into Latin.',
      },
      {
        type: 'sort',
        prompt: 'Match each medieval innovation or scholarly institution to the Afro-Eurasian region where it first flourished before spreading widely.',
        buckets: [
          { id: 'east', label: 'East Asia (Tang/Song China)' },
          { id: 'islamic', label: 'Islamic World (Abbasid/Andalus)' },
          { id: 'europe', label: 'Medieval Western Europe' },
        ],
        items: [
          { id: 'ea1', text: 'Papermaking, woodblock printing, and magnetic maritime compasses', bucket: 'east' },
          { id: 'ea2', text: 'High-fired porcelain and silk textiles exported along caravan routes', bucket: 'east' },
          { id: 'is1', text: 'Al-Khwarizmi\'s systematic algebra and Ibn Sina\'s Canon of Medicine', bucket: 'islamic' },
          { id: 'is2', text: 'Multilingual translation libraries in Baghdad and Cordoba', bucket: 'islamic' },
          { id: 'eu1', text: 'Self-governing degree-granting universities in Bologna, Paris, and Oxford', bucket: 'europe' },
          { id: 'eu2', text: 'Scholastic quaestio debates reconciling Aristotelian logic with theology', bucket: 'europe' },
        ],
        hint: 'Track where paper/compasses originated, where algebra and medical encyclopedias blossomed, and where chartered studium generale universities formed.',
        explanation: 'Medieval knowledge was deeply interconnected: Chinese papermaking reached Baghdad and made affordable books possible, Islamic scholars advanced math and medicine, and European universities absorbed those translations into Scholastic curricula.',
      },
      {
        type: 'sim',
        prompt: 'You are stewarding a 600-dinars patronage fund for a medieval center of learning along a major trade crossroads. Spend all 600 dinars: dedicate 25–35% to manuscript translation and paper, 20–30% to astronomy and medical instruments, 20–30% to teaching stipends, and 15–25% to traveling-scholar lodging.',
        goalText: 'Allocate all 600 dinars: translation 25–35%, instruments 20–30%, stipends 20–30%, lodging 15–25%.',
        formula: 'budget',
        params: {
          totalBudget: 600,
          unit: 'dinars',
          categories: [
            { id: 'translation', label: 'Manuscripts & Paper' },
            { id: 'instruments', label: 'Astronomy & Medicine' },
            { id: 'stipends', label: 'Faculty Stipends' },
            { id: 'lodging', label: 'Scholar Lodging' },
          ],
        },
        controls: [
          { id: 'translation', label: 'Manuscripts & Paper (dinars)', min: 0, max: 600, step: 30, initial: 60 },
          { id: 'instruments', label: 'Astronomy & Medicine (dinars)', min: 0, max: 600, step: 30, initial: 60 },
          { id: 'stipends', label: 'Faculty Stipends (dinars)', min: 0, max: 600, step: 30, initial: 360 },
          { id: 'lodging', label: 'Scholar Lodging (dinars)', min: 0, max: 600, step: 30, initial: 120 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_translation: { min: 25, max: 35 },
          pct_instruments: { min: 20, max: 30 },
          pct_stipends: { min: 20, max: 30 },
          pct_lodging: { min: 15, max: 25 },
        },
        solution: { translation: 180, instruments: 150, stipends: 150, lodging: 120 },
        hint: 'Each 60 dinars equals 10% of the 600-dinar endowment. Cut stipends from 60% down to 20–30% and fund manuscripts and instruments.',
        explanation: 'Spending 180 dinars (30%) on manuscripts and paper, 150 (25%) on astrolabes and medical texts, 150 (25%) on teaching stipends, and 120 (20%) on scholar hospitality mirrors how medieval endowments sustained cross-cultural learning.',
      },
    ],
  },
]);
