// Wave 3B CLASS lane — ed-studies-3 "Community Teaching Practicum" (tier 3, intro-college mini-game lessons).
// Schema, SVG allow-list and SIM_FORMULAS: shared/class-games.js + server/year/lessons/validate.js.
// All synthetic classroom scores and planning hours are labeled illustrative in the lesson text.

export default Object.freeze([
  {
    courseId: "ed-studies-3",
    session: 1,
    title: "Classroom Management & PBIS",
    skill: "Apply proactive classroom management and Positive Behavioral Interventions and Supports (PBIS) tiers.",
    brief: "School-wide PBIS (Positive Behavioral Interventions and Supports) is a data-driven framework organized in three tiers. Tier 1 gives every student clear, explicitly taught expectations and routines plus frequent positive feedback. Tier 2 adds small-group interventions for students who need more, and Tier 3 provides intensive individual support. The core stance is proactive: teach and rehearse routines, greet students at the door, and aim for a high ratio of specific praise to corrections, so problems are prevented rather than punished after the fact.",
    source: "Center on PBIS (OSEP Technical Assistance Center), Tiered Framework and Classroom PBIS practices (pbis.org)",
    steps: [
      {
        type: "quiz",
        prompt: "In school-wide PBIS, what does Tier 1 refer to?",
        choices: [
          "Universal supports and expectations for all students",
          "Only the most intensive individual interventions",
          "Special education services only",
          "An after-school tutoring program"
        ],
        answer: 0,
        hint: "Tier 1 is the foundation that every student receives before any targeted or intensive help is added.",
        explanation: "PBIS Tier 1 gives all students clear expectations, taught routines, and positive feedback; Tiers 2 and 3 add targeted and intensive support for smaller groups of students."
      },
      {
        type: "sort",
        buckets: [
          { id: "proactive", label: "Proactive strategy" },
          { id: "reactive", label: "Reactive strategy" }
        ],
        items: [
          { id: "i1", text: "Teaching and rehearsing the hallway routine before the first day", bucket: "proactive" },
          { id: "i2", text: "Writing a referral after a student disrupts class", bucket: "reactive" },
          { id: "i3", text: "Greeting each student at the door with specific praise", bucket: "proactive" },
          { id: "i4", text: "Removing a student after repeated defiance", bucket: "reactive" },
          { id: "i5", text: "Modeling the expected behavior for the whole class", bucket: "proactive" }
        ],
        prompt: "Sort each classroom move into proactive prevention or reactive response.",
        hint: "Proactive moves set up behavior before problems start; reactive moves respond after something has already happened.",
        explanation: "PBIS emphasizes proactive systems — taught routines, clear expectations, and positive reinforcement — because preventing problems reduces the need for reactive consequences."
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "Model a classroom (illustrative): the on-task rate starts at 50% and disruptions at 12 per class. Choose routines taught and specific praise given to reach at least 74% on-task with at most 4 disruptions.",
        goalText: "Raise on-task to at least 74% AND bring disruptions to 4 or fewer per class (illustrative: on-task starts at 50%, +4% per routine, +2% per praise step; disruptions start at 12, −1.5 per routine, −0.4 per praise step).",
        hint: "Each routine taught lifts on-task behavior and removes disruptions — check both targets before you submit.",
        explanation: "For example, 5 routines and a praise rate of 6 give 82% on-task and about 2 disruptions. Taught routines and specific praise are the proactive core of PBIS classroom management (numbers illustrative).",
        params: {
          metrics: [
            { id: "ontask", label: "Students On-Task", unit: "%", decimals: 0, gaugeMax: 100, bias: 50, weights: { routines: 4, praise: 2 } },
            { id: "disruptions", label: "Disruptions per Class", unit: "", decimals: 1, gaugeMax: 15, bias: 12, weights: { routines: -1.5, praise: -0.4 } }
          ]
        },
        controls: [
          { id: "routines", label: "Classroom routines taught", min: 0, max: 5, step: 1, initial: 1 },
          { id: "praise", label: "Specific praise (statements per 10 min)", min: 0, max: 10, step: 1, initial: 2 }
        ],
        check: {
          ontask: { min: 74 },
          disruptions: { max: 4 }
        },
        solution: { routines: 5, praise: 6 }
      }
    ]
  },
  {
    courseId: "ed-studies-3",
    session: 2,
    title: "Differentiated Instruction: Content, Process & Product",
    skill: "Differentiate content, process, and product so diverse learners can access the same rigorous standards.",
    brief: "Students arrive with different readiness, interests, and learning profiles, so one lesson does not fit all — but the standards stay the same. Differentiation adjusts three levers: content (what is taught — complexity, materials, resources), process (how it is learned — activities, grouping, support), and product (how mastery is shown — essay, model, presentation, video). Differentiation complements Universal Design for Learning, which builds multiple ways to engage, take in information, and show understanding into the lesson from the start.",
    source: "Tomlinson, C. A., The Differentiated Classroom: Responding to the Needs of All Learners, 2nd ed., ASCD, 2014; CAST, UDL Guidelines 3.0 (udlguidelines.cast.org)",
    steps: [
      {
        type: "quiz",
        prompt: "A teacher lets students show mastery of the same unit with a written report, a slide deck, or a recorded podcast. Which dimension is being differentiated?",
        choices: [
          "Product",
          "Content",
          "Process only",
          "Assessment schedule"
        ],
        answer: 0,
        hint: "The content is identical for everyone — what changes is how students demonstrate what they know.",
        explanation: "Differentiating product varies how students show learning; content is what is taught, and process is how students take it in and work with it."
      },
      {
        type: "sort",
        buckets: [
          { id: "content", label: "Content (what)" },
          { id: "process", label: "Process (how)" },
          { id: "product", label: "Product (show)" }
        ],
        items: [
          { id: "i1", text: "Letting students who have mastered fractions move on to ratios", bucket: "content" },
          { id: "i2", text: "Offering a graphic organizer for the same reading", bucket: "process" },
          { id: "i3", text: "Letting a student present findings as a poster instead of an essay", bucket: "product" },
          { id: "i4", text: "Using leveled texts on the same theme for different groups", bucket: "content" },
          { id: "i5", text: "Pairing students to rehearse ideas aloud before writing", bucket: "process" }
        ],
        prompt: "Sort each differentiation example by whether it changes content, process, or product.",
        hint: "Content is what is learned, process is how it is learned, and product is how mastery is demonstrated.",
        explanation: "Effective differentiation plays all three levers — content complexity, process and support, and product choice — while holding the learning goal constant."
      },
      {
        type: "sim",
        formula: "budget",
        prompt: "Plan 10 hours of preparation time (illustrative) across the MTSS tiers — Tier 1 core, Tier 2 targeted, Tier 3 intensive — so every tier gets at least 20% of your planning time and nothing is overspent.",
        goalText: "Allocate the 10 planning hours (illustrative) so each tier's share is at least 20% of the total and the remaining balance is zero or positive.",
        hint: "Tier 1 serves everyone, but it should not consume all your planning hours — check each tier's percentage share before finishing.",
        explanation: "Balanced planning time keeps core instruction strong while reserving real hours for targeted and intensive supports — the practical side of differentiation.",
        params: {
          totalBudget: 10,
          unit: "h",
          categories: [
            { id: "tier1", label: "Tier 1 (core)" },
            { id: "tier2", label: "Tier 2 (targeted)" },
            { id: "tier3", label: "Tier 3 (intensive)" }
          ]
        },
        controls: [
          { id: "tier1", label: "Hours: Tier 1 core", min: 0, max: 10, step: 0.5, initial: 8 },
          { id: "tier2", label: "Hours: Tier 2 targeted", min: 0, max: 10, step: 0.5, initial: 1 },
          { id: "tier3", label: "Hours: Tier 3 intensive", min: 0, max: 10, step: 0.5, initial: 1 }
        ],
        check: {
          pct_tier1: { min: 20 },
          pct_tier2: { min: 20 },
          pct_tier3: { min: 20 },
          remaining: { min: 0 }
        },
        solution: { tier1: 4, tier2: 3, tier3: 3 }
      }
    ]
  },
  {
    courseId: "ed-studies-3",
    session: 3,
    title: "Culturally Responsive Teaching & Family Partnerships",
    skill: "Build culturally responsive classrooms and two-way family-school partnerships that draw on community assets.",
    brief: "Culturally responsive teaching treats students' home cultures, languages, and experiences as assets — \"funds of knowledge\" — that strengthen learning, and connects curriculum to students' lives rather than treating difference as a deficit. Family engagement works the same way: the strongest partnerships are two-way, in which families help set goals, share context, and reinforce learning at home, and schools share power and communicate in both directions. Community resources — libraries, cultural centers, local organizations — extend the overlap where school and family goals meet.",
    source: "Epstein, J. L., School, Family, and Community Partnerships, 2nd ed., Westview, 2011 (overlapping spheres); Moll, L. C. et al., 'Funds of Knowledge for Teaching', Theory Into Practice 31(2), 1992",
    steps: [
      {
        type: "quiz",
        prompt: "Culturally responsive teaching treats students' home cultures and languages primarily as:",
        choices: [
          "Assets and resources to build on",
          "Obstacles to overcome in school",
          "Irrelevant to academic learning",
          "Problems for the teacher to solve alone"
        ],
        answer: 0,
        hint: "The approach builds on what students bring from home rather than framing it as something lacking.",
        explanation: "Culturally responsive pedagogy sees students' languages, cultures, and experiences as funds of knowledge that strengthen learning, and connects curriculum to students' lives and communities."
      },
      {
        type: "diagram",
        prompt: "Label the school, family, and community circles and their shared overlap in Epstein's overlapping-spheres partnership model.",
        hint: "Partnership happens where the circles overlap — shared goals and two-way communication between home and school.",
        explanation: "Effective family-school partnerships operate in the overlap: schools and families share goals, communicate in both directions, and link community resources to support the student.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "circle", cx: 130, cy: 115, r: 55, fill: "rgba(47,109,181,0.25)", stroke: "#2f6db5", strokeWidth: 2 },
            { tag: "circle", cx: 230, cy: 115, r: 55, fill: "rgba(217,98,43,0.25)", stroke: "#d9622b", strokeWidth: 2 },
            { tag: "circle", cx: 180, cy: 72, r: 50, fill: "rgba(42,166,160,0.25)", stroke: "#2aa6a0", strokeWidth: 2 },
            { tag: "text", x: 180, y: 208, text: "three spheres of influence", fill: "#c8d6e5", fontSize: 12, textAnchor: "middle" }
          ]
        },
        hotspots: [
          { id: "school", x: 130, y: 115, label: "School" },
          { id: "family", x: 230, y: 115, label: "Family" },
          { id: "community", x: 180, y: 55, label: "Community" },
          { id: "overlap", x: 180, y: 112, label: "Partnership overlap" }
        ]
      },
      {
        type: "sort",
        buckets: [
          { id: "twoway", label: "Two-way partnership" },
          { id: "oneway", label: "One-way notification" }
        ],
        items: [
          { id: "i1", text: "A weekly emailed newsletter about classroom news", bucket: "oneway" },
          { id: "i2", text: "Families help set goals at conferences and follow up at home", bucket: "twoway" },
          { id: "i3", text: "A standard note sent home about a school event", bucket: "oneway" },
          { id: "i4", text: "A home visit to learn about a student's family context", bucket: "twoway" },
          { id: "i5", text: "Grades posted online for parents to check anytime", bucket: "oneway" }
        ],
        prompt: "Sort each practice by whether it is a two-way partnership or a one-way message from school to home.",
        hint: "Ask whether families can respond, share knowledge, and shape decisions — or only receive information.",
        explanation: "Partnerships are two-way: families contribute knowledge, help set goals, and reinforce learning at home; newsletters and posted grades only inform."
      }
    ]
  },
  {
    courseId: "ed-studies-3",
    session: 4,
    title: "ELL Support: BICS, CALP & Scaffolding",
    skill: "Distinguish conversational (BICS) from academic (CALP) language and design scaffolds for English learners.",
    brief: "English learners develop two kinds of language at different speeds. BICS — basic interpersonal communicative skills — is the conversational language of lunch lines and locker talk, typically developing within about 1–3 years. CALP — cognitive academic language proficiency — is the decontextualized, abstract language of essays, lab reports, and arguments, typically taking 5–7 years. A student can sound fluent socially and still struggle academically; that gap is normal, not a deficit. Teachers bridge it with scaffolds: pre-taught academic vocabulary, sentence frames, visuals, graphic organizers, and structured conversation with wait time.",
    source: "Cummins, J., 'BICS and CALP: Empirical and Theoretical Status of the Distinction', Encyclopedia of Language and Education, 2nd ed., Vol. 2, Springer, 2008",
    steps: [
      {
        type: "quiz",
        prompt: "An English learner chats fluently with friends at lunch but struggles with essay vocabulary in science class. Which explanation fits best?",
        choices: [
          "BICS is conversational and develops faster; CALP is academic language and takes longer",
          "The student is not trying in academic classes",
          "CALP always develops before BICS",
          "The student has no language ability at all"
        ],
        answer: 0,
        hint: "Social conversation and classroom academic language are different skills with different timelines.",
        explanation: "BICS develops in roughly 1–3 years and CALP in about 5–7 years — fluent conversation does not yet mean academic literacy, and both must be taught."
      },
      {
        type: "sort",
        buckets: [
          { id: "bics", label: "BICS (conversational)" },
          { id: "calp", label: "CALP (academic)" }
        ],
        items: [
          { id: "i1", text: "Greeting a classmate at the lockers", bucket: "bics" },
          { id: "i2", text: "Writing a lab conclusion that hedges: \"the data suggest...\"", bucket: "calp" },
          { id: "i3", text: "Ordering lunch in the cafeteria", bucket: "bics" },
          { id: "i4", text: "Defending a thesis in a history essay", bucket: "calp" },
          { id: "i5", text: "Chatting during group work about weekend plans", bucket: "bics" }
        ],
        prompt: "Sort each task by whether it mainly uses conversational (BICS) or academic (CALP) language.",
        hint: "Everyday face-to-face social talk is BICS; decontextualized classroom tasks like essays and arguments are CALP.",
        explanation: "BICS covers social, contextualized language; CALP covers the abstract language of school tasks — students need explicit support in both registers."
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "Plan supports for an English learner (illustrative growth model): raise academic language (CALP) growth to at least 58 points and conversational language (BICS) to 60 or above.",
        goalText: "Reach CALP growth of at least 58 points AND bring BICS to 60 or higher (illustrative: CALP starts at 30, +4 per vocabulary routine, +3 per scaffold; BICS starts at 50, +2 per conversation session).",
        hint: "Vocabulary routines and scaffolds drive CALP growth; only structured conversation moves BICS, so it needs enough sessions too.",
        explanation: "Scaffolds such as pre-taught vocabulary and sentence frames build CALP quickest, while structured conversation keeps BICS strong — support both registers, not just one.",
        params: {
          metrics: [
            { id: "calp", label: "Academic Language (CALP) Growth", unit: "pts", decimals: 0, gaugeMax: 100, bias: 30, weights: { vocab: 4, scaffolds: 3 } },
            { id: "bics", label: "Conversational Language (BICS)", unit: "pts", decimals: 0, gaugeMax: 100, bias: 50, weights: { conversation: 2 } }
          ]
        },
        controls: [
          { id: "vocab", label: "Academic vocabulary routines", min: 0, max: 10, step: 1, initial: 2 },
          { id: "scaffolds", label: "Language scaffolds (frames, visuals)", min: 0, max: 10, step: 1, initial: 1 },
          { id: "conversation", label: "Structured conversation sessions", min: 0, max: 10, step: 1, initial: 2 }
        ],
        check: {
          calp: { min: 58 },
          bics: { min: 60 }
        },
        solution: { vocab: 5, scaffolds: 4, conversation: 5 }
      }
    ]
  }
]);
