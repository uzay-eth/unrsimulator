// Course nursing-6 "NURS 364 · Pathophysiology & Pharmacology Foundations" (Orvis School of Nursing).
// Four foundational clinical science mini-lessons: cellular adaptation & inflammation, ADME & half-life, pharmacodynamics, acid-base.
// Educational practice only; real care always follows the prescriber's order, clinical protocols, and a current drug reference.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#132842';
const GRID = '#244163';
const CYAN = '#38bdf8';
const AMBER = '#f5b942';
const MINT = '#34d399';
const ROSE = '#fb7185';
const PURPLE = '#a78bfa';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'nursing-6',
    session: 1,
    title: 'Cellular Adaptation, Ischemia & Acute Inflammation',
    skill: 'Classify reversible cellular adaptations, trace ischemic cell swelling, and map the vascular and cellular phases of acute inflammation.',
    brief: 'Cells adapt to sustained stress through atrophy (shrinking in size), hypertrophy (enlarging in size), hyperplasia (increasing cell number), or metaplasia (reversibly replacing one mature cell type with another better suited to irritation). When oxygen delivery fails (ischemia), aerobic ATP production drops, stalling the Na+/K+-ATPase pump and causing cellular swelling. Tissue injury triggers acute inflammation: vasodilation brings warmth and redness, leaky capillaries produce exudate swelling, neutrophils migrate to clear debris, and mediators sensitize pain receptors.',
    source: 'OpenStax, Anatomy and Physiology 2e, ch. 4 (Tissue Injury & Repair) and ch. 21 (Inflammatory Response); NIH MedlinePlus & StatPearls (NCBI Bookshelf), "Cellular Adaptation" & "Acute Inflammation".',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each clinical example into the reversible cellular adaptation it best illustrates.',
        buckets: [
          { id: 'grow', label: 'Hypertrophy / Hyperplasia' },
          { id: 'atrophy', label: 'Atrophy' },
          { id: 'meta', label: 'Metaplasia' },
        ],
        items: [
          { id: 'g1', text: 'Left ventricular muscle wall thickening in chronic untreated hypertension', bucket: 'grow' },
          { id: 'g2', text: 'Liver cells dividing to regenerate functional tissue after partial resection', bucket: 'grow' },
          { id: 'a1', text: 'Calf muscle shrinking after six weeks immobilized in a plaster leg cast', bucket: 'atrophy' },
          { id: 'a2', text: 'Brain gyri narrowing as neurons shrink with reduced trophic signaling in aging', bucket: 'atrophy' },
          { id: 'm1', text: 'Ciliated airway epithelium shifting to stratified squamous cells in chronic smokers', bucket: 'meta' },
          { id: 'm2', text: 'Lower esophageal lining shifting to intestinal-like columnar cells in chronic acid reflux', bucket: 'meta' },
        ],
        hint: 'Bigger/more cells = hypertrophy or hyperplasia; smaller cells from disuse/low signal = atrophy; swapping one mature cell type for a tougher one = metaplasia.',
        explanation: 'Hypertrophy enlarges existing cells (like cardiac myocytes under high pressure) and hyperplasia increases cell count (like regenerating hepatocytes). Atrophy reduces cell size under disuse, while metaplasia swaps one adult tissue type for another to withstand chronic irritation.',
      },
      {
        type: 'diagram',
        prompt: 'This cross-section depicts acute inflammation minutes to hours after a minor skin puncture. Match each numbered marker to the physiological process shown.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 15, text: 'Acute Inflammation: Tissue & Capillary View', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // epidermis top layer with puncture gap around x=175..195
            { tag: 'rect', x: 24, y: 30, width: 146, height: 18, rx: 3, fill: '#78350f', stroke: AMBER, strokeWidth: 1.5 },
            { tag: 'rect', x: 196, y: 30, width: 140, height: 18, rx: 3, fill: '#78350f', stroke: AMBER, strokeWidth: 1.5 },
            // interstitial dermis zone
            { tag: 'rect', x: 24, y: 48, width: 312, height: 92, fill: '#172554', opacity: 0.6 },
            // swelling dome/fluid arrows in middle-right interstitium
            { tag: 'ellipse', cx: 184, cy: 86, rx: 46, ry: 22, fill: '#1e3a8a', stroke: CYAN, strokeWidth: 1.5, strokeDasharray: '4,3' },
            // sensory nerve fiber on upper-right dermis
            { tag: 'polyline', points: '330,68 296,68 278,82 264,74', fill: 'none', stroke: AMBER, strokeWidth: 2.5 },
            { tag: 'circle', cx: 264, cy: 74, r: 4, fill: AMBER },
            // capillary vessel along lower zone (dilated toward center-left)
            { tag: 'path', d: 'M24 148 L120 144 C150 140 210 140 240 146 L336 148 L336 184 L240 186 C210 192 150 192 120 188 L24 184 Z', fill: '#7f1d1d', stroke: ROSE, strokeWidth: 2 },
            // endothelial gap + emigrating neutrophil squeezing upward at x=212
            { tag: 'circle', cx: 212, cy: 132, r: 7, fill: MINT, stroke: INK, strokeWidth: 1.5 },
            { tag: 'circle', cx: 194, cy: 108, r: 6, fill: MINT, stroke: INK, strokeWidth: 1.5 },
            // red blood cells inside dilated vessel
            { tag: 'ellipse', cx: 76, cy: 166, rx: 8, ry: 5, fill: ROSE },
            { tag: 'ellipse', cx: 112, cy: 164, rx: 8, ry: 5, fill: ROSE },
            { tag: 'ellipse', cx: 148, cy: 168, rx: 8, ry: 5, fill: ROSE },
            // bottom cue far from hotspots
            { tag: 'text', x: 180, y: 210, text: 'Capillary lumen (bottom) -> Interstitial tissue (top)', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'vaso', label: 'Vasodilation & hyperemia (redness/heat)', x: 96, y: 166 },
          { id: 'edema', label: 'Fluid exudate accumulation (swelling)', x: 158, y: 84 },
          { id: 'neutro', label: 'Neutrophil emigration (chemotaxis)', x: 222, y: 132 },
          { id: 'pain', label: 'Sensory nociceptor activation (pain)', x: 282, y: 74 },
        ],
        distractors: ['Skeletal muscle atrophy', 'Fibrotic scar remodeling'],
        hint: 'Match the dilated red blood vessel (bottom left), the dashed fluid pocket in the dermis (center), the green white blood cell squeezing out of the vessel wall, and the yellow nerve ending (upper right).',
        explanation: 'Histamine and prostaglandins dilate arterioles (warmth/redness) and open endothelial gaps so plasma fluid leaks out (edema) and neutrophils emigrate toward pathogens, while bradykinin and swelling trigger nociceptors (pain).',
      },
      {
        type: 'quiz',
        prompt: 'During acute myocardial ischemia, cells lose oxygen and aerobic ATP production falls sharply. What is the immediate cellular consequence of ATP depletion?',
        choices: [
          'The Na+/K+-ATPase pump fails, allowing sodium and water to enter and cause acute cell swelling',
          'Cells immediately divide faster via physiologic hyperplasia',
          'Lysosomes permanently seal shut so no enzymes can ever leak',
          'Cell membranes thicken into keratinized squamous layers within minutes',
        ],
        answer: 0,
        hint: 'Which energy-dependent membrane pump normally keeps sodium out and prevents osmotic water influx?',
        explanation: 'Without ATP from oxidative phosphorylation, the Na+/K+-ATPase membrane pump stalls. Sodium accumulates intracellularly, drawing water in by osmosis and causing reversible hydropic cell swelling—the earliest hallmark of hypoxic injury.',
      },
    ],
  },
  {
    courseId: 'nursing-6',
    session: 2,
    title: 'Pharmacokinetics: ADME & Drug Half-Life',
    skill: 'Trace ADME processes, calculate drug elimination over half-lives, and explain hepatic first-pass metabolism and protein binding.',
    brief: 'Pharmacokinetics describes what the body does to a drug across four stages (ADME): Absorption into blood, Distribution to tissues, Metabolism (primarily hepatic CYP450 enzymes), and Excretion (mainly renal clearance). Oral drugs travel via the portal vein through the liver first, where first-pass metabolism can inactivate a fraction before systemic circulation. In blood, only unbound (free) drug is pharmacologically active; low albumin increases free-drug levels. One elimination half-life (t1/2) removes 50% of active drug; steady state on scheduled dosing takes about 4–5 half-lives.',
    source: 'OpenStax, Pharmacology for Nurses (2024), ch. 2 (Pharmacokinetics: ADME, First-Pass & Half-Life); Open RN, Nursing Pharmacology (CVTC).',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each clinical pharmacokinetic event into Absorption & Distribution or Metabolism & Excretion.',
        buckets: [
          { id: 'ad', label: 'Absorption & Distribution' },
          { id: 'me', label: 'Metabolism & Excretion' },
        ],
        items: [
          { id: 'a1', text: 'An IV bolus achieving 100% immediate bioavailability in systemic plasma', bucket: 'ad' },
          { id: 'a2', text: 'Warfarin binding 99% to plasma albumin, leaving only 1% free active drug', bucket: 'ad' },
          { id: 'a3', text: 'Lipid-soluble anesthetics crossing the blood-brain barrier into CNS tissue', bucket: 'ad' },
          { id: 'm1', text: 'Hepatic CYP450 enzymes converting a lipophilic drug into water-soluble metabolites', bucket: 'me' },
          { id: 'm2', text: 'Glomerular filtration clearing unchanged vancomycin into the urine', bucket: 'me' },
          { id: 'm3', text: 'Grapefruit juice inhibiting intestinal/hepatic CYP3A4 enzyme breakdown', bucket: 'me' },
        ],
        hint: 'Getting into blood and reaching target tissues = Absorption & Distribution; chemical breakdown and body removal = Metabolism & Excretion.',
        explanation: 'Bioavailability, plasma protein binding, and tissue crossing govern absorption and distribution. CYP450 biotransformation and renal glomerular filtration govern metabolism and excretion, determining elimination half-life.',
      },
      {
        type: 'sim',
        prompt: 'A patient receives a single 400 mg IV dose of a drug with an elimination half-life (t1/2) of 4 hours. Advance the elapsed time until the active drug remaining in plasma drops to 50 mg (12.5% of the starting dose).',
        goalText: 'Active Drug in Plasma between 48 mg and 52 mg.',
        formula: 'decay',
        params: {
          initial: 400,
          halfLife: 4,
          unit: 'mg',
          parentLabel: 'Active Drug in Plasma',
          daughterLabel: 'Drug Eliminated',
        },
        controls: [
          { id: 'elapsed', label: 'Hours since IV dose', min: 0, max: 24, step: 2, initial: 2 },
        ],
        check: {
          remaining: { min: 48, max: 52 },
        },
        solution: { elapsed: 12 },
        hint: 'Each 4-hour half-life cuts the remaining amount in half: 400 -> 200 -> 100 -> 50 mg. Count how many 4-hour intervals that takes.',
        explanation: 'After 1 half-life (4 hr) = 200 mg; 2 half-lives (8 hr) = 100 mg; 3 half-lives (12 hr) = 50 mg (87.5% eliminated). Most drugs are considered effectively cleared (>96% eliminated) after 5 half-lives (20 hr here).',
      },
      {
        type: 'quiz',
        prompt: 'Why is the standard oral dose of certain drugs (such as propranolol or oral morphine) substantially larger than the intravenous dose for the same systemic effect?',
        choices: [
          'Stomach acid always multiplies oral drug potency before absorption',
          'Blood draining the GI tract passes through the liver via the hepatic portal vein, where first-pass metabolism inactivates much of the oral dose',
          'Intravenous medications skip target receptors and stay permanently bound to albumin',
          'The kidneys excrete oral tablets before they enter the bloodstream',
        ],
        answer: 1,
        hint: 'Trace the anatomical route from the small intestine before blood joins the systemic circulation.',
        explanation: 'Oral medications absorbed across the GI tract travel first through the hepatic portal vein into the liver. High first-pass hepatic metabolism breaks down a large fraction before it reaches systemic circulation, whereas IV doses bypass first-pass extraction.',
      },
    ],
  },
  {
    courseId: 'nursing-6',
    session: 3,
    title: 'Pharmacodynamics: Receptors, Agonists & Therapeutic Index',
    skill: 'Interpret log dose-response curves, distinguish agonists from antagonists, and evaluate narrow therapeutic index monitoring.',
    brief: 'Pharmacodynamics describes what a drug does to the body at molecular targets. A full agonist binds a receptor and elicits maximal cellular response (Emax); a partial agonist binds the same receptor but produces a lower ceiling even at high doses. A competitive antagonist binds without activating the receptor, shifting the agonist\'s dose-response curve to the right (higher EC50, same Emax if outcompeted). Drugs with a narrow therapeutic index (like warfarin, digoxin, lithium, or vancomycin) have a slim margin between effective and toxic levels and require close serum or lab monitoring.',
    source: 'OpenStax, Pharmacology for Nurses (2024), ch. 2–3 (Pharmacodynamics, Dose-Response & Therapeutic Index); NIH MedlinePlus Drug Safety; Open RN, Nursing Pharmacology.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This log dose-response graph compares a full agonist alone (cyan), a full agonist plus competitive antagonist (amber dashed), and a partial agonist (purple). Match each numbered marker to its pharmacodynamic landmark.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 15, text: 'Log Dose-Response Curves', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // axes
            { tag: 'line', x1: 52, y1: 184, x2: 334, y2: 184, stroke: INK, strokeWidth: 1.5 },
            { tag: 'line', x1: 52, y1: 30, x2: 52, y2: 184, stroke: INK, strokeWidth: 1.5 },
            // 50% and 100% horizontal reference lines
            { tag: 'line', x1: 52, y1: 44, x2: 334, y2: 44, stroke: GRID, strokeWidth: 1, strokeDasharray: '3,4' },
            { tag: 'line', x1: 52, y1: 114, x2: 334, y2: 114, stroke: GRID, strokeWidth: 1, strokeDasharray: '3,4' },
            // Full agonist curve (cyan): rises from (64, 180) through (140, 114) to plateau at y=44
            { tag: 'path', d: 'M64 180 C106 178 122 146 140 114 C158 82 174 48 214 44 L326 44', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            // Competitive antagonist shifted curve (amber dashed): rises through (236, 114) to y=44
            { tag: 'path', d: 'M152 180 C196 178 216 148 236 114 C256 80 276 48 314 44 L330 44', fill: 'none', stroke: AMBER, strokeWidth: 2.5, strokeDasharray: '6,4' },
            // Partial agonist curve (purple): plateaus around 55% (y=106)
            { tag: 'path', d: 'M68 180 C112 178 136 156 164 132 C192 112 222 108 260 106 L326 106', fill: 'none', stroke: PURPLE, strokeWidth: 2.5 },
            // vertical drop from EC50 at x=140
            { tag: 'line', x1: 140, y1: 114, x2: 140, y2: 184, stroke: MINT, strokeWidth: 1.5, strokeDasharray: '3,3' },
            // axis captions far from hotspots
            { tag: 'text', x: 194, y: 206, text: 'Log Drug Dose', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 22, y: 114, text: '50%', fill: MUTED, fontSize: 9, textAnchor: 'middle' },
            { tag: 'text', x: 22, y: 46, text: '100%', fill: MUTED, fontSize: 9, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'ec50', label: 'Full agonist EC50 (50% effect potency)', x: 140, y: 114 },
          { id: 'emax', label: 'Full agonist maximal efficacy (Emax)', x: 226, y: 44 },
          { id: 'antag', label: 'Right-shifted curve (competitive antagonist)', x: 248, y: 100 },
          { id: 'partial', label: 'Partial agonist lower efficacy ceiling', x: 298, y: 120 },
        ],
        distractors: ['Hepatic first-pass clearance', 'Renal elimination half-life'],
        hint: 'Find the 50% midpoint on the cyan curve (EC50), the top 100% plateau (Emax), the dashed amber curve shifted to higher doses, and the purple curve leveling off well below 100%.',
        explanation: 'EC50 marks the dose giving 50% of maximal effect (a measure of potency), while Emax is the maximal response (efficacy). A competitive antagonist shifts the full-agonist curve right without lowering Emax, whereas a partial agonist caps out at a lower ceiling.',
      },
      {
        type: 'quiz',
        prompt: 'A hospitalized patient is prescribed a narrow therapeutic index (NTI) antibiotic such as vancomycin or an NTI cardiac drug like digoxin. What nursing safeguard is most critical?',
        choices: [
          'Double the maintenance dose whenever a scheduled dose is 30 minutes late',
          'Monitor therapeutic drug levels or target labs, kidney/liver function, and drug interactions closely because toxic doses sit close to effective doses',
          'Stop checking vital signs once the patient feels better on day one',
          'Substitute any over-the-counter herbal supplement without notifying the prescriber',
        ],
        answer: 1,
        hint: 'When the therapeutic window between effective concentration and toxic concentration is very slim, small shifts in clearance or interactions matter immediately.',
        explanation: 'Narrow therapeutic index medications have little margin for error: minor renal impairment, CYP450 interactions, or dosing errors can trigger serious toxicity or treatment failure, requiring scheduled serum monitoring and vigilant assessment.',
      },
      {
        type: 'sort',
        prompt: 'Sort each clinical medication mechanism into Agonist action (activates receptor) or Antagonist action (blocks receptor).',
        buckets: [
          { id: 'ag', label: 'Agonist (activates receptor)' },
          { id: 'ant', label: 'Antagonist (blocks receptor)' },
        ],
        items: [
          { id: 'a1', text: 'Albuterol binding beta-2 receptors to relax bronchial smooth muscle', bucket: 'ag' },
          { id: 'a2', text: 'Morphine activating mu-opioid receptors to reduce severe acute pain', bucket: 'ag' },
          { id: 'a3', text: 'Buprenorphine partially activating mu-opioid receptors with a ceiling effect', bucket: 'ag' },
          { id: 'b1', text: 'Naloxone competitively displacing opioids from mu receptors to reverse respiratory depression', bucket: 'ant' },
          { id: 'b2', text: 'Metoprolol blocking cardiac beta-1 receptors to slow heart rate and lower workload', bucket: 'ant' },
          { id: 'b3', text: 'Diphenhydramine blocking H1 histamine receptors to relieve allergic itching', bucket: 'ant' },
        ],
        hint: 'Agonists (full or partial) turn the receptor on to trigger a cellular response; antagonists occupy the receptor to block endogenous or drug activation.',
        explanation: 'Albuterol, morphine, and buprenorphine activate their receptors (full or partial agonists). Naloxone, metoprolol, and diphenhydramine bind receptors without activating them, blocking other ligands from producing a response.',
      },
    ],
  },
  {
    courseId: 'nursing-6',
    session: 4,
    title: 'Fluid Balance & Arterial Acid-Base Compensation',
    skill: 'Classify respiratory vs. metabolic arterial blood gas imbalances and predict pulmonary vs. renal acid-base compensation.',
    brief: 'Normal arterial blood gas (ABG) values are pH 7.35–7.45, PaCO2 35–45 mm Hg (respiratory acid component), and HCO3- 22–26 mEq/L (metabolic base component). Use ROME to spot the primary driver: in Respiratory imbalances pH and PaCO2 move in Opposite directions (high CO2 drops pH); in Metabolic imbalances pH and HCO3- move in the Equal direction (low HCO3- drops pH). Lungs compensate within minutes by altering ventilation, while kidneys compensate over hours to days by retaining or excreting bicarbonate.',
    source: 'OpenStax, Anatomy and Physiology 2e, ch. 26 (Fluid, Electrolyte, and Acid-Base Balance); NIH MedlinePlus, "Blood Gases"; StatPearls (NCBI Bookshelf), "Arterial Blood Gas".',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each uncompensated arterial blood gas (ABG) profile by whether the primary disturbance is Respiratory (PaCO2 drives pH) or Metabolic (HCO3- drives pH).',
        buckets: [
          { id: 'resp', label: 'Primary respiratory disorder' },
          { id: 'met', label: 'Primary metabolic disorder' },
        ],
        items: [
          { id: 'r1', text: 'pH 7.26, PaCO2 58 mm Hg (high), HCO3- 24 mEq/L — hypoventilation after opioid overdose', bucket: 'resp' },
          { id: 'r2', text: 'pH 7.51, PaCO2 28 mm Hg (low), HCO3- 24 mEq/L — rapid breathing in acute panic attack', bucket: 'resp' },
          { id: 'r3', text: 'pH 7.30, PaCO2 52 mm Hg (high), HCO3- 25 mEq/L — acute severe asthma exacerbation', bucket: 'resp' },
          { id: 'm1', text: 'pH 7.24, PaCO2 40 mm Hg, HCO3- 16 mEq/L (low) — diabetic ketoacidosis', bucket: 'met' },
          { id: 'm2', text: 'pH 7.50, PaCO2 41 mm Hg, HCO3- 32 mEq/L (high) — prolonged vomiting losing gastric acid', bucket: 'met' },
          { id: 'm3', text: 'pH 7.29, PaCO2 39 mm Hg, HCO3- 18 mEq/L (low) — severe diarrhea losing bicarbonate', bucket: 'met' },
        ],
        hint: 'Check which parameter is abnormal and matches the pH shift: PaCO2 opposite to pH = respiratory; HCO3- same direction as pH = metabolic.',
        explanation: 'Elevated PaCO2 acidifies blood (respiratory acidosis) and low PaCO2 alkalinizes it (respiratory alkalosis). Low HCO3- acidifies blood (metabolic acidosis, as in DKA or diarrhea) while high HCO3- alkalinizes it (metabolic alkalosis, as in prolonged vomiting).',
      },
      {
        type: 'quiz',
        prompt: 'A patient in diabetic ketoacidosis (metabolic acidosis: pH 7.24, HCO3- 15 mEq/L) develops deep, rapid breathing (Kussmaul respirations). What is the physiological purpose of this breathing pattern?',
        choices: [
          'Retain extra carbon dioxide to make the blood more acidic',
          'Blow off carbon dioxide (lower PaCO2) to buffer the excess acid and pull arterial pH back toward normal',
          'Excrete glucose directly through the alveoli',
          'Force the kidneys to immediately excrete bicarbonate within two minutes',
        ],
        answer: 1,
        hint: 'CO2 acts as a volatile acid in blood (CO2 + H2O <-> H+ + HCO3-). What happens to pH when the lungs exhale more CO2?',
        explanation: 'Rapid, deep breathing lowers PaCO2, shifting the carbonic acid equilibrium to consume H+ ions and nudge arterial pH back toward 7.35–7.45. Pulmonary compensation starts within minutes, far faster than renal compensation.',
      },
      {
        type: 'sim',
        prompt: 'A patient with chronic COPD retains carbon dioxide at PaCO2 = 55 mm Hg (uncompensated pH ≈ 7.25). Keep PaCO2 fixed at 55 mm Hg and tune renal bicarbonate (HCO3-) retention to model chronic metabolic compensation returning arterial pH into the normal 7.35–7.45 range.',
        goalText: 'Keep PaCO2 = 55 mm Hg and raise renal HCO3- until Arterial pH lands in 7.35–7.45.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'paco2Val', label: 'Arterial PaCO2', bias: 0, weights: { paco2: 1 }, unit: 'mm Hg', decimals: 0, gaugeMax: 70 },
            { id: 'ph', label: 'Estimated Arterial pH', bias: 7.368, weights: { hco3: 0.018, paco2: -0.01 }, decimals: 2, gaugeMax: 7.8 },
          ],
        },
        controls: [
          { id: 'paco2', label: 'Arterial PaCO2 (mm Hg)', min: 30, max: 65, step: 5, initial: 55 },
          { id: 'hco3', label: 'Renal HCO3- (mEq/L)', min: 16, max: 38, step: 2, initial: 24 },
        ],
        check: {
          paco2Val: { min: 55, max: 55 },
          ph: { min: 7.35, max: 7.45 },
        },
        solution: { paco2: 55, hco3: 32 },
        hint: 'Leave PaCO2 at 55 mm Hg (chronic CO2 retention) and raise HCO3- above the normal 24 mEq/L—renal compensation retains extra bicarbonate to offset the respiratory acid.',
        explanation: 'With chronic PaCO2 at 55 mm Hg, raising renal HCO3- retention to 30–34 mEq/L (e.g., 32 mEq/L) lifts arterial pH to ~7.39, inside the 7.35–7.45 range. In chronic respiratory acidosis, kidneys compensate over days by conserving bicarbonate and excreting H+.',
      },
    ],
  },
]);
