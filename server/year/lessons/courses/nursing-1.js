// nursing-1 · Health Sciences Foundations (Nursing, Orvis School of Nursing)
// Four intro health-science mini-lessons: vital signs, cardiac blood flow, IV drip math, weight-based dosing.
// Educational practice only; real care always follows the provider's order and a current drug reference.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const BODY = '#cbd5e1';

export default Object.freeze([
  {
    courseId: 'nursing-1',
    session: 1,
    title: 'Vital Signs and Pulse Points',
    skill: 'Recognise normal adult resting vital signs, classify a blood pressure reading, and locate the main pulse sites.',
    brief: 'Vital signs are the first data a nurse collects. For a resting adult, a heart rate of 60 to 100 beats per minute, a respiratory rate of roughly 12 to 20 breaths per minute, oxygen saturation of 95% or higher and an oral temperature near 98.6 °F (37 °C) are typical. Blood pressure is classified by American Heart Association categories. Pulses can be felt wherever an artery runs close to the skin over firm tissue.',
    source: 'MedlinePlus, "Vital signs"; American Heart Association, "Understanding Blood Pressure Readings"; OpenStax, Anatomy and Physiology 2e, ch. 20 (pulse and blood pressure).',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort these resting adult readings: within the usual normal range, or needs follow-up?',
        buckets: [
          { id: 'normal', label: 'Within normal range' },
          { id: 'follow', label: 'Needs follow-up' },
        ],
        items: [
          { id: 'n1', text: 'Heart rate 72 beats/min', bucket: 'normal' },
          { id: 'n2', text: 'Respiratory rate 16 breaths/min', bucket: 'normal' },
          { id: 'n3', text: 'Oral temperature 98.4 °F (36.9 °C)', bucket: 'normal' },
          { id: 'f1', text: 'SpO2 88% on room air', bucket: 'follow' },
          { id: 'f2', text: 'Resting heart rate 128 beats/min', bucket: 'follow' },
          { id: 'f3', text: 'Respiratory rate 30 breaths/min', bucket: 'follow' },
        ],
        hint: 'Compare each to the adult ranges: heart rate 60-100, breathing roughly 12-20, oxygen saturation 95% or higher, temperature close to 98.6 °F.',
        explanation: 'A heart rate of 72, breathing at 16 and a temperature of 98.4 °F are all normal at rest. SpO2 of 88% suggests low blood oxygen, a resting heart rate of 128 is tachycardia, and 30 breaths per minute is tachypnea. Each needs reassessment and reporting, interpreted alongside how the patient looks.',
      },
      {
        type: 'quiz',
        prompt: 'An adult\'s blood pressure is 134/78 mm Hg. Using the American Heart Association categories, how is this reading classified?',
        choices: [
          'Normal',
          'Elevated',
          'Stage 1 hypertension',
          'Stage 2 hypertension',
        ],
        answer: 2,
        hint: 'Check the top (systolic) and bottom (diastolic) numbers separately; the reading falls in whichever category is higher.',
        explanation: 'AHA categories: normal is below 120 and below 80; elevated is 120-129 with diastolic below 80; stage 1 is 130-139 or 80-89; stage 2 is 140+ or 90+. A systolic of 134 makes this stage 1 even though 78 is normal. A diagnosis needs averaged readings taken on separate occasions, not one measurement.',
      },
      {
        type: 'diagram',
        prompt: 'The figure faces you in anatomical position (palms forward), so the patient\'s right side is on your left. Match each numbered pin to the pulse site it marks.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 18, text: 'Front view', fill: MUTED, fontSize: 11 },
            { tag: 'circle', cx: 180, cy: 31, r: 15, fill: BODY },
            { tag: 'rect', x: 174, y: 45, width: 12, height: 14, fill: BODY },
            { tag: 'rect', x: 150, y: 58, width: 60, height: 72, rx: 10, fill: BODY },
            { tag: 'polyline', points: '154,64 134,100 124,136', fill: 'none', stroke: BODY, strokeWidth: 11 },
            { tag: 'polyline', points: '206,64 226,100 236,136', fill: 'none', stroke: BODY, strokeWidth: 11 },
            { tag: 'circle', cx: 122, cy: 145, r: 7, fill: BODY },
            { tag: 'circle', cx: 238, cy: 145, r: 7, fill: BODY },
            { tag: 'polyline', points: '166,126 162,166 160,186', fill: 'none', stroke: BODY, strokeWidth: 13 },
            { tag: 'polyline', points: '194,126 198,166 200,186', fill: 'none', stroke: BODY, strokeWidth: 13 },
            { tag: 'ellipse', cx: 154, cy: 191, rx: 12, ry: 5, fill: BODY },
            { tag: 'ellipse', cx: 206, cy: 191, rx: 12, ry: 5, fill: BODY },
            { tag: 'text', x: 70, y: 212, text: 'Patient\'s right', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 290, y: 212, text: 'Patient\'s left', fill: INK, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'carotid', label: 'Carotid (side of neck)', x: 188, y: 54 },
          { id: 'brachial', label: 'Brachial (inner elbow)', x: 227, y: 100 },
          { id: 'radial', label: 'Radial (thumb side of wrist)', x: 124, y: 136 },
          { id: 'femoral', label: 'Femoral (groin)', x: 170, y: 132 },
          { id: 'pedal', label: 'Dorsalis pedis (top of foot)', x: 206, y: 190 },
        ],
        hint: 'Work from head to toe: neck, bend of the arm, wrist, where the thigh meets the trunk, and the top of the foot.',
        explanation: 'Pulses are felt where an artery lies near the surface: carotid at the side of the neck, brachial in the inner elbow (used for blood-pressure cuffs and infant checks), radial at the thumb side of the wrist (the most common adult check), femoral in the groin and dorsalis pedis on top of the foot (checks circulation to the legs).',
      },
    ],
  },
  {
    courseId: 'nursing-1',
    session: 2,
    title: 'Blood Flow Through the Heart',
    skill: 'Trace blood through the four heart chambers and the pulmonary and systemic circuits, and tell oxygen-rich from oxygen-poor vessels.',
    brief: 'The heart is two pumps side by side. The right side receives oxygen-poor blood from the body through the venae cavae and pumps it to the lungs. The left side receives oxygen-rich blood from the lungs through the pulmonary veins and pumps it to the whole body through the aorta. Valves keep blood moving one way: right atrium, right ventricle, lungs, left atrium, left ventricle, aorta.',
    source: 'OpenStax, Anatomy and Physiology 2e, ch. 19 "The Cardiovascular System: The Heart" (heart anatomy and blood flow); NIH NHLBI, "How the Heart Works".',
    steps: [
      {
        type: 'diagram',
        prompt: 'This simplified heart is drawn as if you are facing the patient, so the patient\'s right side is on your left. Match each numbered pin to its chamber or vessel.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // superior vena cava into right atrium
            { tag: 'rect', x: 96, y: 18, width: 18, height: 44, fill: '#3b82f6' },
            // aorta arch out of the left ventricle
            { tag: 'path', d: 'M232 122 L232 40 C232 20 300 20 300 40 L300 58', fill: 'none', stroke: '#ef4444', strokeWidth: 9 },
            // chambers
            { tag: 'rect', x: 70, y: 62, width: 100, height: 55, rx: 8, fill: '#1e3a8a', stroke: '#60a5fa', strokeWidth: 2 },
            { tag: 'rect', x: 70, y: 122, width: 100, height: 68, rx: 8, fill: '#1e3a8a', stroke: '#60a5fa', strokeWidth: 3 },
            { tag: 'rect', x: 190, y: 62, width: 100, height: 55, rx: 8, fill: '#7f1d1d', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'rect', x: 190, y: 122, width: 100, height: 68, rx: 8, fill: '#7f1d1d', stroke: '#f87171', strokeWidth: 6 },
            // septum and valves
            { tag: 'line', x1: 180, y1: 58, x2: 180, y2: 194, stroke: INK, strokeWidth: 3 },
            { tag: 'line', x1: 105, y1: 119.5, x2: 135, y2: 119.5, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 225, y1: 119.5, x2: 255, y2: 119.5, stroke: INK, strokeWidth: 2 },
            { tag: 'text', x: 120, y: 210, text: 'Patient\'s right', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 240, y: 210, text: 'Patient\'s left', fill: INK, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'ra', label: 'Right atrium', x: 130, y: 90 },
          { id: 'rv', label: 'Right ventricle', x: 120, y: 156 },
          { id: 'la', label: 'Left atrium', x: 262, y: 90 },
          { id: 'lv', label: 'Left ventricle', x: 262, y: 156 },
          { id: 'aorta', label: 'Aorta', x: 300, y: 46 },
        ],
        hint: 'Atria are the upper receiving chambers and ventricles the lower pumping chambers. The biggest artery arches out of the chamber with the thickest wall.',
        explanation: 'The upper chambers are the atria and the lower ones the ventricles. Because the drawing faces you, the patient\'s right atrium and ventricle are on your left. The left ventricle has the thickest wall because it pumps into the high-pressure systemic circuit, through the aorta to the whole body.',
      },
      {
        type: 'quiz',
        prompt: 'Which chamber pumps oxygen-poor blood into the pulmonary arteries toward the lungs?',
        choices: [
          'Right atrium',
          'Right ventricle',
          'Left atrium',
          'Left ventricle',
        ],
        answer: 1,
        hint: 'The lungs receive blood that has just come back from the body. Which side of the heart handles that blood, and which chamber on that side does the pumping?',
        explanation: 'The right ventricle pumps oxygen-poor blood through the pulmonary valve into the pulmonary trunk and arteries to the lungs, where it picks up oxygen and releases carbon dioxide. The left ventricle pumps oxygen-rich blood to the body through the aorta.',
      },
      {
        type: 'sort',
        prompt: 'Sort each structure by the blood it normally carries in an adult: oxygen-rich or oxygen-poor.',
        buckets: [
          { id: 'rich', label: 'Oxygen-rich blood' },
          { id: 'poor', label: 'Oxygen-poor blood' },
        ],
        items: [
          { id: 'r1', text: 'Pulmonary veins', bucket: 'rich' },
          { id: 'r2', text: 'Left atrium', bucket: 'rich' },
          { id: 'r3', text: 'Aorta', bucket: 'rich' },
          { id: 'p1', text: 'Superior vena cava', bucket: 'poor' },
          { id: 'p2', text: 'Right ventricle', bucket: 'poor' },
          { id: 'p3', text: 'Pulmonary arteries', bucket: 'poor' },
        ],
        hint: '"Artery" means a vessel carrying blood away from the heart and "vein" means toward it; neither word tells you the oxygen level. Ask whether the blood is heading to the lungs or coming from them.',
        explanation: 'Blood returning from the body (venae cavae, right atrium, right ventricle, pulmonary arteries) is oxygen-poor. Blood returning from the lungs (pulmonary veins, left atrium, left ventricle, aorta) is oxygen-rich. The pulmonary vessels are the classic exception to "arteries carry oxygen-rich blood".',
      },
    ],
  },
  {
    courseId: 'nursing-1',
    session: 3,
    title: 'IV Drip Rate Calculation',
    skill: 'Calculate a gravity IV drip rate in drops per minute from the ordered volume, time and tubing drop factor.',
    brief: 'When IV fluid runs by gravity instead of a pump, the nurse counts drops in the drip chamber. The formula is: drops per minute = volume (mL) × drop factor (gtt/mL) ÷ time (minutes). The drop factor is printed on the tubing package: macrodrip sets deliver 10, 15 or 20 drops per mL, microdrip sets 60 drops per mL. Since you cannot count part of a drop, round to the nearest whole drop.',
    source: 'Open RN (Chippewa Valley Technical College), Nursing Skills and Nursing Pharmacology: IV therapy and dosage calculation; OpenStax, Pharmacology for Nurses (2024).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Order: 500 mL of 0.9% sodium chloride over 4 hours. The tubing drop factor is 20 gtt/mL. What drip rate should you set?',
        choices: [
          '21 gtt/min',
          '42 gtt/min',
          '83 gtt/min',
          '125 gtt/min',
        ],
        answer: 1,
        hint: 'Convert the hours to minutes first, then use volume × drop factor ÷ minutes.',
        explanation: '4 hours = 240 minutes. 500 mL × 20 gtt/mL ÷ 240 min = 41.7, rounded to 42 gtt/min. 83 gtt/min would empty the bag in 2 hours instead of 4, and 125 is the mL/hr rate, not drops.',
      },
      {
        type: 'sim',
        prompt: 'Order: 1,000 mL of lactated Ringer\'s over 8 hours by gravity, using macrodrip tubing with a drop factor of 15 gtt/mL. Set the volume and the infusion time in minutes to match the order and read off the drip rate.',
        goalText: 'Match the order: 1,000 mL over the correct number of minutes, giving about 31 gtt/min and 125 mL/hr.',
        formula: 'dosage',
        params: { mode: 'drip', dropFactor: 15 },
        controls: [
          { id: 'volumeMl', label: 'Volume to infuse (mL)', min: 250, max: 1000, step: 250, initial: 1000 },
          { id: 'minutes', label: 'Infusion time (min)', min: 60, max: 720, step: 30, initial: 240 },
        ],
        check: {
          volumeMl: { min: 1000, max: 1000 },
          gttPerMin: { min: 31, max: 32 },
          mlPerHr: { min: 124, max: 126 },
        },
        solution: { volumeMl: 1000, minutes: 480 },
        hint: 'How many minutes are in 8 hours? The starting time is too short, so the bag would run in far too fast.',
        explanation: '8 hours = 480 minutes. 1,000 mL × 15 gtt/mL ÷ 480 min = 31.25, so set about 31 gtt/min, which is 125 mL/hr. Running it over 240 minutes would deliver the same litre twice as fast, a fluid-overload risk for patients with heart or kidney disease.',
      },
      {
        type: 'quiz',
        prompt: 'A child\'s order is 50 mL/hr and you are using microdrip tubing (60 gtt/mL). How many drops per minute should you count?',
        choices: [
          '5 gtt/min',
          '12 gtt/min',
          '50 gtt/min',
          '3,000 gtt/min',
        ],
        answer: 2,
        hint: 'Work one hour: 50 mL × 60 gtt/mL, divided by 60 minutes. Notice what the two 60s do.',
        explanation: 'With 60 gtt/mL tubing, the drops-per-minute rate equals the mL-per-hour rate, because the 60 drops per mL cancel the 60 minutes per hour: 50 × 60 ÷ 60 = 50 gtt/min. Microdrip tubing is used when small, precise volumes are needed, as in paediatrics.',
      },
    ],
  },
  {
    courseId: 'nursing-1',
    session: 4,
    title: 'Weight-Based Dosing and Safe Dose Ranges',
    skill: 'Convert pounds to kilograms, calculate a mg/kg dose, and check whether an ordered dose falls inside the safe range.',
    brief: 'Many medications, especially for children, are dosed by body weight in milligrams per kilogram. The steps: convert weight to kilograms (lb ÷ 2.2), multiply by the safe mg/kg range, and compare the order with that range before giving anything. Children\'s acetaminophen, for example, is typically 10 to 15 mg/kg per dose every 4 to 6 hours, no more than 5 doses in 24 hours. Real orders are always checked against a current drug reference.',
    source: 'Open RN (Chippewa Valley Technical College), Nursing Pharmacology: weight-based dosage calculation; MedlinePlus Drug Information, "Acetaminophen".',
    steps: [
      {
        type: 'quiz',
        prompt: 'A child weighs 44 lb. What is the child\'s weight in kilograms, the unit used for mg/kg dosing?',
        choices: [
          '9.7 kg',
          '20 kg',
          '44 kg',
          '96.8 kg',
        ],
        answer: 1,
        hint: 'One kilogram is about 2.2 pounds, so kilograms are always the smaller number. Divide, do not multiply.',
        explanation: '44 lb ÷ 2.2 lb/kg = 20 kg. Multiplying instead (96.8) would more than quadruple every weight-based dose, which is why nurses double-check unit conversions and many hospitals record weight in kilograms only.',
      },
      {
        type: 'sim',
        prompt: 'The 20 kg child is ordered children\'s acetaminophen oral suspension, 160 mg per 5 mL (32 mg/mL). The safe range is 10 to 15 mg/kg per dose, at most 5 doses and 75 mg/kg in 24 hours. Choose a dose volume and a daily schedule.',
        goalText: 'Give 10-15 mg/kg per dose and keep the total daily dose at or below 1,500 mg (75 mg/kg for 20 kg).',
        formula: 'dosage',
        params: { mode: 'weight', weightKg: 20, stockConcMgPerMl: 32, doseUnit: 'mg' },
        controls: [
          { id: 'volumeMl', label: 'Dose volume (mL)', min: 0, max: 15, step: 0.5, initial: 12 },
          { id: 'dosesPerDay', label: 'Doses per 24 hours', min: 1, max: 5, step: 1, initial: 5 },
        ],
        check: {
          perKg: { min: 10, max: 15 },
          dailyDose: { max: 1500 },
        },
        solution: { volumeMl: 7.5, dosesPerDay: 4 },
        hint: 'The safe single dose is 20 kg × 10 to 15 mg/kg = 200 to 300 mg. At 32 mg per mL, how many mL is that?',
        explanation: '7.5 mL × 32 mg/mL = 240 mg, which is 12 mg/kg, inside 10 to 15 mg/kg. Four doses a day (every 6 hours) gives 960 mg, well under 1,500 mg. The starting 12 mL would be 384 mg (19.2 mg/kg), an overdose for this child.',
      },
      {
        type: 'sort',
        prompt: 'For the same 20 kg child (safe range 10-15 mg/kg per dose), sort each ordered single dose of acetaminophen.',
        buckets: [
          { id: 'below', label: 'Below the range' },
          { id: 'within', label: 'Within 10-15 mg/kg' },
          { id: 'above', label: 'Above the range' },
        ],
        items: [
          { id: 'd160', text: '160 mg', bucket: 'below' },
          { id: 'd180', text: '180 mg', bucket: 'below' },
          { id: 'd240', text: '240 mg', bucket: 'within' },
          { id: 'd300', text: '300 mg', bucket: 'within' },
          { id: 'd320', text: '320 mg', bucket: 'above' },
          { id: 'd480', text: '480 mg', bucket: 'above' },
        ],
        hint: 'First work out the range in milligrams for 20 kg, then compare each dose. The endpoints count as inside.',
        explanation: '20 kg × 10-15 mg/kg = 200-300 mg per dose. 160 and 180 mg (8 and 9 mg/kg) are below range and may not work; 240 and 300 mg are safe; 320 mg (16 mg/kg) and 480 mg (24 mg/kg) are too high. Any dose outside the range is held and clarified with the prescriber.',
      },
    ],
  },
]);
