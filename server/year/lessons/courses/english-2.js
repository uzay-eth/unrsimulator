// Course pack: english-2 Literary Analysis Seminar (English, College of Liberal Arts).
// Four Reno-day sessions, three interactive mini-game steps each; all four game types appear across the course.
// Builds on english-1 (rhetorical situation, Toulmin theses, body paragraphs, MLA citation) without repeating it.
// Quoted lines are from public-domain works; other example sentences were written for this course.

const BG = { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' };
const PANEL = '#16324f';
const PURPLE = '#b388ff';
const AMBER = '#ffd166';
const CYAN = '#3fa7ff';
const INK = '#e2e8f0';
const MUTED = '#8fb3d9';
const PIN = '#ff9f6b';

export default Object.freeze([
  {
    courseId: 'english-2',
    session: 1,
    title: 'Figurative Language: Metaphor, Simile and Personification',
    skill: 'Tell metaphor, simile and personification apart, and name the tenor, vehicle and ground of a metaphor.',
    brief: 'Figurative language says one thing in terms of another. A simile makes the comparison openly with like or as; a metaphor states that one thing is another; personification gives human traits to something non-human. The critic I. A. Richards named the parts of a metaphor: the tenor is the real subject, the vehicle is the image it is compared to, and the ground is the shared quality that makes the comparison work. Naming the ground is where analysis begins.',
    source: 'M. H. Abrams & G. G. Harpham, A Glossary of Literary Terms, 11th ed. (2015), "Figurative Language"; I. A. Richards, The Philosophy of Rhetoric (1936), Lecture V.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which sentence contains a metaphor?',
        choices: [
          'Her voice is like honey.',
          'The classroom was a zoo.',
          'The wind whispered through the trees.',
          'Buzz went the bee.',
        ],
        answer: 1,
        hint: 'A metaphor says something IS something else, without using like or as.',
        explanation: '"The classroom was a zoo" says the room is a zoo, so it is a metaphor. The honey line uses like (a simile), the whispering wind is personification, and "buzz" imitates a sound (onomatopoeia).',
      },
      {
        type: 'sort',
        prompt: 'Sort each line by the figure of speech it mainly uses.',
        buckets: [
          { id: 'simile', label: 'Simile' },
          { id: 'metaphor', label: 'Metaphor' },
          { id: 'person', label: 'Personification' },
        ],
        items: [
          { id: 'rose', text: '"O my Luve\'s like a red, red rose" (Burns)', bucket: 'simile' },
          { id: 'cloud', text: '"I wandered lonely as a cloud" (Wordsworth)', bucket: 'simile' },
          { id: 'stage', text: '"All the world\'s a stage" (Shakespeare)', bucket: 'metaphor' },
          { id: 'hope', text: '"Hope is the thing with feathers" (Dickinson)', bucket: 'metaphor' },
          { id: 'death', text: '"Because I could not stop for Death, / He kindly stopped for me" (Dickinson)', bucket: 'person' },
          { id: 'wind', text: '"The wind stood up and gave a shout" (James Stephens)', bucket: 'person' },
        ],
        hint: 'Look for like or as first (simile). Then ask whether the line equates two things (metaphor) or makes a non-human thing act like a person (personification).',
        explanation: 'Burns and Wordsworth compare openly with like and as. Shakespeare and Dickinson equate the world with a stage and hope with a bird. Death kindly stopping a carriage, and the wind standing up to shout, give human actions to non-human things.',
      },
      {
        type: 'diagram',
        prompt: 'Romeo says, "Juliet is the sun." Label the three parts of this metaphor shown in the diagram.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'text', x: 180, y: 30, text: '"It is the east, and Juliet is the sun."', fill: INK, fontSize: 12, textAnchor: 'middle' },
            { tag: 'circle', cx: 125, cy: 120, r: 62, fill: 'rgba(63,167,255,0.18)', stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 235, cy: 120, r: 62, fill: 'rgba(255,209,102,0.18)', stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 100, y: 125, text: 'Juliet', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 260, y: 125, text: 'the sun', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 112, text: 'radiant', fill: MUTED, fontSize: 9, textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 124, text: 'warming', fill: MUTED, fontSize: 9, textAnchor: 'middle' },
            { tag: 'text', x: 180, y: 136, text: 'life-giving', fill: MUTED, fontSize: 9, textAnchor: 'middle' },
            { tag: 'circle', cx: 100, cy: 150, r: 5, fill: PIN },
            { tag: 'circle', cx: 260, cy: 150, r: 5, fill: PIN },
            { tag: 'circle', cx: 180, cy: 155, r: 5, fill: PIN },
          ],
        },
        hotspots: [
          { id: 'tenor', label: 'Tenor (the real subject)', x: 100, y: 150 },
          { id: 'vehicle', label: 'Vehicle (the image)', x: 260, y: 150 },
          { id: 'ground', label: 'Ground (the shared qualities)', x: 180, y: 155 },
        ],
        distractors: ['Simile marker (like or as)'],
        hint: 'Romeo is really talking about Juliet; the sun is the picture he borrows; the overlap is what the two have in common.',
        explanation: 'Juliet is the tenor and the sun is the vehicle. The ground is the overlap: she is radiant, warming and the center of his world. Analysis asks why Shakespeare picked this vehicle, for example to show that Romeo sees her as the source of all light.',
      },
    ],
  },
  {
    courseId: 'english-2',
    session: 2,
    title: 'Meter and Plot Structure',
    skill: 'Scan lines for iambic, trochaic, anapestic and dactylic meter, and map a story onto Freytag\'s pyramid.',
    brief: 'Meter is the pattern of stressed and unstressed syllables in a line of verse, counted in feet. An iamb is da-DUM, a trochee DUM-da, an anapest da-da-DUM and a dactyl DUM-da-da; the number of feet per line gives names like tetrameter (4) and pentameter (5). Narrative has structure too: in 1863 Gustav Freytag described a five-part dramatic arc of exposition, rising action, climax, falling action and denouement (resolution).',
    source: 'Poetry Foundation, Glossary of Poetic Terms ("Iamb", "Meter", "Iambic pentameter"); Gustav Freytag, Die Technik des Dramas (1863); Purdue OWL, literary terms.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which line is written in iambic pentameter (five da-DUM feet)?',
        choices: [
          '"Shall I compare thee to a summer\'s day?"',
          '"Once upon a midnight dreary, while I pondered, weak and weary"',
          '"\'Twas the night before Christmas, when all through the house"',
          '"This is the forest primeval. The murmuring pines and the hemlocks"',
        ],
        answer: 0,
        hint: 'Tap out the stresses and count syllables. Iambic pentameter has ten syllables, with stress on every second one.',
        explanation: 'Shakespeare\'s Sonnet 18 scans shall-I | com-PARE | thee-TO | a-SUM | mer\'s-DAY, five iambs. Poe\'s "The Raven" is trochaic (DUM-da), the Christmas poem is anapestic (da-da-DUM), and Longfellow\'s "Evangeline" is dactylic hexameter (DUM-da-da).',
      },
      {
        type: 'sim',
        prompt: 'Build one line of iambic pentameter from metrical feet. Each iamb adds 2 syllables and 1 stress; each anapest adds 3 syllables and 1 stress.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'syllables', label: 'Syllables in the line', bias: 0, weights: { iambs: 2, anapests: 3 }, decimals: 0, gaugeMax: 18 },
            { id: 'stresses', label: 'Stressed syllables (beats)', bias: 0, weights: { iambs: 1, anapests: 1 }, decimals: 0, gaugeMax: 8 },
          ],
        },
        goalText: 'Make a line with exactly 10 syllables and 5 beats, the shape of iambic pentameter.',
        controls: [
          { id: 'iambs', label: 'Iambs (da-DUM)', min: 0, max: 6, step: 1, initial: 0 },
          { id: 'anapests', label: 'Anapests (da-da-DUM)', min: 0, max: 4, step: 1, initial: 0 },
        ],
        check: { syllables: { min: 10, max: 10 }, stresses: { min: 5, max: 5 } },
        solution: { iambs: 5, anapests: 0 },
        hint: 'Pentameter means 5 feet, so 5 beats. Which foot gives exactly 2 syllables per beat?',
        explanation: 'Five iambs give 10 syllables and 5 beats: da-DUM x 5. Swapping in an anapest adds an extra unstressed syllable (11 syllables), a variation poets use for speed. Opening a line with a trochee keeps it at 10 syllables.',
      },
      {
        type: 'diagram',
        prompt: 'This line traces the tension in a five-act play over time. Label the five parts of Freytag\'s pyramid.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'text', x: 180, y: 25, text: 'Freytag\'s pyramid', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 40, y1: 200, x2: 320, y2: 200, stroke: '#3a5a80', strokeWidth: 1.5 },
            { tag: 'text', x: 320, y: 214, text: 'time', fill: MUTED, fontSize: 10, textAnchor: 'end' },
            { tag: 'polyline', points: '40,180 100,180 180,50 260,180 320,180', fill: 'none', stroke: PURPLE, strokeWidth: 3 },
            { tag: 'circle', cx: 70, cy: 180, r: 5, fill: PIN },
            { tag: 'circle', cx: 140, cy: 115, r: 5, fill: PIN },
            { tag: 'circle', cx: 180, cy: 50, r: 5, fill: PIN },
            { tag: 'circle', cx: 220, cy: 115, r: 5, fill: PIN },
            { tag: 'circle', cx: 290, cy: 180, r: 5, fill: PIN },
          ],
        },
        hotspots: [
          { id: 'expo', label: 'Exposition', x: 70, y: 180 },
          { id: 'rise', label: 'Rising action', x: 140, y: 115 },
          { id: 'climax', label: 'Climax', x: 180, y: 50 },
          { id: 'fall', label: 'Falling action', x: 220, y: 115 },
          { id: 'denou', label: 'Denouement (resolution)', x: 290, y: 180 },
        ],
        distractors: ['Flashback'],
        hint: 'The flat start sets the scene, conflict climbs to the turning point at the peak, consequences unwind, and the flat end settles things.',
        explanation: 'Exposition introduces characters and setting; rising action builds the conflict; the climax is the turning point; falling action follows its consequences; the denouement resolves them. Freytag built the model from five-act tragedies, and many novels and films bend it.',
      },
    ],
  },
  {
    courseId: 'english-2',
    session: 3,
    title: 'Point of View, Focalization and Unreliable Narrators',
    skill: 'Identify a story\'s narrative point of view, separate who narrates from who perceives, and recognize an unreliable narrator.',
    brief: 'Point of view is the position from which a story is told. A first-person narrator says I; a third-person limited narrator follows one character\'s thoughts; a third-person omniscient narrator can enter any mind and know things no character knows. The theorist Gerard Genette separated who speaks (the narrator) from who sees (the focalizer). Wayne Booth called a narrator unreliable when the text invites readers to doubt the narrator\'s account.',
    source: 'Wayne C. Booth, The Rhetoric of Fiction (1961); Gerard Genette, Narrative Discourse (1972; trans. 1980), ch. 4 "Mood"; Abrams & Harpham, A Glossary of Literary Terms, "Point of View".',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each opening line by its narrative point of view.',
        buckets: [
          { id: 'first', label: 'First person' },
          { id: 'limited', label: 'Third-person limited' },
          { id: 'omni', label: 'Third-person omniscient' },
        ],
        items: [
          { id: 'ishmael', text: '"Call me Ishmael." (Melville, Moby-Dick)', bucket: 'first' },
          { id: 'sister', text: 'I never told my sister what I saw by the river that night.', bucket: 'first' },
          { id: 'mara', text: 'Mara watched the door. Was he coming back? She could not tell.', bucket: 'limited' },
          { id: 'tom', text: 'Tom felt his face burn; he had no idea why the teacher was smiling.', bucket: 'limited' },
          { id: 'letter', text: 'She wondered if he had seen the letter; across the room, he had already decided to burn it.', bucket: 'omni' },
          { id: 'century', text: 'The villagers cheered the new dam, not knowing their grandchildren would curse it.', bucket: 'omni' },
        ],
        hint: 'Look for I first. Then ask how many minds the narrator enters, and whether the narrator knows things no character could know.',
        explanation: 'Ishmael and the sister story use I. Mara and Tom are third person but locked inside one character\'s perceptions. The letter line enters two minds, and the dam line reveals the future: both signal an omniscient narrator.',
      },
      {
        type: 'quiz',
        prompt: 'Poe\'s "The Tell-Tale Heart" opens: "TRUE!--nervous--very, very dreadfully nervous I had been and am; but why will you say that I am mad?" The narrator then insists his calm, careful murder proves his sanity. What makes him an unreliable narrator?',
        choices: [
          'His frantic claims of sanity clash with the obsessive behavior he describes, so readers doubt his account',
          'He tells the story in the first person',
          'He describes events in the order they happened',
          'He speaks directly to a listener',
        ],
        answer: 0,
        hint: 'First person alone does not make a narrator unreliable. Look for a gap between what he says and what the story shows.',
        explanation: 'Booth\'s unreliable narrator is one whose account the text undercuts. Poe\'s speaker protests his sanity while describing obsession with an old man\'s eye and a heartbeat no one else hears, so readers read against him. Many first-person narrators, like Ishmael, are reliable.',
      },
      {
        type: 'quiz',
        prompt: 'An adult narrator looks back: "I was nine, and the grown-ups\' whispers sounded like a game. Only the red light of the ambulance told me something was wrong." In Genette\'s terms, who is the focalizer of this scene?',
        choices: [
          'The nine-year-old child, whose perceptions filter the scene',
          'The adult narrator, whose present-day thoughts filter the scene',
          'An omniscient narrator outside the story',
          'The grown-ups who are whispering',
        ],
        answer: 0,
        hint: 'Genette asks two questions: who speaks (narrates) and who sees (perceives). Whose understanding shapes "sounded like a game"?',
        explanation: 'The adult narrator speaks, but the scene is seen through the child: the whispers sound like a game, and only the ambulance light signals danger. That gap between a knowing narrator and a naive focalizer creates the passage\'s dramatic irony.',
      },
    ],
  },
  {
    courseId: 'english-2',
    session: 4,
    title: 'Close Reading: Imagery, Syntax, Tone and Theme',
    skill: 'Identify sensory imagery, explain how sentence structure creates effect, and phrase a theme as a claim rather than a topic.',
    brief: 'Close reading moves from small details to big meaning. Imagery is language that appeals to the senses: sight, sound, smell, touch and taste. Syntax, the length and order of sentences, controls pace and emphasis. Tone is the author\'s attitude, built from word choice and imagery. A theme is not a one-word topic like "love" but a complete statement about life that the text supports, such as "pride blinds people to their own faults."',
    source: 'Abrams & Harpham, A Glossary of Literary Terms, 11th ed., "Imagery", "Style" and "Theme"; Purdue OWL, "Close Reading a Text and Avoiding Pitfalls".',
    steps: [
      {
        type: 'diagram',
        prompt: 'Each line of this short passage appeals to a different sense. Label the kind of imagery each marked line uses.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'rect', x: 40, y: 38, width: 284, height: 160, rx: 6, fill: PANEL, stroke: '#3a5a80', strokeWidth: 1.5 },
            { tag: 'circle', cx: 56, cy: 63, r: 6, fill: PIN },
            { tag: 'text', x: 70, y: 67, text: 'The kitchen glowed amber in the dusk;', fill: INK, fontSize: 12 },
            { tag: 'text', x: 70, y: 107, text: 'a kettle shrieked on the stove;', fill: INK, fontSize: 12 },
            { tag: 'circle', cx: 308, cy: 103, r: 6, fill: PIN },
            { tag: 'circle', cx: 56, cy: 143, r: 6, fill: PIN },
            { tag: 'text', x: 70, y: 147, text: 'cinnamon hung thick in the air,', fill: INK, fontSize: 12 },
            { tag: 'text', x: 70, y: 187, text: 'and the tiles bit cold at her feet.', fill: INK, fontSize: 12 },
            { tag: 'circle', cx: 308, cy: 183, r: 6, fill: PIN },
          ],
        },
        hotspots: [
          { id: 'visual', label: 'Visual imagery (sight)', x: 56, y: 63 },
          { id: 'auditory', label: 'Auditory imagery (sound)', x: 308, y: 103 },
          { id: 'olfactory', label: 'Olfactory imagery (smell)', x: 56, y: 143 },
          { id: 'tactile', label: 'Tactile imagery (touch)', x: 308, y: 183 },
        ],
        distractors: ['Gustatory imagery (taste)'],
        hint: 'Ask which sense each line asks you to use: seeing a color, hearing a noise, smelling a spice, or feeling a temperature.',
        explanation: '"Glowed amber" is visual, "shrieked" auditory, "cinnamon hung thick" olfactory, and "bit cold" tactile. The warm sights and smells set against a shriek and a cold bite create a tone of comfort with an edge of unease.',
      },
      {
        type: 'quiz',
        prompt: 'A story moves in long, flowing sentences, then shifts: "Then the phone rang. She froze. Silence." What effect does this change in syntax most likely create?',
        choices: [
          'Sudden tension: the short, clipped sentences slow the reader and land like blows',
          'A relaxed, dreamy mood, because short sentences are soothing',
          'Confusion about who is speaking',
          'A shift into the past tense',
        ],
        answer: 0,
        hint: 'Read the passage aloud. What happens to your pace and breathing when long sentences suddenly become two- and three-word ones?',
        explanation: 'Short sentences after long ones force full stops and isolate each event, so the moment feels abrupt and tense. Writers vary syntax to control pace: long sentences for flow or reflection, fragments for shock and emphasis.',
      },
      {
        type: 'sort',
        prompt: 'Sort each phrase by whether it states a theme (a claim about life) or only names a topic.',
        buckets: [
          { id: 'theme', label: 'Theme (a claim about life)' },
          { id: 'topic', label: 'Topic (just a subject)' },
        ],
        items: [
          { id: 'ambition', text: 'Ambition that ignores conscience destroys the ambitious', bucket: 'theme' },
          { id: 'grief', text: 'Grief can isolate people even from those who share it', bucket: 'theme' },
          { id: 'pride', text: 'Pride blinds people to their own faults', bucket: 'theme' },
          { id: 'love', text: 'Love', bucket: 'topic' },
          { id: 'war', text: 'War and violence', bucket: 'topic' },
          { id: 'growing', text: 'Growing up', bucket: 'topic' },
        ],
        hint: 'A theme can be argued with evidence from the text; it is a full sentence that says something about its subject. A topic is just the subject.',
        explanation: 'The three full sentences make claims a reader could support or dispute with evidence, the way Macbeth supports the claim about ambition. Love, war and growing up name subjects; you still have to say what the text suggests about them.',
      },
    ],
  },
]);
