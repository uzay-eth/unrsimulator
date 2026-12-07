// english-1 · Composition & Rhetoric (English, College of Liberal Arts)
// Four intro-composition mini-lessons. Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'english-1',
    session: 1,
    title: 'The Rhetorical Situation and the Three Appeals',
    skill: 'Identify the parts of a rhetorical situation and recognise ethos, pathos and logos in real persuasive writing.',
    brief: 'Every piece of persuasive writing happens in a rhetorical situation: a writer with a purpose, addressing an audience, through a text, in a particular context. Aristotle named three main ways a text persuades: ethos (the credibility and character of the speaker), pathos (the emotions of the audience) and logos (reasoning and evidence). Strong writers balance all three for the audience they actually face.',
    source: 'OpenStax, Writing Guide with Handbook (2021), rhetorical analysis chapter; Purdue OWL, "Rhetorical Situations"; Aristotle, Rhetoric, Book I.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which appeal does this sentence lean on most? "Picture your little sister coughing through another smoky August afternoon because no one cleaned the air filters."',
        choices: [
          'Ethos: it shows the writer is an expert',
          'Pathos: it stirs the reader\'s feelings',
          'Logos: it gives data and a chain of reasoning',
          'Kairos: it cites a deadline',
        ],
        answer: 1,
        hint: 'Ask what the sentence makes you feel versus what it proves. Is there a statistic or a credential anywhere in it?',
        explanation: 'This is pathos. The sentence offers no credentials (ethos) and no evidence or reasoning (logos); it asks you to imagine someone you love suffering. Pathos is legitimate when it is honest and proportionate, but an essay that relies on it alone is easy to dismiss.',
      },
      {
        type: 'sort',
        prompt: 'Sort each persuasive move into the appeal it mainly uses.',
        buckets: [
          { id: 'ethos', label: 'Ethos (credibility)' },
          { id: 'pathos', label: 'Pathos (emotion)' },
          { id: 'logos', label: 'Logos (reason and evidence)' },
        ],
        items: [
          { id: 'e1', text: '"As a hydrologist who has measured this river for fifteen years, I can tell you..."', bucket: 'ethos' },
          { id: 'e2', text: 'An endorsement from a widely respected, relevant expert', bucket: 'ethos' },
          { id: 'p1', text: '"Imagine the relief of finally paying off your last loan."', bucket: 'pathos' },
          { id: 'p2', text: 'A photograph of a stranded, frightened dog after a flood', bucket: 'pathos' },
          { id: 'l1', text: '"If tuition rises and aid stays flat, families must pay more out of pocket."', bucket: 'logos' },
          { id: 'l2', text: 'A cause-and-effect argument backed by cited survey results', bucket: 'logos' },
        ],
        hint: 'For each item ask: does it make me trust the speaker, feel something, or follow a line of reasoning?',
        explanation: 'Ethos builds trust in the speaker (experience, expertise, fairness). Pathos moves the audience\'s emotions (vivid images, stories). Logos persuades through logic and evidence (if-then reasoning, data, examples). Most strong arguments combine all three.',
      },
      {
        type: 'diagram',
        prompt: 'This sketch shows a rhetorical situation: a figure with a pen, a page, a crowd, a target in the middle, and a dashed ring around everything. Match each numbered pin to the part it represents.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'The rhetorical situation', fill: MUTED, fontSize: 11 },
            { tag: 'ellipse', cx: 180, cy: 118, rx: 165, ry: 96, fill: 'none', stroke: '#64748b', strokeWidth: 2, strokeDasharray: '6 5' },
            { tag: 'polygon', points: '180,58 82,176 278,176', fill: '#13263d', stroke: '#38bdf8', strokeWidth: 3 },
            // writer with pen (top)
            { tag: 'circle', cx: 180, cy: 32, r: 8, fill: '#fbbf24' },
            { tag: 'path', d: 'M166 54 Q180 38 194 54', fill: 'none', stroke: '#fbbf24', strokeWidth: 4 },
            { tag: 'line', x1: 196, y1: 28, x2: 208, y2: 44, stroke: '#f472b6', strokeWidth: 3 },
            // text / page (bottom left)
            { tag: 'rect', x: 48, y: 160, width: 30, height: 38, fill: INK, stroke: '#38bdf8', strokeWidth: 1 },
            { tag: 'line', x1: 53, y1: 169, x2: 73, y2: 169, stroke: '#475569', strokeWidth: 2 },
            { tag: 'line', x1: 53, y1: 177, x2: 73, y2: 177, stroke: '#475569', strokeWidth: 2 },
            { tag: 'line', x1: 53, y1: 185, x2: 73, y2: 185, stroke: '#475569', strokeWidth: 2 },
            { tag: 'line', x1: 53, y1: 193, x2: 66, y2: 193, stroke: '#475569', strokeWidth: 2 },
            // audience / crowd (bottom right)
            { tag: 'circle', cx: 284, cy: 170, r: 6, fill: '#a78bfa' },
            { tag: 'circle', cx: 300, cy: 166, r: 6, fill: '#a78bfa' },
            { tag: 'circle', cx: 316, cy: 170, r: 6, fill: '#a78bfa' },
            { tag: 'path', d: 'M276 190 Q284 177 292 190', fill: 'none', stroke: '#a78bfa', strokeWidth: 4 },
            { tag: 'path', d: 'M292 186 Q300 173 308 186', fill: 'none', stroke: '#a78bfa', strokeWidth: 4 },
            { tag: 'path', d: 'M308 190 Q316 177 324 190', fill: 'none', stroke: '#a78bfa', strokeWidth: 4 },
            // purpose / target (centre)
            { tag: 'circle', cx: 180, cy: 132, r: 18, fill: 'none', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'circle', cx: 180, cy: 132, r: 10, fill: 'none', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'circle', cx: 180, cy: 132, r: 3, fill: '#f87171' },
          ],
        },
        hotspots: [
          { id: 'writer', label: 'Writer / speaker (ethos)', x: 180, y: 36 },
          { id: 'audience', label: 'Audience (pathos)', x: 300, y: 180 },
          { id: 'text', label: 'Text / message (logos)', x: 63, y: 179 },
          { id: 'purpose', label: 'Purpose', x: 180, y: 132 },
          { id: 'context', label: 'Context (time, place, occasion)', x: 320, y: 67 },
        ],
        distractors: ['Thesis statement'],
        hint: 'The three corners are the people and the thing they share; the target is what the writer is aiming for; the ring surrounds the whole exchange.',
        explanation: 'The classic rhetorical triangle links writer, audience and text, and each corner pairs with an appeal: the writer\'s credibility (ethos), the audience\'s emotions (pathos), the text\'s reasoning (logos). The writer\'s purpose drives every choice, and the context (when, where and why the text appears) frames the whole situation.',
      },
    ],
  },
  {
    courseId: 'english-1',
    session: 2,
    title: 'Arguable Theses and the Toulmin Model',
    skill: 'Write a thesis that makes a debatable, specific claim and map an argument into claim, data, warrant, qualifier and rebuttal.',
    brief: 'A thesis is not a topic or a fact; it is a specific claim that a reasonable person could dispute, which the rest of the essay must support. Philosopher Stephen Toulmin (The Uses of Argument, 1958) showed that a sound argument links a claim to data through a warrant, often limits the claim with a qualifier, and anticipates a rebuttal. Mapping your own argument this way exposes gaps before your reader finds them.',
    source: 'Purdue OWL, "Tips and Examples for Writing Thesis Statements" and "Organizing Your Argument" (Toulmin method); S. Toulmin, The Uses of Argument (1958).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which of these is the strongest thesis statement for an argumentative essay?',
        choices: [
          'Phones in college classrooms are a popular topic today.',
          'In this essay I will talk about phones in classrooms.',
          'Instructors in large lecture courses should set phone-free zones, because multitasking on devices distracts both the user and nearby classmates.',
          'Facebook launched in 2004.',
        ],
        answer: 2,
        hint: 'A thesis must take a position someone could reasonably argue against, and say why. Rule out topics, announcements and plain facts.',
        explanation: 'Only the phone-free-zone sentence makes a specific, debatable claim with a reason the essay can defend. The others name a topic, announce what the paper will do, or state a checkable fact that no one needs to argue about.',
      },
      {
        type: 'sort',
        prompt: 'Sort each sentence: could it work as an arguable claim, or is it not arguable?',
        buckets: [
          { id: 'arguable', label: 'Arguable claim' },
          { id: 'not', label: 'Not arguable (fact or personal taste)' },
        ],
        items: [
          { id: 'a1', text: 'Cities should make public buses free for college students.', bucket: 'arguable' },
          { id: 'a2', text: 'Standardized test scores should no longer factor into college admissions.', bucket: 'arguable' },
          { id: 'a3', text: 'High schools should start later because teenagers need more sleep.', bucket: 'arguable' },
          { id: 'n1', text: 'Lake Tahoe lies in the Sierra Nevada.', bucket: 'not' },
          { id: 'n2', text: 'The U.S. Constitution was signed in 1787.', bucket: 'not' },
          { id: 'n3', text: 'I personally like pineapple on pizza.', bucket: 'not' },
        ],
        hint: 'Could a thoughtful person disagree and offer evidence for the other side? Facts can be looked up, and private tastes cannot be disproved.',
        explanation: 'Arguable claims usually propose a policy, judgement or interpretation ("should", "better", "causes") that reasonable readers could contest. Verifiable facts and personal preferences can support an argument, but they cannot be the thesis.',
      },
      {
        type: 'diagram',
        prompt: 'This is Toulmin\'s own example argument about a man named Harry. Match each numbered box to its role in the Toulmin model.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 22, text: 'Toulmin model', fill: MUTED, fontSize: 11 },
            // data
            { tag: 'rect', x: 40, y: 62, width: 100, height: 44, rx: 6, fill: '#13263d', stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'text', x: 90, y: 81, text: 'Harry was born', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 90, y: 96, text: 'in Bermuda.', fill: INK, fontSize: 10, textAnchor: 'middle' },
            // arrow data -> claim
            { tag: 'line', x1: 140, y1: 84, x2: 222, y2: 84, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '222,78 232,84 222,90', fill: MUTED },
            { tag: 'text', x: 162, y: 79, text: 'so', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            // qualifier
            { tag: 'rect', x: 150, y: 35, width: 80, height: 24, rx: 6, fill: '#13263d', stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'text', x: 190, y: 51, text: 'presumably,', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'line', x1: 190, y1: 59, x2: 190, y2: 84, stroke: '#c084fc', strokeWidth: 1.5, strokeDasharray: '3 3' },
            // claim
            { tag: 'rect', x: 232, y: 62, width: 112, height: 44, rx: 6, fill: '#13263d', stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'text', x: 288, y: 81, text: 'Harry is a', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 288, y: 96, text: 'British subject.', fill: INK, fontSize: 10, textAnchor: 'middle' },
            // warrant
            { tag: 'line', x1: 155, y1: 84, x2: 155, y2: 128, stroke: '#34d399', strokeWidth: 1.5 },
            { tag: 'text', x: 160, y: 112, text: 'since', fill: MUTED, fontSize: 10 },
            { tag: 'rect', x: 90, y: 128, width: 130, height: 40, rx: 6, fill: '#13263d', stroke: '#34d399', strokeWidth: 2 },
            { tag: 'text', x: 155, y: 145, text: 'People born in Bermuda', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            { tag: 'text', x: 155, y: 159, text: 'are generally British.', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            // rebuttal
            { tag: 'line', x1: 288, y1: 106, x2: 288, y2: 150, stroke: '#f87171', strokeWidth: 1.5 },
            { tag: 'text', x: 294, y: 132, text: 'unless', fill: MUTED, fontSize: 10 },
            { tag: 'rect', x: 232, y: 150, width: 112, height: 44, rx: 6, fill: '#13263d', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'text', x: 288, y: 168, text: 'both of his parents', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
            { tag: 'text', x: 288, y: 182, text: 'were aliens.', fill: INK, fontSize: 9.5, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'data', label: 'Data / grounds', x: 40, y: 62 },
          { id: 'qualifier', label: 'Qualifier', x: 150, y: 35 },
          { id: 'claim', label: 'Claim', x: 232, y: 62 },
          { id: 'warrant', label: 'Warrant', x: 90, y: 128 },
          { id: 'rebuttal', label: 'Rebuttal', x: 232, y: 150 },
        ],
        distractors: ['Backing'],
        hint: 'Follow the arrow: the evidence leads "so" to the conclusion. The general rule explains "since"; the hedge word limits the conclusion; the "unless" box names an exception.',
        explanation: 'Data (a fact: born in Bermuda) supports the claim (he is a British subject) because of a warrant (the general rule linking them). The qualifier ("presumably") admits the claim is probable, not certain, and the rebuttal names the condition that would defeat it. Backing, evidence for the warrant itself, is not drawn here.',
      },
    ],
  },
  {
    courseId: 'english-1',
    session: 3,
    title: 'Body Paragraphs: Evidence Needs Analysis',
    skill: 'Build a body paragraph from a topic sentence, evidence and analysis, and give your own analysis more room than the quoted evidence.',
    brief: 'A strong body paragraph opens with a topic sentence that makes a claim, brings in evidence (a quotation, fact or example), and then analyses it: explaining how and why that evidence supports the claim. Evidence never speaks for itself. A common mistake in first-year writing is a paragraph that is mostly quotation and summary, with only one line of the writer\'s own thinking.',
    source: 'OpenStax, Writing Guide with Handbook (2021), on paragraph development and using evidence; Purdue OWL, "On Paragraphs".',
    steps: [
      {
        type: 'quiz',
        prompt: 'A paragraph on Martin Luther King Jr.\'s "Letter from Birmingham Jail" (1963) contains the four sentences below. Which one is analysis?',
        choices: [
          'King writes, "Injustice anywhere is a threat to justice everywhere."',
          'King wrote the letter in April 1963 while jailed in Birmingham, Alabama.',
          'By pairing "anywhere" with "everywhere," King answers the charge that he is an outsider: no community\'s injustice stays local.',
          'Many people have read this famous letter.',
        ],
        answer: 2,
        hint: 'Analysis explains how the evidence works or why it matters. Which sentence does something with the words instead of just presenting or describing them?',
        explanation: 'The third sentence interprets the quotation: it points to specific word choices and explains how they serve King\'s argument against being called an outsider. The others are evidence (the quotation), background context, and an empty generalisation.',
      },
      {
        type: 'sort',
        prompt: 'Sort these sentences from one body paragraph by the job each one does.',
        buckets: [
          { id: 'topic', label: 'Topic sentence (claim)' },
          { id: 'evidence', label: 'Evidence' },
          { id: 'analysis', label: 'Analysis' },
        ],
        items: [
          { id: 't1', text: 'King turns the charge that he is an "outsider" into an argument for solidarity.', bucket: 'topic' },
          { id: 'v1', text: 'He writes, "I am in Birmingham because injustice is here."', bucket: 'evidence' },
          { id: 'v2', text: 'He adds, "Injustice anywhere is a threat to justice everywhere."', bucket: 'evidence' },
          { id: 'a1', text: 'The word "here" insists that Birmingham\'s problem is his problem too.', bucket: 'analysis' },
          { id: 'a2', text: 'Together, the lines redefine an outsider as anyone who ignores injustice.', bucket: 'analysis' },
        ],
        hint: 'Quoted words are evidence. A sentence that states the paragraph\'s point comes first. Sentences that explain what the quotations mean are analysis.',
        explanation: 'The topic sentence states the paragraph\'s claim; the two quotations are evidence from the text; the last two sentences are analysis, interpreting word choices and connecting them back to the claim. Notice the analysis is at least as long as the evidence.',
      },
      {
        type: 'sim',
        prompt: 'Plan a 200-word body paragraph. Your instructor\'s guideline for this assignment: topic sentence no more than 15%, quoted evidence 20 to 30%, your own analysis at least 45%, and a linking sentence of 5 to 15%. Use every word, no more.',
        goalText: 'Allocate exactly 200 words: topic sentence 15% or less, evidence 20-30%, analysis 45% or more, link 5-15%.',
        formula: 'budget',
        params: {
          totalBudget: 200,
          unit: 'words',
          categories: [
            { id: 'topic', label: 'Topic sentence' },
            { id: 'evidence', label: 'Evidence' },
            { id: 'analysis', label: 'Analysis' },
            { id: 'link', label: 'Link / transition' },
          ],
        },
        controls: [
          { id: 'topic', label: 'Topic sentence (words)', min: 0, max: 200, step: 10, initial: 40 },
          { id: 'evidence', label: 'Evidence (words)', min: 0, max: 200, step: 10, initial: 100 },
          { id: 'analysis', label: 'Analysis (words)', min: 0, max: 200, step: 10, initial: 40 },
          { id: 'link', label: 'Link / transition (words)', min: 0, max: 200, step: 10, initial: 20 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_topic: { max: 15 },
          pct_evidence: { min: 20, max: 30 },
          pct_analysis: { min: 45 },
          pct_link: { min: 5, max: 15 },
        },
        solution: { topic: 30, evidence: 50, analysis: 100, link: 20 },
        hint: 'The starting draft is half quotation. Cut the evidence down to a short, sharp quote and move those words into explaining it. 15% of 200 is 30 words.',
        explanation: 'One workable plan is 30 words of topic sentence, 50 of evidence, 100 of analysis and 20 of link. The exact numbers vary by assignment, but the principle holds: quote only what you need, then spend most of the paragraph showing the reader how that evidence proves your claim.',
      },
    ],
  },
  {
    courseId: 'english-1',
    session: 4,
    title: 'Quote, Paraphrase, Summarize and Cite',
    skill: 'Choose between quoting, paraphrasing and summarizing a source, and cite all three correctly in MLA style.',
    brief: 'There are three ways to bring a source into your writing. A quotation copies the author\'s exact words inside quotation marks. A paraphrase restates one specific passage fully in your own words and sentence structure. A summary condenses the main idea of a longer work. All three need a citation, because the ideas still belong to the author. Swapping a few synonyms while keeping the original structure (patchwriting) can still count as plagiarism.',
    source: 'Purdue OWL, "Quoting, Paraphrasing, and Summarizing" and "MLA In-Text Citations: The Basics"; MLA Handbook, 9th ed. (2021).',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each description into the technique it describes.',
        buckets: [
          { id: 'quote', label: 'Quotation' },
          { id: 'para', label: 'Paraphrase' },
          { id: 'sum', label: 'Summary' },
        ],
        items: [
          { id: 'q1', text: 'Copies the author\'s exact words inside quotation marks', bucket: 'quote' },
          { id: 'q2', text: 'Best when the original wording is striking or must be precise', bucket: 'quote' },
          { id: 'p1', text: 'Restates one passage in your own words and sentence structure', bucket: 'para' },
          { id: 'p2', text: 'Usually about the same length as the original passage', bucket: 'para' },
          { id: 's1', text: 'Condenses a whole article to its main idea in a few sentences', bucket: 'sum' },
          { id: 's2', text: 'Leaves out most supporting details and examples', bucket: 'sum' },
        ],
        hint: 'Think about length and wording: exact words, same detail in new words, or only the big picture?',
        explanation: 'Quotations keep exact wording; use them sparingly, for language that matters. Paraphrases keep the detail of one passage but change both the words and the structure. Summaries shrink a larger work down to its main points. Each one is still credited to the source.',
      },
      {
        type: 'quiz',
        prompt: 'You put a paragraph from a journal article completely into your own words and your own sentence structure. Do you still need to cite it?',
        choices: [
          'No, once the wording is yours the idea is yours',
          'Yes, because the ideas and information still come from the source',
          'Only if you keep at least one direct quotation',
          'Only if the article is more than ten years old',
        ],
        answer: 1,
        hint: 'Citation credits ideas and information, not only exact wording. Whose research or reasoning is this?',
        explanation: 'A paraphrase always needs a citation. Plagiarism means presenting someone else\'s ideas or words as your own, so changing the wording does not change who the idea belongs to. Only common knowledge, facts most readers already know and could find in many sources, can go uncited.',
      },
      {
        type: 'quiz',
        prompt: 'You quote a sentence from page 97 of Stephen Toulmin\'s book The Uses of Argument. Which in-text citation follows MLA 9th edition style?',
        choices: [
          '(Toulmin 97)',
          '(Toulmin, 1958, p. 97)',
          '(Toulmin, page 97)',
          '(p. 97, Toulmin)',
        ],
        answer: 0,
        hint: 'MLA keeps the parenthetical as short as possible: author and page, with no comma, no year and no "p." abbreviation.',
        explanation: 'MLA in-text citations use the author\'s last name and the page number with no punctuation between them: (Toulmin 97). The version with the year and "p." is APA style, which is common in the sciences and social sciences. Every in-text citation must match a full entry on the Works Cited page.',
      },
    ],
  },
]);
