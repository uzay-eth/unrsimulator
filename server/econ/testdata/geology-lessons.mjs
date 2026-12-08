// The deterministic geology-1 lessons of server/year/class-game.test.js (quiz, sort, then sim or diagram) and their
// answers, for tests that play a real class mini-game.
export const LESSONS = {
  'geology-1': [1, 2, 3, 4].map((session) => ({
    courseId: 'geology-1',
    session,
    title: `Mineral Lab Session ${session}`,
    skill: 'Identify rock families, Earth layers, and solution dilutions accurately.',
    brief: 'Earth materials are classified by how they form, and laboratory solutions follow conservation of moles.',
    source: 'USGS Mineral Resources Program & OpenGeology, An Introduction to Geology',
    steps: [
      {
        type: 'quiz',
        prompt: `Session ${session}: Which mineral sits at Mohs hardness 7?`,
        choices: ['Quartz', 'Calcite', 'Gypsum', 'Talc'],
        answer: 0,
        hint: 'Look above 5.5.',
        explanation: 'Quartz has Mohs hardness 7.',
      },
      {
        type: 'sort',
        prompt: 'Classify each sample into its rock family.',
        buckets: [{ id: 'ig', label: 'Igneous' }, { id: 'sed', label: 'Sedimentary' }],
        items: [
          { id: 'granite', text: 'Granite', bucket: 'ig' },
          { id: 'basalt', text: 'Basalt', bucket: 'ig' },
          { id: 'sandstone', text: 'Sandstone', bucket: 'sed' },
          { id: 'shale', text: 'Shale', bucket: 'sed' },
        ],
        hint: 'Magma cools into igneous rocks.',
        explanation: 'Granite and basalt are igneous; sandstone and shale are sedimentary.',
      },
      session % 2 === 1
        ? {
            type: 'sim',
            prompt: 'Prepare 500 mL of 0.20 M solution from 1.00 M stock.',
            formula: 'dilution',
            params: { cStock: 1.0, stockUnit: 'M', volUnit: 'mL', maxVol: 600 },
            controls: [
              { id: 'stock', label: 'Stock (1.0 M)', unit: 'mL', min: 0, max: 500, step: 25, initial: 250 },
              { id: 'water', label: 'Water', unit: 'mL', min: 0, max: 500, step: 25, initial: 250 },
            ],
            goalText: 'Total volume 500 mL and final concentration 0.20 M.',
            check: { totalVol: { min: 495, max: 505 }, concentration: { min: 0.19, max: 0.21 } },
            solution: { stock: 100, water: 400 },
            hint: 'C1V1 = C2V2.',
            explanation: '100 mL stock plus 400 mL water.',
          }
        : {
            type: 'diagram',
            prompt: 'Label the three main layers of Earth.',
            svg: {
              viewBox: '0 0 360 220',
              shapes: [
                { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' },
                { tag: 'circle', cx: 180, cy: 200, r: 160, fill: '#6b4c35' },
              ],
            },
            hotspots: [
              { id: 'crust_secret', x: 180, y: 55, label: 'Crust' },
              { id: 'mantle_secret', x: 180, y: 110, label: 'Mantle' },
              { id: 'core_secret', x: 180, y: 170, label: 'Core' },
            ],
            distractors: ['Atmosphere'],
            hint: 'Outside in.',
            explanation: 'Crust, mantle, core.',
          },
    ],
  })),
};

/** The three correct answers of a geology-1 challenge as the client sees it (opaque per-challenge ids). */
export function solutionOf(ch) {
  const [quiz, sort, last] = ch.lesson.steps;
  const ig = sort.buckets.find((b) => b.label === 'Igneous').id;
  const sed = sort.buckets.find((b) => b.label === 'Sedimentary').id;
  const sortAns = {};
  for (const it of sort.items) sortAns[it.id] = (it.text === 'Granite' || it.text === 'Basalt') ? ig : sed;
  let lastAns;
  if (last.type === 'sim') lastAns = { stock: 100, water: 400 };
  else {
    lastAns = {};
    for (const hs of last.hotspots) lastAns[hs.id] = hs.y === 55 ? 'Crust' : hs.y === 110 ? 'Mantle' : 'Core';
  }
  return [quiz.choices.indexOf('Quartz'), sortAns, lastAns];
}
