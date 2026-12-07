// Course journalism-3 "Documentary & Audio Studio" (Journalism, Reynolds School of Journalism).
// Four upper-division interactive lessons. Schema and safety rules: server/year/lessons/validate.js.
// Simulation numbers (mix levels, licensing budget) are illustrative teaching values, not real production data.

const BG = '#0b1829';
const PANEL = '#16324f';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

// Circle markers drawn at each hotspot location (the client draws its own numbered pin on top).
const marker = (x, y) => [
  { tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
];

export default Object.freeze([
  {
    courseId: 'journalism-3',
    session: 1,
    title: 'Audio Storytelling: Nat Sound, Ambience and Mic Choice',
    skill: 'Choose the right microphone polar pattern for a recording situation and judge signal-to-noise ratio when capturing natural sound.',
    brief: 'Documentary audio lives on natural sound: the room tone of a kitchen, wind in sagebrush, the hum of a casino floor. Those ambiences carry the listener into the scene, while the signal, usually a voice, must stay clear. Signal-to-noise ratio (SNR) is simply how much louder the signal is than the background noise at the microphone, and the single biggest lever on SNR is microphone choice: where the mic points and how narrow its pickup lobe is. The four standard polar patterns are omnidirectional, cardioid, shotgun and figure-eight, plus the lavalier, a tiny mic clipped to clothing.',
    source: 'Shure educational articles on microphone polar patterns (shure.com); NPR Training audio reporting and natural sound guides (training.npr.org); Transom.org audio technique guides.',
    steps: [
      {
        type: 'quiz',
        prompt: 'You are recording a quiet interview in a noisy dorm hallway. Which microphone choice gives the best signal-to-noise ratio for the voice?',
        choices: [
          'An omnidirectional mic, because it captures the whole room evenly',
          'A cardioid mic aimed at the speaker, because it favors the front and rejects much of the noise behind and beside it',
          'A shotgun mic, because its long tube makes voices physically louder',
          'A lavalier clipped to the speaker but facing away from their mouth',
        ],
        answer: 1,
        hint: 'You want the voice in front picked up strongly and the hallway noise behind and to the sides reduced. Look for the pattern shaped like a heart.',
        explanation: 'A cardioid pattern has maximum sensitivity straight ahead and a null at the rear, so aiming it at the speaker lifts the voice relative to room noise. An omnidirectional mic hears the hallway as loudly as the voice; a shotgun is even narrower but is normally used on a boom; a lavalier must face the mouth to work.',
      },
      {
        type: 'sort',
        prompt: 'Sort each microphone by the job it is best suited for in documentary production.',
        buckets: [
          { id: 'voice', label: 'Held or aimed at one voice' },
          { id: 'amb', label: 'Ambience and environment' },
          { id: 'hidden', label: 'Worn hidden on the subject' },
        ],
        items: [
          { id: 'handheld', text: 'Cardioid dynamic handheld passed in interviews', bucket: 'voice' },
          { id: 'boom', text: 'Shotgun on a boom pole for film dialogue', bucket: 'voice' },
          { id: 'omni', text: 'Omnidirectional condenser recording room tone', bucket: 'amb' },
          { id: 'stereo', text: 'Stereo pair of small omnis capturing a crowd scene', bucket: 'amb' },
          { id: 'lav', text: 'Lavalier clipped under a shirt for a sit-down interview', bucket: 'hidden' },
        ],
        hint: 'Ask where the mic sits: held or pointed at one mouth, out in the environment, or worn hidden on the subject.',
        explanation: 'Cardioid handhelds and boom-mounted shotguns are held or aimed at a single voice. Omnidirectional mics, alone or in pairs, capture the sound of a whole space for ambience. A lavalier is worn, often concealed, on the subject and is a standard choice for on-camera interviews.',
      },
      {
        type: 'diagram',
        prompt: 'Four microphones (A to D) are each drawn with a top-view sketch of its polar pattern, front pointing up, with a pin below each sketch. Label each pattern.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 24, text: 'Polar patterns, seen from above', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // A: omnidirectional - even circle
            { tag: 'circle', cx: 70, cy: 115, r: 30, fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 70, cy: 115, r: 4, fill: INK },
            { tag: 'text', x: 70, y: 60, text: 'A', fill: AMBER, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            // B: cardioid - round lobe to the front (up), single null (cusp) at the rear where the mic sits
            { tag: 'polygon', points: '145,96 156,98 166,104 172,113 174,124 172,133 167,140 161,144 155,146 150,145 146,143 145,141 145,140 145,141 144,143 140,145 135,146 129,144 123,140 118,133 116,124 118,113 124,104 134,98', fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 145, cy: 140, r: 4, fill: INK },
            { tag: 'text', x: 145, y: 60, text: 'B', fill: AMBER, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            // C: shotgun - narrow front lobe with small rear lobe
            { tag: 'ellipse', cx: 220, cy: 100, rx: 10, ry: 26, fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 220, cy: 138, r: 6, fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 220, cy: 115, r: 4, fill: INK },
            { tag: 'text', x: 220, y: 60, text: 'C', fill: AMBER, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            // D: figure-eight - front and rear lobes
            { tag: 'circle', cx: 295, cy: 96, r: 15, fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 295, cy: 134, r: 15, fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 295, cy: 115, r: 4, fill: INK },
            { tag: 'text', x: 295, y: 60, text: 'D', fill: AMBER, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            // Pins sit below each sketch so the pattern outlines stay visible
            { tag: 'line', x1: 70, y1: 145, x2: 70, y2: 166, stroke: MUTED, strokeWidth: 1, strokeDasharray: '2,3' },
            { tag: 'line', x1: 145, y1: 145, x2: 145, y2: 166, stroke: MUTED, strokeWidth: 1, strokeDasharray: '2,3' },
            { tag: 'line', x1: 220, y1: 144, x2: 220, y2: 166, stroke: MUTED, strokeWidth: 1, strokeDasharray: '2,3' },
            { tag: 'line', x1: 295, y1: 149, x2: 295, y2: 166, stroke: MUTED, strokeWidth: 1, strokeDasharray: '2,3' },
            ...marker(70, 178),
            ...marker(145, 178),
            ...marker(220, 178),
            ...marker(295, 178),
          ],
        },
        hotspots: [
          { id: 'omni', x: 70, y: 178, label: 'Omnidirectional (all directions equal)' },
          { id: 'cardioid', x: 145, y: 178, label: 'Cardioid (front heart-shaped lobe)' },
          { id: 'shotgun', x: 220, y: 178, label: 'Shotgun (narrow front lobe)' },
          { id: 'fig8', x: 295, y: 178, label: 'Figure-eight (front and rear lobes)' },
        ],
        distractors: ['Hemispherical pattern', 'Toroidal pattern'],
        hint: 'An omni hears a full circle. A cardioid is a round lobe loudest straight ahead, pinching to a null directly behind. A shotgun is a much narrower version of that. A figure-eight has two opposite lobes and hears nothing from the sides.',
        explanation: 'A is omnidirectional, equal in every direction, best for ambience. B is cardioid, strongest to the front, the workhorse for voice. C is the shotgun, a very narrow front lobe for isolating one source at a distance. D is figure-eight, sensitive front and rear and deaf to the sides.',
      },
    ],
  },
  {
    courseId: 'journalism-3',
    session: 2,
    title: 'Documentary Structure: Act Arc, B-Roll and Continuity',
    skill: 'Order a documentary into an act arc, and apply the 180-degree rule and rule of thirds to keep scenes visually continuous across cuts.',
    brief: 'A short documentary is built like a story: an opening that establishes character and stakes, a middle where complications mount, and a close that resolves them. B-roll, cutaway footage of hands, machines and places, carries narration over the interview; lower thirds identify speakers the first time they appear. Two visual rules keep the edit coherent. The rule of thirds places the subject along a third-line intersection, usually with the eyes on the upper line and space in front of the gaze. The 180-degree rule keeps every camera on one side of the imaginary line between two subjects, so screen direction never flips across a cut.',
    source: 'Thompson & Bowen, "Grammar of the Edit" (film/TV continuity and the 180-degree rule); standard documentary structure texts such as Rabiger, "Directing the Documentary"; Poynter and NPR Training editing guidance.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each documentary beat into the part of the act arc it belongs to.',
        buckets: [
          { id: 'open', label: 'Opening (setup)' },
          { id: 'mid', label: 'Middle (development)' },
          { id: 'close', label: 'Close (resolution)' },
        ],
        items: [
          { id: 'establish', text: 'Establishing shots of the subject\'s daily routine', bucket: 'open' },
          { id: 'hook', text: 'A cold-open hook that poses the central question', bucket: 'open' },
          { id: 'turn', text: 'A turning-point interview confession', bucket: 'mid' },
          { id: 'montage', text: 'A montage of the work process over music', bucket: 'mid' },
          { id: 'land', text: 'Closing narration stating what has changed for the subject', bucket: 'close' },
          { id: 'return', text: 'Final shot back at the opening location, now changed', bucket: 'close' },
        ],
        hint: 'Ask what the beat does for the audience: introduce and set stakes, raise complications, or resolve and land the meaning.',
        explanation: 'Openings establish character, place and stakes and pose the question the film will answer. The middle develops conflict and process, often carried by montage and B-roll under narration. The close resolves, stating or showing what changed, frequently by returning to the opening image.',
      },
      {
        type: 'diagram',
        prompt: 'This overhead sketch shows a two-person interview setup. Label the marked parts of the scene.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 24, text: 'Overhead view, interview setup', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // The axis of action between the two subjects
            { tag: 'line', x1: 88, y1: 110, x2: 272, y2: 110, stroke: AMBER, strokeWidth: 2.5, strokeDasharray: '8,5' },
            // Subject 1 (left) and subject 2 (right), facing each other
            { tag: 'circle', cx: 70, cy: 110, r: 13, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '83,104 96,110 83,116', fill: MINT },
            { tag: 'circle', cx: 290, cy: 110, r: 13, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '277,104 264,110 277,116', fill: MINT },
            // Empty half of the set above the line (no cameras here)
            { tag: 'rect', x: 120, y: 40, width: 120, height: 42, rx: 6, fill: 'none', stroke: ROSE, strokeWidth: 1.5, strokeDasharray: '4,4' },
            // Camera positions, all on one side of the axis (below the line), lenses pointing up at the subjects
            { tag: 'rect', x: 97, y: 164, width: 26, height: 16, rx: 3, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '103,164 110,153 117,164', fill: CYAN },
            { tag: 'rect', x: 167, y: 164, width: 26, height: 16, rx: 3, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '173,164 180,153 187,164', fill: CYAN },
            { tag: 'rect', x: 237, y: 164, width: 26, height: 16, rx: 3, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '243,164 250,153 257,164', fill: CYAN },
            ...marker(180, 110),
            ...marker(180, 172),
            ...marker(70, 110),
            ...marker(180, 61),
          ],
        },
        hotspots: [
          { id: 'axis', x: 180, y: 110, label: 'The axis of action (the 180-degree line)' },
          { id: 'cams', x: 180, y: 172, label: 'Cameras kept on one side of the axis' },
          { id: 'p1', x: 70, y: 110, label: 'A subject at one end of the axis' },
          { id: 'cross', x: 180, y: 61, label: 'Side a camera must not cross into' },
        ],
        distractors: ['Key light position', 'Boom microphone arc'],
        hint: 'The dashed line connects the two subjects. Cameras that cross it make the subjects appear to swap sides of the screen between cuts.',
        explanation: 'The dashed amber line between the two subjects is the axis of action. Every camera sits on one side of it; the empty half above the line is off-limits, because cutting to a camera over there makes left and right flip, which disorients the viewer.',
      },
      {
        type: 'quiz',
        prompt: 'In a framed interview shot, where does the rule of thirds say the subject\'s eyes should sit, and why?',
        choices: [
          'Dead center, so the face is balanced on both sides',
          'On the upper horizontal third line, with open space in the direction the subject is looking',
          'At the bottom of the frame, to leave room for lower thirds',
          'Wherever the autofocus locks, since composition is automatic',
        ],
        answer: 1,
        hint: 'Divide the frame into a 3x3 grid. Composition guidance puts key elements on the intersections, not the middle, and leaves the gaze room to travel.',
        explanation: 'Placing the eyes near the upper third intersection, with nose room in front of the gaze, produces a natural, cinematic frame. Dead-center framing looks static, and the lower third sits in the bottom band, not where the eyes go.',
      },
    ],
  },
  {
    courseId: 'journalism-3',
    session: 3,
    title: 'Audio Mixing, Loudness Standards and Avoiding Clipping',
    skill: 'Bring a finished mix to a loudness target (LUFS) with a clean gain change while using a limiter to keep true peaks at or below -1 dBTP.',
    brief: 'Delivery platforms judge loudness, not raw peak: podcasting commonly targets about -16 LUFS integrated for stereo, measured with the ITU-R BS.1770 K-weighted algorithm, while peaks must stay below 0 dBFS, normally under -1 dBTP true peak, or the waveform clips and distorts. dBFS is a digital level relative to full scale; LUFS is a perceptual loudness unit. In the mix, dialogue leads, music sits under it, and ambience fills the space. Raising master gain raises loudness and peaks together, so a limiter shaves the peaks. The lab uses a simplified, illustrative gain model.',
    source: 'ITU-R BS.1770 (loudness and true-peak measurement); EBU R 128 and Tech 3341 (-23 LUFS broadcast target, meter windows); Apple Podcasts audio requirements (about -16 LUFS, true peak at or below -1 dB).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A podcast platform asks for episodes near -16 LUFS integrated. Your mix measures -24 LUFS. What is the right move?',
        choices: [
          'Raise the overall output level by about 8 dB so the integrated loudness lands near -16 LUFS',
          'Push the master fader until peaks touch 0 dBFS',
          'Lower the level further to -32 LUFS to be safe',
          'Add heavy compression and change nothing else',
        ],
        answer: 0,
        hint: 'LUFS is a loudness measure: moving the master gain up or down shifts integrated loudness by roughly the same number of dB.',
        explanation: '-24 LUFS to -16 LUFS is an 8 dB loudness increase, normally done with a clean gain change while watching true peak so it stays below -1 dBTP. Slamming peaks to 0 dBFS causes clipping, and going quieter moves away from the target.',
      },
      {
        type: 'sort',
        prompt: 'Sort each meter or specification by whether it describes loudness (perceptual) or peak level (technical maximum).',
        buckets: [
          { id: 'loud', label: 'Loudness (LUFS, perceptual)' },
          { id: 'peak', label: 'Peak (dBFS / dBTP, technical)' },
        ],
        items: [
          { id: 'lufsi', text: 'Integrated loudness of the whole episode, -16 LUFS target', bucket: 'loud' },
          { id: 'mom', text: 'Momentary loudness over a 400 ms window', bucket: 'loud' },
          { id: 'short', text: 'Short-term loudness over a 3 s window', bucket: 'loud' },
          { id: 'samplepeak', text: 'Sample peak meter, must stay below 0 dBFS', bucket: 'peak' },
          { id: 'truepeak', text: 'True peak including inter-sample peaks, -1 dBTP ceiling', bucket: 'peak' },
          { id: 'clip', text: 'Clipping indicator when any sample reaches 0 dBFS', bucket: 'peak' },
        ],
        hint: 'LUFS readings answer "how loud does this sound over time", often in windows; dBFS/dBTP readings answer "how close is the waveform to the digital ceiling right now".',
        explanation: 'Integrated, momentary and short-term LUFS are K-weighted loudness measures over time. Sample peak, true peak and clipping are instantaneous digital-level measures against 0 dBFS, the absolute ceiling where clipping distortion begins.',
      },
      {
        type: 'sim',
        prompt: 'Your finished mix measures -24 LUFS integrated with true peaks at -6 dBTP (illustrative). Set master gain and limiter so it lands near -16 LUFS without true peaks going above -1 dBTP or over-limiting.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'loudness', label: 'Integrated loudness (simplified)', bias: -24, weights: { gain: 1 }, unit: 'LUFS', decimals: 1 },
            { id: 'truePeak', label: 'True peak', bias: -6, weights: { gain: 1, limiter: -1 }, unit: 'dBTP', decimals: 1 },
            { id: 'reduction', label: 'Limiter peak reduction', bias: 0, weights: { limiter: 1 }, unit: 'dB', decimals: 1, gaugeMax: 10 },
          ],
        },
        goalText: 'Loudness between -16.5 and -15.5 LUFS, true peak at or below -1 dBTP, and no more than 6 dB of limiting.',
        controls: [
          { id: 'gain', label: 'Master gain', min: -6, max: 14, step: 0.5, initial: 0, unit: 'dB' },
          { id: 'limiter', label: 'Limiter peak reduction', min: 0, max: 10, step: 0.5, initial: 0, unit: 'dB' },
        ],
        check: {
          loudness: { min: -16.5, max: -15.5 },
          truePeak: { max: -1 },
          reduction: { max: 6 },
        },
        solution: { gain: 8, limiter: 3 },
        hint: 'Gain moves loudness and peaks up by the same amount. +8 dB reaches -16 LUFS but pushes peaks from -6 to +2 dBTP, so the limiter must take off at least 3 dB.',
        explanation: '+8 dB of gain lifts -24 LUFS to -16 LUFS; peaks would reach +2 dBTP and clip, so 3 dB of limiting holds them at -1 dBTP. In this simplified model limiting does not change loudness; a real limiter nudges it slightly, so you re-check on a BS.1770 meter.',
      },
    ],
  },
  {
    courseId: 'journalism-3',
    session: 4,
    title: 'Documentary Ethics: Consent, Editing Integrity and Licensing',
    skill: 'Apply informed consent, editing integrity and archival licensing rules when producing a documentary, and budget licensing costs responsibly.',
    brief: 'Ethics in documentary work starts before the camera rolls: informed consent means subjects understand how they will be recorded and used, in writing where possible, and can withdraw within agreed limits. Editing integrity means cuts may trim time but must not fabricate meaning: no reordering quotes to change what someone said, no staging reaction shots, disclosures when material is recreated. Archival material, music and still photos are licensed property: each clip needs rights clearance, and public-domain or Creative Commons sources can cut costs. The budget lab below uses illustrative dollar figures.',
    source: 'BBC Editorial Guidelines (bbc.co.uk/editorialguidelines); RTDNA Code of Ethics (rtdna.org); Creative Commons licenses (creativecommons.org).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A documentary subject signs a release, then asks to approve the final cut before it is published. What is the ethically standard response?',
        choices: [
          'Let the subject approve every edit, since they consented',
          'Honor the agreed consent terms, such as withdrawal before release, but keep editorial control with the journalists; document the consent',
          'Refuse all consent forms from now on to avoid this problem',
          'Publish anyway; a signed release overrides any request',
        ],
        answer: 1,
        hint: 'Consent governs how people are treated and what they agreed to, not who controls the journalism. Editorial independence is a core professional norm.',
        explanation: 'Informed consent should be documented and its terms honored, including any agreed withdrawal window. Granting the subject approval over the final cut hands over editorial control and is not standard practice; journalists remain responsible for accuracy and fairness.',
      },
      {
        type: 'sort',
        prompt: 'Sort each editing decision by whether it preserves editing integrity or crosses into deception.',
        buckets: [
          { id: 'ok', label: 'Integrity-preserving' },
          { id: 'bad', label: 'Deceptive or integrity-violating' },
        ],
        items: [
          { id: 'trim', text: 'Cutting dead air between answers to tighten the piece', bucket: 'ok' },
          { id: 'blur', text: 'Blurring a bystander\'s face to protect their identity', bucket: 'ok' },
          { id: 'color', text: 'Color-matching shots from different cameras for consistency', bucket: 'ok' },
          { id: 'reorder', text: 'Reordering two answers so the point sounds stronger, undisclosed', bucket: 'bad' },
          { id: 'staged', text: 'Cutting in a reaction from another moment so a subject seems to agree with a claim', bucket: 'bad' },
          { id: 'sfx', text: 'Adding a door-slam sound, presented as real, that never happened', bucket: 'bad' },
        ],
        hint: 'Time compression and protection of bystanders are standard. Changing what happened, what was said, or staging reactions is not.',
        explanation: 'Trimming pauses, protecting identities and matching color are routine craft. Reordering quotes to alter meaning, staging reactions, or inventing sound misrepresent reality and violate codes like the RTDNA ethics code and BBC editorial guidelines.',
      },
      {
        type: 'sim',
        prompt: 'Licensing budget for a short documentary (illustrative $500). You must license archival footage and music, clear still photos, and pay for legal review, while spending the full $500.',
        formula: 'budget',
        params: {
          totalBudget: 500,
          unit: '$',
          categories: [
            { id: 'footage', label: 'Archival footage' },
            { id: 'music', label: 'Music license' },
            { id: 'photos', label: 'Still photos' },
            { id: 'legal', label: 'Legal review' },
          ],
        },
        goalText: 'Remaining Balance of exactly $0, footage at least 40% of the budget, and legal review at least 10%.',
        controls: [
          { id: 'footage', label: 'Archival footage', min: 0, max: 400, step: 25, initial: 100, unit: '$' },
          { id: 'music', label: 'Music license', min: 0, max: 300, step: 25, initial: 50, unit: '$' },
          { id: 'photos', label: 'Still photos', min: 0, max: 200, step: 25, initial: 0, unit: '$' },
          { id: 'legal', label: 'Legal review', min: 0, max: 200, step: 25, initial: 0, unit: '$' },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_footage: { min: 40 },
          pct_legal: { min: 10 },
        },
        solution: { footage: 250, music: 100, photos: 50, legal: 100 },
        hint: 'You start at $150 spent, so $350 must be allocated. Footage needs at least $200 and legal at least $50 for the percentage checks to pass.',
        explanation: '$250 footage, $100 music, $50 photos and $100 legal totals exactly $500: footage is 50% and legal is 20% of the budget. Real productions clear every archival clip and music cue in writing before release, which is why legal review is never the line item you cut to zero.',
      },
    ],
  },
]);
