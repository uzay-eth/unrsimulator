// english-5 · ENG 102 Composition II: Research & Argument (English, College of Liberal Arts)
// Four research-writing mini-lessons. Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#13263d';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'english-5',
    session: 1,
    title: 'Research Questions, Scope & Database Search',
    skill: 'Frame a focused, answerable research question and construct precise library database queries using Boolean logic.',
    brief: 'Effective academic research begins with a question that is narrow enough to investigate deeply yet open enough to invite debate rather than a single lookup fact. Once you have a clear question, library databases respond to structured logic: AND narrows results by requiring every term, OR broadens them across synonyms, NOT excludes unwanted meanings, and quotation marks lock words into an exact phrase. Pairing those tools with a peer-reviewed filter separates vetted scholarship from general web articles.',
    source: 'OpenStax, Writing Guide with Handbook (2021), Research Process & Finding Sources; Purdue OWL, "Searching the World Wide Web & Library Databases".',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which research question has the best scope and arguable focus for a 10-page college research paper?',
        choices: [
          'What is the history of water in the American West?',
          'How many gallons of water flow through the Truckee River each year?',
          'How do tiered residential water rates affect summer lawn irrigation in northern Nevada cities?',
          'Is water important to desert communities?',
        ],
        answer: 2,
        hint: 'Eliminate questions that are far too broad for one paper, answerable with a single number, or obvious yes/no truisms.',
        explanation: 'The northern Nevada tiered-rate question specifies a concrete policy, a measurable behavior, and a defined region, leaving room for evidence-based analysis. The others are overly broad, purely factual, or trivially obvious.',
      },
      {
        type: 'sort',
        prompt: 'Sort each source characteristic into either peer-reviewed scholarly literature or popular / trade media.',
        buckets: [
          { id: 'scholarly', label: 'Peer-reviewed scholarly' },
          { id: 'popular', label: 'Popular or trade media' },
        ],
        items: [
          { id: 's1', text: 'Evaluated blindly by subject-matter specialists before publication', bucket: 'scholarly' },
          { id: 's2', text: 'Includes a formal methodology section and full reference list', bucket: 'scholarly' },
          { id: 's3', text: 'Written by researchers reporting original data or textual analysis', bucket: 'scholarly' },
          { id: 'p1', text: 'Written by staff journalists for a broad general readership', bucket: 'popular' },
          { id: 'p2', text: 'Edited mainly for speed, readability, and glossy layout without citations', bucket: 'popular' },
          { id: 'p3', text: 'Highlights industry trends and product announcements for practitioners', bucket: 'popular' },
        ],
        hint: 'Ask who reviews the piece before publication and whether the author documents methods and scholarly references.',
        explanation: 'Peer-reviewed journals rely on expert referees, transparent methods, and thorough citations. Popular magazines and trade outlets are useful for current context and leads, but they do not undergo formal peer review.',
      },
      {
        type: 'diagram',
        prompt: 'This search workspace maps how database operators shape a query about wildland fire and smoke. Match each numbered pin to the search feature it illustrates.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Database query logic', fill: MUTED, fontSize: 11 },
            // Venn diagram on left (circles centered at 86,104 and 152,104)
            { tag: 'circle', cx: 88, cy: 104, r: 44, fill: '#1e3a5f', opacity: 0.65, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'circle', cx: 150, cy: 104, r: 44, fill: '#3b1d5e', opacity: 0.65, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'text', x: 64, y: 166, text: 'wildfire', fill: '#38bdf8', fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 174, y: 166, text: 'smoke', fill: '#c084fc', fontSize: 10, textAnchor: 'middle' },
            // Exclusion box top-right
            { tag: 'rect', x: 222, y: 36, width: 120, height: 54, rx: 6, fill: PANEL, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'text', x: 292, y: 84, text: '"air quality"', fill: '#fbbf24', fontSize: 10, textAnchor: 'middle' },
            // NOT box middle-right
            { tag: 'rect', x: 222, y: 104, width: 120, height: 52, rx: 6, fill: PANEL, stroke: '#f87171', strokeWidth: 2 },
            { tag: 'line', x1: 238, y1: 114, x2: 260, y2: 130, stroke: '#f87171', strokeWidth: 2 },
            { tag: 'line', x1: 260, y1: 114, x2: 238, y2: 130, stroke: '#f87171', strokeWidth: 2 },
            { tag: 'text', x: 298, y: 148, text: 'tobacco', fill: '#f87171', fontSize: 10, textAnchor: 'middle' },
            // Filter bar at bottom
            { tag: 'rect', x: 20, y: 184, width: 320, height: 24, rx: 5, fill: PANEL, stroke: '#34d399', strokeWidth: 1.5 },
            { tag: 'text', x: 180, y: 200, text: 'Peer-reviewed  |  2020-2026', fill: '#34d399', fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'and', label: 'AND (overlap requiring both terms)', x: 119, y: 104 },
          { id: 'or', label: 'OR (broad union of either term)', x: 64, y: 92 },
          { id: 'phrase', label: 'Exact phrase quotation marks', x: 242, y: 46 },
          { id: 'not', label: 'NOT (excludes unrelated term)', x: 249, y: 116 },
        ],
        distractors: ['Truncation asterisk (*)', 'Works Cited alphabetical sort'],
        hint: 'Look at the shaded middle overlap between circles, the outer single circle, the quoted pair of words, and the crossed-out term.',
        explanation: 'The overlapping center represents AND (both terms must appear), the broader circle area illustrates OR (expanding across related terms), quotation marks lock "air quality" as an exact phrase, and the crossed-out term illustrates NOT to filter out tobacco smoke.',
      },
    ],
  },
  {
    courseId: 'english-5',
    session: 2,
    title: 'Source Evaluation & Lateral Reading',
    skill: 'Verify source authority through lateral reading, distinguish primary from secondary and tertiary materials, and diagnose bias.',
    brief: 'Professional fact-checkers rarely evaluate an unfamiliar website by staring only at its own "About" page; instead, they practice lateral reading—opening new tabs to investigate who funds the outlet, what independent experts say about it, and where the claim originated. Combined with frameworks like SIFT (Stop, Investigate the source, Find better coverage, Trace claims to the original) and distinguishing primary, secondary, and tertiary records, lateral reading exposes hidden conflicts of interest before they weaken your paper.',
    source: 'Mike Caulfield, Web Literacy for Student Fact-Checkers (2017, CC BY 4.0); Stanford History Education Group, Civic Online Reasoning; Purdue OWL, "Evaluating Sources".',
    steps: [
      {
        type: 'quiz',
        prompt: 'You find an impressive-looking report on energy policy published by the "Institute for Clean Grid Futures," an organization you have never heard of. What is the strongest first lateral-reading step?',
        choices: [
          'Check whether the site uses a .org domain and professional typography',
          'Read the entire 40-page report carefully from top to bottom before checking anything else',
          'Open a new tab to search the organization\'s name alongside independent news coverage and funding disclosures',
          'Count how many hyperlinks appear in the report\'s sidebar',
        ],
        answer: 2,
        hint: 'Lateral reading means leaving the page right away to see what independent sources say about the publisher.',
        explanation: 'Anyone can buy a .org domain or design a polished PDF. Searching the group in a separate tab quickly reveals its leadership, financial backers, and reputation among independent journalists and scholars.',
      },
      {
        type: 'sort',
        prompt: 'Classify each research artifact as a primary, secondary, or tertiary source for a paper on the 1969 Stonewall uprising.',
        buckets: [
          { id: 'primary', label: 'Primary source' },
          { id: 'secondary', label: 'Secondary source' },
          { id: 'tertiary', label: 'Tertiary source' },
        ],
        items: [
          { id: 'pr1', text: 'A June 1969 Village Voice eyewitness dispatch filed during the protests', bucket: 'primary' },
          { id: 'pr2', text: 'An oral-history interview recorded with a participant who was outside the inn', bucket: 'primary' },
          { id: 'se1', text: 'A 2019 historian\'s monograph analyzing how Stonewall reshaped queer organizing', bucket: 'secondary' },
          { id: 'se2', text: 'A peer-reviewed journal article comparing press coverage of 1969 demonstrations', bucket: 'secondary' },
          { id: 'te1', text: 'An encyclopedia overview entry summarizing basic dates and names', bucket: 'tertiary' },
          { id: 'te2', text: 'A chronological reference timeline compiled from major history textbooks', bucket: 'tertiary' },
        ],
        hint: 'Primary sources come directly from the time or participants; secondary sources interpret them; tertiary sources condense secondary works for quick orientation.',
        explanation: 'Eyewitness dispatches and participant interviews provide direct primary evidence. Scholarly books and articles interpret that evidence (secondary). Encyclopedias and timelines (tertiary) are great for early background but rarely anchor an academic argument.',
      },
      {
        type: 'quiz',
        prompt: 'A nutrition blog claims "a major study proves energy drinks boost exam scores by 30%," linking to a press release funded by a beverage maker. Applying the "T" in SIFT (Trace claims), what should you do next?',
        choices: [
          'Quote the blog directly since it cites a percentage',
          'Locate the actual underlying study to inspect sample size, control group, and disclosed funding',
          'Replace the percentage with the phrase "significantly improves" to stay safe',
          'Cite the press release as a peer-reviewed medical trial',
        ],
        answer: 1,
        hint: 'The "T" in SIFT stands for tracing a claim, quote, or statistic back to its original context.',
        explanation: 'Tracing the claim to the original study lets you see whether the 30% figure came from a tiny, unblinded, or industry-funded trial—or whether the blog distorted the actual findings.',
      },
    ],
  },
  {
    courseId: 'english-5',
    session: 3,
    title: 'Synthesizing Multiple Voices & Counterarguments',
    skill: 'Weave multiple sources into an original conversation and answer counterarguments with fair concession and refutation.',
    brief: 'A researched essay should never read like a row of isolated book reports where each paragraph summarizes one source. True synthesis puts sources in dialogue around shared questions—showing where researchers converge, where their methods clash, and how your own claim advances the debate. Engaging counterarguments fairly (conceding what is valid, refuting what fails, and never attacking a distorted strawman) signals intellectual honesty and strengthens your authority.',
    source: 'OpenStax, Writing Guide with Handbook (2021), Research Argument & Counterclaims; Gerald Graff & Cathy Birkenstein, They Say / I Say (W. W. Norton).',
    steps: [
      {
        type: 'sort',
        prompt: 'A student argues that universities should replace timed exams with project portfolios. Sort each response to an opposing view into Concession, Refutation, or Strawman.',
        buckets: [
          { id: 'concede', label: 'Fair concession' },
          { id: 'refute', label: 'Evidence-based refutation' },
          { id: 'straw', label: 'Strawman distortion' },
        ],
        items: [
          { id: 'c1', text: 'Critics rightly note that grading portfolios takes instructors more time per student.', bucket: 'concede' },
          { id: 'c2', text: 'Timed tests do offer a consistent snapshot of recall under pressure.', bucket: 'concede' },
          { id: 'r1', text: 'Yet rubric calibration studies show portfolio grading matches exam reliability within 4%.', bucket: 'refute' },
          { id: 'r2', text: 'However, longitudinal tracking finds students retain project skills longer after finals.', bucket: 'refute' },
          { id: 'st1', text: 'Exam defenders simply want students to suffer through pointless memorization.', bucket: 'straw' },
          { id: 'st2', text: 'Opponents believe writing and real-world problem solving have zero value in college.', bucket: 'straw' },
        ],
        hint: 'Concession grants a fair point; refutation answers with evidence or logic; a strawman exaggerates the rival view to knock it down easily.',
        explanation: 'Conceding real trade-offs like grading workload earns reader trust before refuting the objection with reliability and retention data. Strawman caricatures weaken ethos because informed readers spot the distortion immediately.',
      },
      {
        type: 'diagram',
        prompt: 'This synthesis map shows how a writer brings three studies and a skeptic into one research argument. Match each numbered pin to its structural role.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Research synthesis map', fill: MUTED, fontSize: 11 },
            // Three source cards on top
            { tag: 'rect', x: 20, y: 30, width: 88, height: 50, rx: 6, fill: PANEL, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'text', x: 64, y: 74, text: 'Study A', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'rect', x: 136, y: 30, width: 88, height: 50, rx: 6, fill: PANEL, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'text', x: 180, y: 74, text: 'Study B', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'rect', x: 252, y: 30, width: 88, height: 50, rx: 6, fill: PANEL, stroke: '#f87171', strokeWidth: 2 },
            { tag: 'text', x: 296, y: 74, text: 'Critic C', fill: '#fca5a5', fontSize: 10, textAnchor: 'middle' },
            // Converging arrows
            { tag: 'line', x1: 64, y1: 80, x2: 104, y2: 104, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'line', x1: 180, y1: 80, x2: 126, y2: 104, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'line', x1: 296, y1: 80, x2: 266, y2: 104, stroke: '#f87171', strokeWidth: 2, strokeDasharray: '4 3' },
            // Shared pattern box (left-mid)
            { tag: 'rect', x: 30, y: 104, width: 146, height: 48, rx: 6, fill: '#17344f', stroke: '#34d399', strokeWidth: 2 },
            { tag: 'text', x: 118, y: 145, text: 'Shared finding', fill: '#34d399', fontSize: 9.5, textAnchor: 'middle' },
            // Tension/counterargument box (right-mid)
            { tag: 'rect', x: 196, y: 104, width: 146, height: 48, rx: 6, fill: '#3a1f2d', stroke: '#f87171', strokeWidth: 2 },
            { tag: 'text', x: 254, y: 145, text: 'Objection & test', fill: '#fca5a5', fontSize: 9.5, textAnchor: 'middle' },
            // Arrows into bottom thesis
            { tag: 'line', x1: 104, y1: 152, x2: 156, y2: 170, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'line', x1: 268, y1: 152, x2: 214, y2: 170, stroke: '#fbbf24', strokeWidth: 2 },
            // Writer synthesis claim box (bottom)
            { tag: 'rect', x: 80, y: 170, width: 200, height: 42, rx: 6, fill: '#2c2514', stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'text', x: 196, y: 204, text: 'Your qualified claim', fill: '#fbbf24', fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'sources', label: 'Multiple supporting sources in dialogue', x: 180, y: 40 },
          { id: 'consensus', label: 'Synthesized pattern across studies', x: 52, y: 116 },
          { id: 'counter', label: 'Counterargument and fair engagement', x: 322, y: 116 },
          { id: 'claim', label: 'Writer\'s qualified thesis claim', x: 102, y: 180 },
        ],
        distractors: ['Chronological plot summary', 'Unrelated tangent'],
        hint: 'Follow the flow from top to bottom: individual studies feed into a shared pattern on the left and a skeptical challenge on the right, both shaping the bottom claim.',
        explanation: 'Strong synthesis compares Study A and Study B to surface a shared pattern, pairs that pattern with Critic C\'s objection on the right, and lets both inform a sharper, qualified thesis at the bottom.',
      },
      {
        type: 'sim',
        prompt: 'Plan a 1,000-word central argument section for your ENG 102 research paper. Keep direct source summary modest (10–20%), devote at least 30% to cross-source synthesis, dedicate 20–30% to counterargument and rebuttal, and reserve at least 25% for your own analysis and implications. Allocate all 1,000 words.',
        goalText: 'Use all 1,000 words: summary 10–20%, synthesis >= 30%, counterargument 20–30%, original analysis >= 25%.',
        formula: 'budget',
        params: {
          totalBudget: 1000,
          unit: 'words',
          categories: [
            { id: 'summary', label: 'Source Summary' },
            { id: 'synthesis', label: 'Cross-Source Synthesis' },
            { id: 'counter', label: 'Counterargument & Rebuttal' },
            { id: 'analysis', label: 'Original Analysis' },
          ],
        },
        controls: [
          { id: 'summary', label: 'Source Summary (words)', min: 0, max: 1000, step: 50, initial: 550 },
          { id: 'synthesis', label: 'Cross-Source Synthesis (words)', min: 0, max: 1000, step: 50, initial: 150 },
          { id: 'counter', label: 'Counterargument & Rebuttal (words)', min: 0, max: 1000, step: 50, initial: 100 },
          { id: 'analysis', label: 'Original Analysis (words)', min: 0, max: 1000, step: 50, initial: 200 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_summary: { min: 10, max: 20 },
          pct_synthesis: { min: 30 },
          pct_counter: { min: 20, max: 30 },
          pct_analysis: { min: 25 },
        },
        solution: { summary: 150, synthesis: 350, counter: 250, analysis: 250 },
        hint: 'Right now more than half the section is plain summary. Trim summary down to 150–200 words and shift those words into synthesis, counterargument, and analysis.',
        explanation: 'A balanced allocation such as 150 words of summary, 350 of synthesis, 250 of counterargument and rebuttal, and 250 of original analysis keeps your own voice in command while grounding claims in multiple sources.',
      },
    ],
  },
  {
    courseId: 'english-5',
    session: 4,
    title: 'Annotated Bibliographies & Documentation Styles',
    skill: 'Compose evaluative annotations and format citations accurately in MLA 9 and APA 7 with balanced source portfolios.',
    brief: 'An annotated bibliography pairs each full citation with a concise paragraph that summarizes the source\'s argument, evaluates its credibility and methods, and explains how it fits your research project. Documentation styles reflect disciplinary priorities: MLA 9 emphasizes authorship and exact page locations for textual analysis, while APA 7 highlights publication year and persistent DOIs so social and natural scientists can track the currency and retrievability of findings.',
    source: 'Purdue OWL, "Annotated Bibliographies", "MLA Formatting and Style Guide (9th ed.)", and "APA Formatting and Style Guide (7th ed.)"; MLA Handbook (2021).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which citation detail best reflects APA 7th edition conventions rather than MLA 9th edition?',
        choices: [
          'Placing the author\'s full first name first and omitting the publication year from in-text citations',
          'Highlighting the publication year right after the author\'s name and including a full https://doi.org/ link when available',
          'Using the heading "Works Cited" and omitting commas between author and page number',
          'Formatting every article title in Title Case inside quotation marks',
        ],
        answer: 1,
        hint: 'Think about why scientific fields use APA: readers want to see how recent a study is immediately and click a persistent identifier.',
        explanation: 'APA 7 places the year in parentheses immediately after the author—e.g., (Reyes, 2024)—uses sentence case for article titles, and includes clickable https://doi.org/ links. MLA 9 uses "Works Cited," Title Case, and author-page in-text citations.',
      },
      {
        type: 'sort',
        prompt: 'Sort each sentence from an annotated bibliography entry into the job it performs: Summary, Evaluation, or Relevance to your project.',
        buckets: [
          { id: 'sum', label: 'Summary' },
          { id: 'eval', label: 'Evaluation' },
          { id: 'rel', label: 'Relevance' },
        ],
        items: [
          { id: 'su1', text: 'Alvarez analyzes 120 municipal transit budgets to argue that fare-free pilots boost off-peak ridership.', bucket: 'sum' },
          { id: 'su2', text: 'The article concludes that maintenance funding must be decoupled from farebox receipts.', bucket: 'sum' },
          { id: 'ev1', text: 'Published in a peer-reviewed urban-planning journal, the study uses a rigorous multi-city control sample.', bucket: 'eval' },
          { id: 'ev2', text: 'One limitation is that only two sampled cities had populations under 300,000.', bucket: 'eval' },
          { id: 're1', text: 'This evidence will anchor my second body section addressing fiscal sustainability.', bucket: 'rel' },
          { id: 're2', text: 'I will pair Alvarez\'s funding model against the county commission\'s cost objection.', bucket: 'rel' },
        ],
        hint: 'Summary reports what the source says; evaluation weighs its strengths and limits; relevance explains how your paper will use it.',
        explanation: 'Strong annotations go beyond plot summary: by assessing credibility and methodological limits and mapping where the source enters your argument, you build an actionable blueprint before drafting.',
      },
      {
        type: 'sim',
        prompt: 'Curate an 8-source annotated bibliography for an ENG 102 policy argument. Combine peer-reviewed articles, primary documents, scholarly books, and news/web reports so you have exactly 8 sources, a scholarly depth score of at least 22, at least 2 primary sources, and no more than 2 news/web pieces.',
        goalText: 'Select exactly 8 total sources: scholarly depth >= 22, primary sources >= 2, news/web <= 2.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'total', label: 'Total Sources', unit: 'sources', decimals: 0, bias: 0, weights: { peer: 1, primary: 1, books: 1, news: 1 }, gaugeMax: 10 },
            { id: 'depth', label: 'Scholarly Depth Score', unit: 'pts', decimals: 0, bias: 0, weights: { peer: 4, primary: 3, books: 3, news: 1 }, gaugeMax: 32 },
            { id: 'primaryCount', label: 'Primary Sources', unit: 'docs', decimals: 0, bias: 0, weights: { primary: 1 }, gaugeMax: 5 },
            { id: 'newsCount', label: 'News / Web Pieces', unit: 'items', decimals: 0, bias: 0, weights: { news: 1 }, gaugeMax: 5 },
          ],
        },
        controls: [
          { id: 'peer', label: 'Peer-Reviewed Articles (4 pts each)', min: 0, max: 6, step: 1, initial: 1 },
          { id: 'primary', label: 'Primary Documents (3 pts each)', min: 0, max: 5, step: 1, initial: 0 },
          { id: 'books', label: 'Scholarly Books (3 pts each)', min: 0, max: 4, step: 1, initial: 1 },
          { id: 'news', label: 'News / Web Reports (1 pt each)', min: 0, max: 5, step: 1, initial: 5 },
        ],
        check: {
          total: { min: 8, max: 8 },
          depth: { min: 22 },
          primaryCount: { min: 2 },
          newsCount: { max: 2 },
        },
        solution: { peer: 4, primary: 2, books: 1, news: 1 },
        hint: 'Trim news/web reports down to 1 or 2, add at least 2 primary documents, and raise peer-reviewed articles until total sources equal 8 and depth reaches 22 or higher.',
        explanation: 'A mix like 4 peer-reviewed articles, 2 primary records, 1 scholarly book, and 1 news report totals 8 sources with 26 depth points—giving your paper both timely context and rigorous scholarly and primary backing.',
      },
    ],
  },
]);
