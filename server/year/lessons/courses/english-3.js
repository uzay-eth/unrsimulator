// Wave 3B CLASS lane — english-3 "Editorial & Writing Workshop" (tier 3, intro-college mini-game lessons).
// Schema, SVG allow-list and SIM_FORMULAS: shared/class-games.js + server/year/lessons/validate.js.
// All synthetic word counts, scores and hours are labeled illustrative in the lesson text.

export default Object.freeze([
  {
    courseId: "english-3",
    session: 1,
    title: "Concision & Active Voice",
    skill: "Cut nominalizations and wordiness, and shift passive constructions into active voice.",
    brief: "Strong writing says more with fewer words. A nominalization hides a verb inside a noun — \"make a decision\" instead of \"decide,\" \"conduct an investigation\" instead of \"investigate\" — and passive voice buries the actor (\"the decision was made by the committee\"). Converting nominalizations to verbs and putting the actor in the subject slot produces sentences that are shorter, clearer, and active. Editors also cut filler phrases like \"due to the fact that\" and \"at this point in time\" that add words without adding meaning.",
    source: "Purdue OWL, \"Active and Passive Voice\" and \"Conciseness\" (owl.purdue.edu); Williams, J. M. & Bizup, J., Style: Lessons in Clarity and Grace, 12th ed., Pearson, 2017",
    steps: [
      {
        type: "quiz",
        prompt: "Which revision of \"The decision was made by the committee\" is the most concise and active?",
        choices: [
          "The committee decided.",
          "The decision was made by the committee in a careful manner.",
          "It was decided that a decision had been reached by them.",
          "The committee was the maker of the decision."
        ],
        answer: 0,
        hint: "Turn the hidden verb \"decision\" back into the verb \"decided,\" and name the actor as the subject of the sentence.",
        explanation: "The nominalization \"decision\" hides the verb \"decide,\" and the passive \"was made by\" pushes the actor to the end; restoring the verb and making the committee the subject gives the shortest active sentence."
      },
      {
        type: "sort",
        buckets: [
          { id: "cut", label: "Cut it (wordy filler)" },
          { id: "keep", label: "Keep it (concise and informative)" }
        ],
        items: [
          { id: "i1", text: "Due to the fact that it was raining", bucket: "cut" },
          { id: "i2", text: "The results are statistically significant", bucket: "keep" },
          { id: "i3", text: "At this point in time", bucket: "cut" },
          { id: "i4", text: "We repeated each measurement three times", bucket: "keep" },
          { id: "i5", text: "In my own personal opinion", bucket: "cut" }
        ],
        prompt: "Sort each phrase: would a good editor cut it or keep it?",
        hint: "Editors cut filler that adds words without adding meaning, and keep short phrases that carry real information.",
        explanation: "Phrases like \"due to the fact that\" (use \"because\") and \"at this point in time\" (use \"now\") are filler; concise writing deletes words that add no meaning."
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "A 300-word draft (illustrative) must fit a 270-word limit. Cut filler phrases and convert nominalizations to verbs — but do not delete any of the evidence sentences that carry the argument.",
        goalText: "Bring the draft to 270 words or fewer while keeping all 10 content points (illustrative: each filler phrase cut saves 4 words, each nominalization converted saves 2, each evidence sentence deleted saves 20 but loses 2 points).",
        hint: "Deleting an evidence sentence saves the most words, but it costs content; filler cuts and verb conversions shrink the draft without losing anything.",
        explanation: "Six filler cuts (24 words) and three verb conversions (6 words) reach exactly 270 with all 10 content points. Concision removes words the reader does not need, never the evidence the reader does.",
        params: {
          metrics: [
            { id: "words", label: "Word Count", unit: "words", decimals: 0, gaugeMax: 320, bias: 300, weights: { filler: -4, nominal: -2, evidence: -20 } },
            { id: "substance", label: "Key Content Kept", unit: "points", decimals: 0, gaugeMax: 10, bias: 10, weights: { evidence: -2 } }
          ]
        },
        controls: [
          { id: "filler", label: "Filler phrases cut", min: 0, max: 8, step: 1, initial: 0 },
          { id: "nominal", label: "Nominalizations converted", min: 0, max: 8, step: 1, initial: 0 },
          { id: "evidence", label: "Evidence sentences deleted", min: 0, max: 3, step: 1, initial: 0 }
        ],
        check: {
          words: { max: 270 },
          substance: { min: 10 }
        },
        solution: { filler: 6, nominal: 3, evidence: 0 }
      }
    ]
  },
  {
    courseId: "english-3",
    session: 2,
    title: "Cohesion & Flow: Known-to-New",
    skill: "Structure paragraphs known-to-new and use transitions to guide the reader from sentence to sentence.",
    brief: "A paragraph reads smoothly when each sentence connects to the next. The known-to-new strategy opens each sentence with familiar information and ends with the new point, so the reader is never lost. Topic sentences state the paragraph's main idea, supporting details back it up with evidence, and transitions — however, therefore, for example, next — mark the moves between ideas. When the chain breaks, readers feel the paragraph \"jumps.\"",
    source: "Williams, J. M. & Bizup, J., Style: Lessons in Clarity and Grace, 12th ed., Pearson, 2017 (old-before-new, cohesion); Purdue OWL, \"Transitions and Transitional Devices\" (owl.purdue.edu)",
    steps: [
      {
        type: "quiz",
        prompt: "In a well-organized paragraph, where does the new, important information typically appear in each sentence?",
        choices: [
          "At the end of the sentence, after the familiar given information",
          "Only in the first sentence of the paragraph",
          "Only in the title of the paper",
          "Wherever it happens to fit"
        ],
        answer: 0,
        hint: "Readers follow a sentence best when it opens with what they already know and closes with the point.",
        explanation: "The known-to-new pattern links the end of one sentence to the start of the next, creating a chain of coherence through the whole paragraph."
      },
      {
        type: "sort",
        buckets: [
          { id: "topic", label: "Topic sentence (main idea)" },
          { id: "support", label: "Supporting detail" },
          { id: "transition", label: "Transition" }
        ],
        items: [
          { id: "i1", text: "Shade, more than slope, controlled soil moisture in our plots.", bucket: "topic" },
          { id: "i2", text: "We recorded 240 moisture readings over six weeks.", bucket: "support" },
          { id: "i3", text: "\"For example,\"", bucket: "transition" },
          { id: "i4", text: "\"As a result,\"", bucket: "transition" },
          { id: "i5", text: "Shaded plots held about a third more water after each storm.", bucket: "support" }
        ],
        prompt: "Sort each piece of this paragraph by its job.",
        hint: "Ask whether the piece states the paragraph's main claim, backs it up with evidence, or is a short connecting phrase that moves the reader from one idea to the next.",
        explanation: "Topic sentences carry the main idea, supporting details supply evidence, and transitions bridge ideas — confusing them breaks the paragraph's flow."
      },
      {
        type: "diagram",
        prompt: "Each bar is one sentence of a paragraph. Label the topic sentence, the given and new halves of the second sentence, and the transition word that opens the third.",
        hint: "The arrow shows the new end of one sentence becoming the familiar start of the next; the short box in front of the last sentence is a connecting word.",
        explanation: "The topic sentence states the claim; each later sentence opens with given (known) information and ends with new information, which the next sentence picks up — and a transition word like \"However,\" signals the move.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "rect", x: 60, y: 40, width: 240, height: 24, fill: "#1d3a5f", stroke: "#2f6db5", strokeWidth: 2 },
            { tag: "rect", x: 60, y: 100, width: 110, height: 24, fill: "#173f3c", stroke: "#2aa6a0", strokeWidth: 2 },
            { tag: "rect", x: 175, y: 100, width: 125, height: 24, fill: "#4a2f1d", stroke: "#d9622b", strokeWidth: 2 },
            { tag: "rect", x: 60, y: 160, width: 34, height: 24, fill: "#3b3355", stroke: "#a78bfa", strokeWidth: 2 },
            { tag: "rect", x: 99, y: 160, width: 86, height: 24, fill: "#173f3c", stroke: "#2aa6a0", strokeWidth: 2 },
            { tag: "rect", x: 190, y: 160, width: 110, height: 24, fill: "#4a2f1d", stroke: "#d9622b", strokeWidth: 2 },
            { tag: "path", d: "M 237 124 Q 237 146 150 152", fill: "none", stroke: "#c8d6e5", strokeWidth: 2 },
            { tag: "polygon", points: "142,153 152,147 152,158", fill: "#c8d6e5" },
            { tag: "text", x: 312, y: 57, text: "1", fill: "#c8d6e5", fontSize: 12 },
            { tag: "text", x: 312, y: 117, text: "2", fill: "#c8d6e5", fontSize: 12 },
            { tag: "text", x: 312, y: 177, text: "3", fill: "#c8d6e5", fontSize: 12 }
          ]
        },
        hotspots: [
          { id: "s1", x: 180, y: 52, label: "Topic sentence" },
          { id: "s2", x: 115, y: 112, label: "Given (known) information" },
          { id: "s3", x: 237, y: 112, label: "New information" },
          { id: "arrow", x: 77, y: 172, label: "Transition word" }
        ]
      }
    ]
  },
  {
    courseId: "english-3",
    session: 3,
    title: "Sentence Craft: Parallelism & Punctuation",
    skill: "Use parallel structure in series, vary sentence openings, and punctuate with em-dashes, semicolons, and colons.",
    brief: "Parallel structure keeps every item in a series in the same grammatical form: \"hiking, swimming, and biking\" is parallel; \"hiking, swimming, and to bike\" is not. Varying sentence openings and length prevents monotony. Three punctuation marks do distinct jobs: the em-dash (—) sets off an interruption or adds emphasis, the semicolon (;) joins two closely related independent clauses, and the colon (:) introduces a list, example, or explanation that follows.",
    source: "Purdue OWL, \"Parallel Structure\" (owl.purdue.edu); The Chicago Manual of Style, 17th ed., University of Chicago Press, 2017, ch. 6 (punctuation)",
    steps: [
      {
        type: "quiz",
        prompt: "Which sentence uses parallel structure correctly?",
        choices: [
          "She likes hiking, swimming, and to bike.",
          "She likes hiking, swimming, and biking.",
          "Hiking, swimming, and she bikes are her joys.",
          "She likes to hike, swimming, and biked."
        ],
        answer: 1,
        hint: "In a series, keep every item in the same grammatical form — all gerunds or all plain verbs, never a mix.",
        explanation: "\"Hiking, swimming, and biking\" keeps all three items as gerunds, which is parallel; mixing in \"to bike\" breaks the pattern."
      },
      {
        type: "sort",
        buckets: [
          { id: "emdash", label: "Em-dash (—)" },
          { id: "semicolon", label: "Semicolon (;)" },
          { id: "colon", label: "Colon (:)" }
        ],
        items: [
          { id: "i1", text: "Introduces a list, example, or explanation", bucket: "colon" },
          { id: "i2", text: "Sets off an abrupt interruption or added emphasis", bucket: "emdash" },
          { id: "i3", text: "Joins two closely related independent clauses", bucket: "semicolon" },
          { id: "i4", text: "The Reno winter was brutal—we lost power for days", bucket: "emdash" },
          { id: "i5", text: "We visited three cities: Reno, Sparks, and Carson City", bucket: "colon" }
        ],
        prompt: "Sort each use or example to the punctuation mark that does that job.",
        hint: "Colons point forward to what follows; semicolons join two complete thoughts; em-dashes interrupt or emphasize.",
        explanation: "Each mark has a signature job: the colon introduces, the semicolon joins independent clauses, and the em-dash interrupts or adds emphasis."
      },
      {
        type: "diagram",
        prompt: "Match each punctuation mark to its job in the sentence.",
        hint: "Read each symbol aloud with its example — one interrupts, one joins complete clauses, one announces what follows.",
        explanation: "The em-dash (—) interrupts or emphasizes, the semicolon (;) joins independent clauses, and the colon (:) introduces a list, example, or explanation.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 50, y1: 140, x2: 310, y2: 140, stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "circle", cx: 100, cy: 105, r: 24, fill: "none", stroke: "#2f6db5", strokeWidth: 2 },
            { tag: "circle", cx: 180, cy: 105, r: 24, fill: "none", stroke: "#2aa6a0", strokeWidth: 2 },
            { tag: "circle", cx: 260, cy: 105, r: 24, fill: "none", stroke: "#d9622b", strokeWidth: 2 },
            { tag: "text", x: 100, y: 114, text: "—", fill: "#c8d6e5", fontSize: 26, textAnchor: "middle" },
            { tag: "text", x: 180, y: 114, text: ";", fill: "#c8d6e5", fontSize: 26, textAnchor: "middle" },
            { tag: "text", x: 260, y: 114, text: ":", fill: "#c8d6e5", fontSize: 26, textAnchor: "middle" },
            { tag: "text", x: 180, y: 190, text: "one sentence, three marks", fill: "#c8d6e5", fontSize: 12, textAnchor: "middle" }
          ]
        },
        hotspots: [
          { id: "dash", x: 100, y: 150, label: "Em-dash: interruption or emphasis" },
          { id: "semi", x: 180, y: 150, label: "Semicolon: joins independent clauses" },
          { id: "colon", x: 260, y: 150, label: "Colon: introduces what follows" }
        ]
      }
    ]
  },
  {
    courseId: "english-3",
    session: 4,
    title: "Audience, Tone & Global Revision",
    skill: "Edit globally for audience, tone, and structure before sentence-level proofreading, and allocate revision effort wisely.",
    brief: "Revision is layered: global edits reshape the thesis, organization, and audience fit of the whole paper; paragraph edits fix flow and evidence; sentence-level edits polish wording and punctuation. Good writers revise top-down, because fixing commas in a paragraph that later gets cut wastes effort. Tone — formal, conversational, urgent — should match the audience and purpose: a scholarship essay and a text to a friend are not edited the same way.",
    source: "Purdue OWL, \"Higher Order Concerns (HOCs) and Lower Order Concerns (LOCs)\" and \"Audience\" (owl.purdue.edu)",
    steps: [
      {
        type: "quiz",
        prompt: "A draft has a strong argument but buries its thesis in the third paragraph and ends abruptly. What should the writer fix first?",
        choices: [
          "The global structure — move the thesis up front and add a conclusion",
          "Every comma in the first sentence",
          "The font size of the headings",
          "The word count of every paragraph equally"
        ],
        answer: 0,
        hint: "Big problems — structure, organization, audience fit — come before small ones like commas and wording.",
        explanation: "Global revision addresses thesis placement, organization, and audience fit before sentence-level editing; polishing sentences first wastes effort if paragraphs later get cut."
      },
      {
        type: "sort",
        buckets: [
          { id: "global", label: "Global / structural edit" },
          { id: "sentence", label: "Sentence-level edit" }
        ],
        items: [
          { id: "i1", text: "Reordering paragraphs so the argument builds", bucket: "global" },
          { id: "i2", text: "Fixing a comma splice", bucket: "sentence" },
          { id: "i3", text: "Rewriting the thesis to match the evidence", bucket: "global" },
          { id: "i4", text: "Swapping a vague word for a precise one", bucket: "sentence" },
          { id: "i5", text: "Cutting a section that does not serve the audience", bucket: "global" }
        ],
        prompt: "Sort each revision task by level: global structure or sentence-level polish.",
        hint: "Ask whether the change affects the whole paper's argument and organization, or just one sentence.",
        explanation: "Global edits reshape argument and organization; sentence-level edits polish wording and punctuation — always work top-down."
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "You have 8 revision hours (illustrative). Spend them to reach a quality score of at least 44 without exceeding 8 total hours — where should the hours go?",
        goalText: "Reach a revision quality score of at least 44 points while keeping total revision hours at 8 or fewer (illustrative scoring: quality starts at 10; global/structural hours add 5 points each, sentence-level hours add 3 each).",
        hint: "The scoring model rewards hours on structure and argument more than hours on wording — check the total-hours cap before you finish.",
        explanation: "With 8 hours the score is 34 + 2 × (global hours), so at least 5 of the 8 must go to global edits — in this illustrative model, structural revision pays off most.",
        params: {
          metrics: [
            { id: "hours", label: "Total Revision Hours", unit: "h", decimals: 0, gaugeMax: 12, bias: 0, weights: { global: 1, sentence: 1 } },
            { id: "quality", label: "Revision Quality Score", unit: "pts", decimals: 0, gaugeMax: 60, bias: 10, weights: { global: 5, sentence: 3 } }
          ]
        },
        controls: [
          { id: "global", label: "Hours on global/structural edits", min: 0, max: 8, step: 1, initial: 4 },
          { id: "sentence", label: "Hours on sentence-level edits", min: 0, max: 8, step: 1, initial: 4 }
        ],
        check: {
          hours: { max: 8 },
          quality: { min: 44 }
        },
        solution: { global: 6, sentence: 2 }
      }
    ]
  }
]);
