// Course pack: nursing-2 Clinical Practice Methods (Orvis School of Nursing).
// Four Reno-day sessions, three interactive mini-game steps each; all four game types appear across the course.
// Builds on nursing-1 (vital-sign ranges and pulses, heart blood flow, gravity IV drip rates, weight-based dosing).
// Patient numbers and orders are illustrative teaching examples, not clinical guidance.

const BG = { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' };
const PANEL = '#12233c';
const BLUE = '#2f6db5';
const AMBER = '#e0a32e';
const ROSE = '#ff6b6b';
const INK = '#e2e8f0';
const MUTED = '#8899aa';
const PIN = '#ff9f6b';

// Chain of infection: five links on a ring around the infectious agent, drawn clockwise from the top.
const RING = [[180, 40], [251, 92], [224, 176], [136, 176], [109, 92]];
function ringArrow([x1, y1], [x2, y2], r = 19) {
  const L = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / L;
  const uy = (y2 - y1) / L;
  const ex = x2 - ux * r;
  const ey = y2 - uy * r;
  const bx = ex - ux * 7;
  const by = ey - uy * 7;
  const f = (n) => Number(n.toFixed(1));
  return [
    { tag: 'line', x1: f(x1 + ux * r), y1: f(y1 + uy * r), x2: f(bx), y2: f(by), stroke: MUTED, strokeWidth: 2 },
    { tag: 'polygon', points: `${f(ex)},${f(ey)} ${f(bx - uy * 4)},${f(by + ux * 4)} ${f(bx + uy * 4)},${f(by - ux * 4)}`, fill: MUTED },
  ];
}

// SBAR card: four full-width sentence boxes with pins alternating left and right.
const SBAR_ROWS = [
  [42, 'Day 2 after hip surgery; history of COPD', 62],
  [87, 'Please come assess him within 15 minutes', 298],
  [132, 'Bed 4: SpO2 dropped to 89% this hour', 62],
  [177, 'I think his breathing is getting worse', 298],
];

export default Object.freeze([
  {
    courseId: 'nursing-2',
    session: 1,
    title: 'Infection Prevention and the Chain of Infection',
    skill: 'Trace the six links of the chain of infection and choose standard or transmission-based precautions.',
    brief: 'An infection spreads through a chain: an infectious agent lives in a reservoir, leaves through a portal of exit, travels by a mode of transmission, enters through a portal of entry, and infects a susceptible host. Breaking any link stops it. Standard precautions (hand hygiene, plus gloves, gown or mask whenever contact with blood or body fluids is expected) apply to every patient. Transmission-based precautions, contact, droplet or airborne, are added for specific infections.',
    source: 'CDC/HICPAC, 2007 Guideline for Isolation Precautions; CDC, Principles of Epidemiology in Public Health Practice, Lesson 1 (chain of infection); WHO, My 5 Moments for Hand Hygiene.',
    steps: [
      {
        type: 'quiz',
        prompt: 'What is the single most effective way to prevent spreading infection between patients?',
        choices: [
          'Performing hand hygiene at the right moments',
          'Wearing a surgical mask at all times',
          'Giving every patient antibiotics',
          'Wearing the same gloves from room to room',
        ],
        answer: 0,
        hint: 'The WHO\'s "My 5 Moments for Hand Hygiene" is built around this one action.',
        explanation: 'Hand hygiene with alcohol-based rub, or soap and water when hands are visibly soiled or after caring for C. difficile, breaks the most common mode of transmission. Reusing gloves between patients spreads germs instead.',
      },
      {
        type: 'sort',
        prompt: 'Sort each infection-control action by the type of precaution it belongs to.',
        buckets: [
          { id: 'standard', label: 'Standard (every patient)' },
          { id: 'contact', label: 'Contact precautions' },
          { id: 'resp', label: 'Droplet or airborne' },
        ],
        items: [
          { id: 'hands', text: 'Hand hygiene before and after touching any patient', bucket: 'standard' },
          { id: 'blood', text: 'Gloves when drawing blood from any patient', bucket: 'standard' },
          { id: 'cdiff', text: 'Gown and gloves to enter the room of a patient with C. difficile', bucket: 'contact' },
          { id: 'mrsa', text: 'Gown and gloves for every entry to care for an MRSA-infected wound', bucket: 'contact' },
          { id: 'flu', text: 'A surgical mask when working close to a patient with influenza', bucket: 'resp' },
          { id: 'tb', text: 'A fit-tested N95 and a negative-pressure room for suspected TB', bucket: 'resp' },
        ],
        hint: 'Standard precautions depend on the task (will I touch blood or body fluids?). Transmission-based precautions depend on the patient\'s diagnosis and how that germ spreads.',
        explanation: 'Hand hygiene and gloves for blood draws are standard for everyone. C. difficile and MRSA spread by touch, so contact precautions add gown and gloves at every entry. Influenza spreads by droplets (mask), while TB is airborne (N95 and an airborne-infection isolation room).',
      },
      {
        type: 'diagram',
        prompt: 'The infectious agent sits at the center of this chain of infection. Label the other five links, which run clockwise from the top.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'circle', cx: 180, cy: 115, r: 24, fill: '#3a1d24', stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 180, y: 112, text: 'infectious', fill: INK, fontSize: 8, textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 123, text: 'agent', fill: INK, fontSize: 9, fontWeight: 'bold', textAnchor: 'middle' },
            ...RING.flatMap((p, i) => ringArrow(p, RING[(i + 1) % RING.length])),
            ...RING.map(([cx, cy]) => ({ tag: 'circle', cx, cy, r: 16, fill: PANEL, stroke: AMBER, strokeWidth: 2 })),
          ],
        },
        hotspots: [
          { id: 'reservoir', label: 'Reservoir', x: 180, y: 40 },
          { id: 'exit', label: 'Portal of exit', x: 251, y: 92 },
          { id: 'mode', label: 'Mode of transmission', x: 224, y: 176 },
          { id: 'entry', label: 'Portal of entry', x: 136, y: 176 },
          { id: 'host', label: 'Susceptible host', x: 109, y: 92 },
        ],
        hint: 'The agent needs a place to live, a way out, a way to travel, a way in, and someone who can be infected.',
        explanation: 'For influenza: a sick person is the reservoir, the respiratory tract is the portal of exit, droplets are the mode of transmission, another person\'s nose or mouth is the portal of entry, and an unvaccinated patient is a susceptible host. Masks, hand hygiene and vaccination each break a link.',
      },
    ],
  },
  {
    courseId: 'nursing-2',
    session: 2,
    title: 'Temperature and Respiratory Assessment',
    skill: 'Convert temperatures against a fever threshold, count respirations accurately, and classify breathing rates.',
    brief: 'Assessment turns raw numbers into clinical meaning. Thermometers may read in Celsius while a protocol is written in Fahrenheit: F = 1.8 x C + 32, and a common adult fever threshold is 38.0 degrees C (100.4 degrees F). Respirations are counted for 30 to 60 seconds without telling the patient, and described by rate, depth and effort. For resting adults, 12 to 20 breaths per minute is normal (eupnea), fewer than 12 is bradypnea, and more than 20 is tachypnea.',
    source: 'Open RN, Nursing Skills (Chippewa Valley Technical College, 2021): vital signs and respiratory assessment; CDC, fever definition (measured temperature of 100.4 degrees F / 38 degrees C or greater).',
    steps: [
      {
        type: 'sim',
        prompt: 'A thermometer reads in Celsius, but your unit\'s fever protocol is written in Fahrenheit: fever is 100.4 degrees F or higher. Set a Celsius reading that is a low-grade fever, from 100.4 to 101.4 degrees F.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'fahrenheit', label: 'Temperature', unit: 'deg F', decimals: 1, bias: 32, weights: { celsius: 1.8 }, gaugeMax: 106 },
          ],
        },
        goalText: 'Convert with F = 1.8 x C + 32 and land the reading between 100.4 and 101.4 degrees F.',
        controls: [
          { id: 'celsius', label: 'Temperature (degrees C)', min: 35, max: 42, step: 0.1, initial: 35 },
        ],
        check: { fahrenheit: { min: 100.4, max: 101.4 } },
        solution: { celsius: 38 },
        hint: 'Solve 100.4 = 1.8 x C + 32: subtract 32, then divide by 1.8. Normal body temperature, about 37 degrees C, converts to 98.6 degrees F.',
        explanation: '38.0 degrees C x 1.8 + 32 = 100.4 degrees F, the threshold, and anything up to 38.5 degrees C (101.3 F) stays in the band. Always record which route you used, since rectal readings run higher than oral and axillary readings run lower.',
      },
      {
        type: 'quiz',
        prompt: 'After counting a patient\'s pulse, a nurse keeps her fingers on the wrist while she counts respirations. Why?',
        choices: [
          'People who know their breathing is being watched tend to change their rate',
          'Respirations can only be counted by feeling the pulse',
          'It doubles the accuracy of the pulse count',
          'Hospital policy forbids looking at a patient\'s chest',
        ],
        answer: 0,
        hint: 'Breathing is partly under voluntary control. What happens if someone announces they are counting your breaths?',
        explanation: 'Breathing is the one vital sign patients can easily control, so announcing the count can change it. Counting while appearing to check the pulse gives a truer resting rate. Count a full minute if the rhythm is irregular.',
      },
      {
        type: 'sort',
        prompt: 'Sort each resting adult\'s respiratory finding.',
        buckets: [
          { id: 'brady', label: 'Bradypnea (under 12)' },
          { id: 'eupnea', label: 'Normal, eupnea (12-20)' },
          { id: 'tachy', label: 'Tachypnea (over 20)' },
        ],
        items: [
          { id: 'opioid', text: '8 breaths/min an hour after an opioid dose', bucket: 'brady' },
          { id: 'sedated', text: '10 breaths/min, deeply sedated', bucket: 'brady' },
          { id: 'even', text: '16 breaths/min, even and unlabored', bucket: 'eupnea' },
          { id: 'rest', text: '14 breaths/min while reading in bed', bucket: 'eupnea' },
          { id: 'fever', text: '24 breaths/min with a fever of 39 degrees C', bucket: 'tachy' },
          { id: 'postop', text: '28 breaths/min, shallow, after abdominal surgery', bucket: 'tachy' },
        ],
        hint: 'Use the adult resting cutoffs: fewer than 12 is too slow, more than 20 is too fast.',
        explanation: 'Opioids and sedation depress the breathing drive, so slow rates after them need prompt reassessment. 14 and 16 are normal. Fever raises metabolic demand, and post-operative pain causes rapid, shallow breathing; both are tachypnea to report.',
      },
    ],
  },
  {
    courseId: 'nursing-2',
    session: 3,
    title: 'Medication Safety: Rights, Identifiers and Labels',
    skill: 'Apply the rights of medication administration, identify patients with two identifiers, and read a drug label.',
    brief: 'Medication errors are a leading cause of preventable harm. Nurses check the rights of medication administration: right patient, right drug, right dose, right route, right time and right documentation. The Joint Commission requires at least two patient identifiers, such as full name and date of birth, never a room number. A drug label carries the generic name, strength (concentration), route, expiration date and lot number, and each one is checked against the order.',
    source: 'The Joint Commission, National Patient Safety Goals, NPSG.01.01.01 (two patient identifiers); ISMP, List of Error-Prone Abbreviations, Symbols, and Dose Designations; Open RN, Nursing Pharmacology (2nd ed.).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Before giving a medication, which check meets the requirement to use two patient identifiers?',
        choices: [
          'Ask the patient to state their full name and date of birth, and match both to the wristband and the medication record',
          'Ask "Are you Mr. Lee?" and wait for a yes',
          'Confirm the room and bed number on the door',
          'Rely on recognizing the patient from yesterday\'s shift',
        ],
        answer: 0,
        hint: 'Good identifiers belong to the person, not the location, and the patient should say them rather than confirm them.',
        explanation: 'Name plus date of birth, stated by the patient and matched to the wristband and the medication administration record, satisfies NPSG.01.01.01. Confused or hard-of-hearing patients may answer yes to any name, and patients change rooms.',
      },
      {
        type: 'sort',
        prompt: 'Sort each near-miss by the medication right that was broken.',
        buckets: [
          { id: 'patient', label: 'Right patient' },
          { id: 'dose', label: 'Right dose' },
          { id: 'route', label: 'Right route' },
        ],
        items: [
          { id: 'room', text: 'Giving bed 2\'s medication after checking only the room number', bucket: 'patient' },
          { id: 'lee', text: 'Two patients named Lee; the dose goes to the wrong Mr. Lee', bucket: 'patient' },
          { id: 'zero', text: 'An order written "1.0 mg" is read as 10 mg', bucket: 'dose' },
          { id: 'tablets', text: 'Giving two 50 mg tablets when 50 mg was ordered', bucket: 'dose' },
          { id: 'oral', text: 'Injecting an oral liquid medicine into an IV line', bucket: 'route' },
          { id: 'im', text: 'Giving an intramuscular-only injection intravenously', bucket: 'route' },
        ],
        hint: 'Ask what went wrong: who received the drug, how much they received, or how it entered the body.',
        explanation: 'Room numbers and look-alike names cause wrong-patient errors. A trailing zero ("1.0") can be misread as ten times the dose, which is why ISMP says never to write one, and two tablets doubled the dose. Oral liquids in an IV line and IM-only drugs given IV are route errors.',
      },
      {
        type: 'diagram',
        prompt: 'Read this medication label. Label the generic drug name, the strength, the route, the expiration date and the lot number.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'rect', x: 40, y: 40, width: 280, height: 150, rx: 8, fill: '#f8fafc', stroke: BLUE, strokeWidth: 3 },
            { tag: 'rect', x: 40, y: 40, width: 280, height: 10, fill: BLUE },
            { tag: 'text', x: 56, y: 76, text: 'amoxicillin', fill: '#0b1829', fontSize: 20, fontWeight: 'bold' },
            { tag: 'text', x: 56, y: 94, text: 'for oral suspension, USP', fill: '#334155', fontSize: 11 },
            { tag: 'text', x: 56, y: 129, text: '250 mg per 5 mL', fill: '#0b1829', fontSize: 16, fontWeight: 'bold' },
            { tag: 'text', x: 56, y: 172, text: 'FOR ORAL USE ONLY', fill: '#b91c1c', fontSize: 11, fontWeight: 'bold' },
            { tag: 'text', x: 304, y: 76, text: 'Rx only', fill: '#334155', fontSize: 11, textAnchor: 'end' },
            { tag: 'text', x: 304, y: 129, text: 'EXP 06/2027', fill: '#0b1829', fontSize: 11, textAnchor: 'end' },
            { tag: 'text', x: 304, y: 172, text: 'LOT A1234B', fill: '#0b1829', fontSize: 11, textAnchor: 'end' },
          ],
        },
        hotspots: [
          { id: 'generic', label: 'Generic drug name', x: 30, y: 76 },
          { id: 'strength', label: 'Strength (concentration)', x: 30, y: 129 },
          { id: 'route', label: 'Route of administration', x: 30, y: 172 },
          { id: 'exp', label: 'Expiration date', x: 330, y: 129 },
          { id: 'lot', label: 'Lot number', x: 330, y: 172 },
        ],
        distractors: ['Brand (trade) name'],
        hint: 'The largest type is usually the drug\'s generic name. Strength is a dose per volume, and the route tells you how the drug may be given.',
        explanation: 'This label shows the generic name amoxicillin (no brand name appears), a strength of 250 mg per 5 mL (50 mg/mL), the oral route, an expiration date to check before use, and a lot number for tracing recalls.',
      },
    ],
  },
  {
    courseId: 'nursing-2',
    session: 4,
    title: 'SBAR Handoffs and Infusion Pump Checks',
    skill: 'Structure a clinical report with SBAR and verify an infusion pump\'s rate, time and total dose at handoff.',
    brief: 'Communication failures are among the most common root causes of serious adverse events, so teams use SBAR to structure urgent reports: Situation (what is happening now), Background (relevant history), Assessment (what you think the problem is) and Recommendation (what you need). At every handoff, nurses also trace each infusion from the bag to the patient and check that the pump\'s rate and time deliver exactly the ordered dose: total volume = rate (mL/hr) x hours, and total drug = volume x concentration.',
    source: 'AHRQ TeamSTEPPS, SBAR tool; Institute for Healthcare Improvement, SBAR Tool: Situation-Background-Assessment-Recommendation; FDA prescribing information for vancomycin injection (infusion rate).',
    steps: [
      {
        type: 'sim',
        prompt: 'Illustrative order: vancomycin 1,000 mg in 250 mL (4 mg/mL), infuse over 2 hours. At handoff you find the pump unprogrammed. Set the rate and time so the pump delivers the whole bag over 2 hours.',
        formula: 'dosage',
        params: { mode: 'infusion', stockConcMgPerMl: 4 },
        goalText: 'Program a rate of 120-130 mL/hr that delivers about 250 mL and 1,000 mg in total.',
        controls: [
          { id: 'rateMlHr', label: 'Pump rate (mL/hr)', min: 0, max: 300, step: 5, initial: 0 },
          { id: 'hours', label: 'Infusion time (hours)', min: 0.5, max: 4, step: 0.5, initial: 1 },
        ],
        check: { rateMlHr: { min: 120, max: 130 }, totalMl: { min: 245, max: 255 }, totalMg: { min: 980, max: 1020 } },
        solution: { rateMlHr: 125, hours: 2 },
        hint: 'Rate = volume / time = 250 mL / 2 hr. Then check: rate x hours should equal the bag volume, and volume x 4 mg/mL the ordered dose.',
        explanation: '125 mL/hr x 2 hr = 250 mL, and 250 mL x 4 mg/mL = 1,000 mg, or about 8.3 mg per minute, under the labeled maximum of 10 mg/min. A pump set to 250 mL/hr would run the dose in half the time.',
      },
      {
        type: 'quiz',
        prompt: 'During an SBAR call about a post-operative patient, which statement belongs in the A (Assessment) section?',
        choices: [
          '"I think he may be developing sepsis."',
          '"Mr. Ruiz in room 12 has a new fever of 38.9 degrees C."',
          '"He had bowel surgery two days ago and has diabetes."',
          '"Please come and evaluate him within 15 minutes."',
        ],
        answer: 0,
        hint: 'Assessment is the nurse\'s own clinical judgment about what the findings mean.',
        explanation: 'The sepsis concern is the nurse\'s assessment. The new fever is the Situation, the surgery and diabetes are Background, and the request to come within 15 minutes is the Recommendation. Stating an assessment helps the provider act faster.',
      },
      {
        type: 'diagram',
        prompt: 'These four sentences from one SBAR call are out of order. Label which SBAR part each sentence is.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            ...SBAR_ROWS.flatMap(([y, text, pinX]) => [
              { tag: 'rect', x: 45, y, width: 270, height: 28, rx: 5, fill: PANEL, stroke: BLUE, strokeWidth: 1.5 },
              { tag: 'text', x: pinX < 180 ? 76 : 60, y: y + 18, text, fill: INK, fontSize: 11 },
              { tag: 'circle', cx: pinX, cy: y + 14, r: 6, fill: PIN },
            ]),
          ],
        },
        hotspots: [
          { id: 'background', label: 'Background', x: 34, y: 70 },
          { id: 'recommendation', label: 'Recommendation', x: 34, y: 104 },
          { id: 'situation', label: 'Situation', x: 34, y: 146 },
          { id: 'assessment', label: 'Assessment', x: 34, y: 191 },
        ],
        hint: 'Situation is what is happening right now, Background is history, Assessment is your judgment, and Recommendation is the request.',
        explanation: 'The SpO2 drop is the Situation, the hip surgery and COPD are Background, "getting worse" is the nurse\'s Assessment, and the request to come within 15 minutes is the Recommendation. Spoken in S-B-A-R order, the call takes under a minute.',
      },
    ],
  },
]);
