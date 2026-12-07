// ed-studies-2 — "Curriculum & Learning Lab" (tier 2): 4 Reno-day interactive mini-game sessions.
export default Object.freeze([
  {
    courseId: "ed-studies-2",
    session: 1,
    title: "Backward Design: Outcomes First",
    skill: "Sequence curriculum design as desired outcomes, then assessment evidence, then instruction (backward design).",
    brief: "In this lab you plan a short unit the way curriculum designers do: start from the results you want students to achieve, decide what evidence would prove they achieved them, and only then choose readings, activities, and instruction. You will order the three stages, sort design moves into the right stage, and label a design-flow diagram.",
    source: "Wiggins, G. & McTighe, J., Understanding by Design, 2nd ed., ASCD, 2005, ch. 1-3 (backward design stages)",
    steps: [
      {
        type: "quiz",
        prompt: "A teacher plans a unit using backward design. What gets decided FIRST?",
        choices: [
          "The daily lesson activities and worksheets",
          "The desired learning outcomes students must reach",
          "The textbook chapters to cover",
          "The final exam questions"
        ],
        answer: 1,
        hint: "Backward design starts at the destination, not at the activities — think about what transfer you want students to show.",
        explanation: "Backward design (Wiggins & McTighe) begins with Stage 1: identify desired results — the knowledge, skills, and transfer goals — before any planning of instruction."
      },
      {
        type: "sort",
        prompt: "Sort each design move into the backward-design stage where it belongs.",
        buckets: [
          { id: "outcomes", label: "Stage 1 — Desired outcomes" },
          { id: "evidence", label: "Stage 2 — Assessment evidence" },
          { id: "instruction", label: "Stage 3 — Instruction" }
        ],
        items: [
          { id: "i1", text: "Define what students should understand, know, and be able to do", bucket: "outcomes" },
          { id: "i2", text: "Decide what performance or product would prove understanding", bucket: "evidence" },
          { id: "i3", text: "Plan lessons, readings, and activities that lead to the evidence", bucket: "instruction" },
          { id: "i4", text: "Check that every assessment maps back to an outcome", bucket: "evidence" },
          { id: "i5", text: "Choose the textbook chapters and worksheets to cover", bucket: "instruction" }
        ],
        hint: "Ask of each move: is it a goal, proof of the goal, or a means toward the goal?",
        explanation: "Stage 1 sets outcomes, Stage 2 defines acceptable evidence (rubrics, performances), and Stage 3 plans instruction — the reverse of the usual habit of starting with content coverage."
      },
      {
        type: "diagram",
        prompt: "Label each box in this design-flow diagram with the correct backward-design stage, and label the loop with its purpose.",
        hint: "Follow the arrows: the flow runs from the destination toward the teaching, and the bottom loop keeps the three stages in line.",
        explanation: "The boxes run outcomes, then evidence, then instruction, and the feedback loop returns to outcomes so assessments and teaching stay aligned with the goals.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "rect", x: 40, y: 90, width: 70, height: 40, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 75, y: 78, text: "A", fill: "#94a3b8", fontSize: 13, textAnchor: "middle" },
            { tag: "line", x1: 110, y1: 110, x2: 140, y2: 110, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "140,105 148,110 140,115", fill: "#64748b" },
            { tag: "rect", x: 145, y: 90, width: 70, height: 40, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 180, y: 78, text: "B", fill: "#94a3b8", fontSize: 13, textAnchor: "middle" },
            { tag: "line", x1: 215, y1: 110, x2: 245, y2: 110, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "245,105 253,110 245,115", fill: "#64748b" },
            { tag: "rect", x: 250, y: 90, width: 70, height: 40, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 285, y: 78, text: "C", fill: "#94a3b8", fontSize: 13, textAnchor: "middle" },
            { tag: "path", d: "M 285 132 L 285 178 L 75 178 L 75 132", fill: "none", stroke: "#f472b6", strokeWidth: 2, strokeDasharray: "5 4" },
            { tag: "polygon", points: "75,124 70,132 80,132", fill: "#f472b6" }
          ]
        },
        hotspots: [
          { id: "h1", label: "Desired outcomes", x: 75, y: 110 },
          { id: "h2", label: "Assessment evidence", x: 180, y: 110 },
          { id: "h3", label: "Instruction & activities", x: 285, y: 110 },
          { id: "h4", label: "Alignment check loop", x: 180, y: 178 }
        ]
      }
    ]
  },
  {
    courseId: "ed-studies-2",
    session: 2,
    title: "Formative vs. Summative Assessment",
    skill: "Distinguish formative from summative assessment and set course-grade weights that sum to 100%.",
    brief: "Assessment comes in two flavors: formative checks that steer teaching while a unit is still underway, and summative judgments that certify what a student learned at the end. You will tell the two apart in real classroom examples, weight a course grade so the final exam lands in a required band, and sort classroom assessments by purpose.",
    source: "Black, P. & Wiliam, D., 'Assessment and Classroom Learning', Assessment in Education 5(1), 1998; Brookhart, S. M., How to Create and Use Rubrics for Formative Assessment and Grading, ASCD, 2013",
    steps: [
      {
        type: "quiz",
        prompt: "A teacher gives a five-question exit ticket every Friday and reteaches whatever most students missed on Monday. This is an example of...",
        choices: [
          "Summative assessment",
          "Formative assessment",
          "Standardized testing",
          "A final rubric score"
        ],
        answer: 1,
        hint: "The ticket's purpose is to adjust Monday's lesson, not to assign a grade.",
        explanation: "Formative assessment happens during learning to monitor progress and adjust instruction; summative assessment evaluates achievement after instruction, typically for a grade."
      },
      {
        type: "sim",
        prompt: "You are weighting a course grade out of 100%. Set each component's weight so the Final Exam counts for 30-40% and all weights sum to exactly 100%.",
        formula: "budget",
        goalText: "Set the four weights so they total exactly 100% and the Final Exam share lands between 30% and 40%.",
        params: {
          totalBudget: 100,
          unit: "%",
          categories: [
            { id: "final", label: "Final Exam" },
            { id: "midterm", label: "Midterm" },
            { id: "homework", label: "Homework" },
            { id: "participation", label: "Participation" }
          ]
        },
        controls: [
          { id: "final", label: "Final exam weight (%)", min: 0, max: 60, step: 5, initial: 0 },
          { id: "midterm", label: "Midterm weight (%)", min: 0, max: 40, step: 5, initial: 20 },
          { id: "homework", label: "Homework weight (%)", min: 0, max: 60, step: 5, initial: 60 },
          { id: "participation", label: "Participation weight (%)", min: 0, max: 30, step: 5, initial: 20 }
        ],
        check: { pct_final: { min: 30, max: 40 }, remaining: { min: 0, max: 0 } },
        solution: { final: 35, midterm: 25, homework: 25, participation: 15 },
        hint: "The four sliders must add to exactly 100; give the final exam roughly a third and split the rest sensibly across the other three.",
        explanation: "Grade weights are percentages of the course grade: the final exam must be 30-40% here, and the weights must sum to exactly 100%, leaving a 0% remaining balance. Weighting decides how much each summative score counts."
      },
      {
        type: "sort",
        prompt: "Sort each classroom assessment into Formative or Summative.",
        buckets: [
          { id: "formative", label: "Formative (during learning)" },
          { id: "summative", label: "Summative (after learning)" }
        ],
        items: [
          { id: "a1", text: "Exit ticket used to plan the next day's lesson", bucket: "formative" },
          { id: "a2", text: "Midterm exam graded for the course grade", bucket: "summative" },
          { id: "a3", text: "Peer review of a draft essay", bucket: "formative" },
          { id: "a4", text: "Final portfolio submitted at the end of term", bucket: "summative" },
          { id: "a5", text: "In-class think-pair-share discussion", bucket: "formative" },
          { id: "a6", text: "State standardized test at the end of the year", bucket: "summative" }
        ],
        hint: "Ask: is this used to adjust teaching while learning is happening, or to judge achievement afterward?",
        explanation: "Formative checks (exit tickets, peer review, discussions) guide instruction in the moment; summative assessments (midterms, finals, standardized tests) certify end-of-unit achievement."
      }
    ]
  },
  {
    courseId: "ed-studies-2",
    session: 3,
    title: "Universal Design for Learning (UDL)",
    skill: "Apply the three UDL principles — engagement, representation, action & expression — to lesson design choices.",
    brief: "Universal Design for Learning starts from the idea that learners differ, so lessons should offer multiple ways to engage, to take in information, and to show what they know. You will name the three UDL principles, sort design choices into the principle they serve, and label the UDL diagram.",
    source: "CAST, Universal Design for Learning Guidelines v3.0, udlguidelines.cast.org (2024)",
    steps: [
      {
        type: "quiz",
        prompt: "The three principles of Universal Design for Learning (CAST) are multiple means of...",
        choices: [
          "Engagement, Representation, and Action & Expression",
          "Memorization, Testing, and Grading",
          "Lectures, Homework, and Exams",
          "Goals, Standards, and Benchmarks"
        ],
        answer: 0,
        hint: "Think about the why, the what, and the how of learning.",
        explanation: "CAST's UDL Guidelines name three principles: Engagement (the why), Representation (the what), and Action & Expression (the how) — each delivered through multiple options, not one."
      },
      {
        type: "sort",
        prompt: "Sort each lesson-design choice into the UDL principle it serves.",
        buckets: [
          { id: "engagement", label: "Engagement (the why)" },
          { id: "representation", label: "Representation (the what)" },
          { id: "action", label: "Action & Expression (the how)" }
        ],
        items: [
          { id: "u1", text: "Letting students choose a project topic tied to their own interests", bucket: "engagement" },
          { id: "u2", text: "Providing captions and transcripts for videos", bucket: "representation" },
          { id: "u3", text: "Letting students show learning through a video instead of an essay", bucket: "action" },
          { id: "u4", text: "Explaining why the material matters to their lives", bucket: "engagement" },
          { id: "u5", text: "Offering text in audio, large print, or summarized forms", bucket: "representation" },
          { id: "u6", text: "Allowing speech-to-text or a keyboard for written responses", bucket: "action" }
        ],
        hint: "Engagement is about motivation (why), representation about how content is presented (what), action & expression about how students respond (how).",
        explanation: "Each UDL principle offers multiple options: choice and relevance for engagement, varied formats for representation, and varied tools and ways to demonstrate learning for action & expression."
      },
      {
        type: "diagram",
        prompt: "Label each circle of this UDL diagram with the principle it represents.",
        hint: "One circle is about motivation, one about how content is presented, and one about how students show what they know.",
        explanation: "The three UDL principles are Engagement (why of learning), Representation (what of learning), and Action & Expression (how of learning), arranged so every learner gets a way in, a way through, and a way to show it.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 150, y1: 70, x2: 210, y2: 70, stroke: "#64748b", strokeWidth: 1, strokeDasharray: "4 4" },
            { tag: "line", x1: 135, y1: 95, x2: 165, y2: 135, stroke: "#64748b", strokeWidth: 1, strokeDasharray: "4 4" },
            { tag: "line", x1: 225, y1: 95, x2: 195, y2: 135, stroke: "#64748b", strokeWidth: 1, strokeDasharray: "4 4" },
            { tag: "circle", cx: 120, cy: 70, r: 30, fill: "none", stroke: "#f472b6", strokeWidth: 2 },
            { tag: "text", x: 120, y: 32, text: "A", fill: "#94a3b8", fontSize: 13, textAnchor: "middle" },
            { tag: "circle", cx: 240, cy: 70, r: 30, fill: "none", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 240, y: 32, text: "B", fill: "#94a3b8", fontSize: 13, textAnchor: "middle" },
            { tag: "circle", cx: 180, cy: 160, r: 30, fill: "none", stroke: "#fbbf24", strokeWidth: 2 },
            { tag: "text", x: 180, y: 208, text: "C", fill: "#94a3b8", fontSize: 13, textAnchor: "middle" }
          ]
        },
        hotspots: [
          { id: "u", label: "Engagement — the WHY of learning", x: 120, y: 70 },
          { id: "r", label: "Representation — the WHAT of learning", x: 240, y: 70 },
          { id: "a", label: "Action & Expression — the HOW of learning", x: 180, y: 160 }
        ],
        distractors: ["One-size-fits-all lesson"]
      }
    ]
  },
  {
    courseId: "ed-studies-2",
    session: 4,
    title: "Retrieval, Spacing & Interleaving",
    skill: "Use evidence-backed study strategies — retrieval practice, spacing, interleaving — instead of re-reading and cramming.",
    brief: "Effective studying is not just time on task: the strongest evidence-backed habits are retrieval practice (testing yourself), spacing study over time, and interleaving topics instead of blocking them. You will identify these strategies, separate them from popular myths, and model the forgetting curve that spaced review defeats.",
    source: "Dunlosky, J. et al., 'Improving Students' Learning With Effective Learning Techniques', Psychological Science in the Public Interest 14(1), 2013",
    steps: [
      {
        type: "quiz",
        prompt: "Which study activity is retrieval practice?",
        choices: [
          "Re-reading your highlighted notes",
          "Closing the book and writing down everything you remember",
          "Copying the textbook into a notebook",
          "Listening to the lecture recording again"
        ],
        answer: 1,
        hint: "Retrieval means pulling the answer out of your own memory, not looking at it again.",
        explanation: "Retrieval practice — self-testing with flashcards or closed-book recall — strengthens memory far more than re-reading, because each successful recall makes the memory easier to retrieve later (Dunlosky et al., 2013)."
      },
      {
        type: "sim",
        prompt: "A simplified forgetting-curve model (illustrative) halves retention every half-life without review. Set the elapsed half-lives so retained memory falls to 13% or less — then imagine what spaced review does to that curve.",
        formula: "decay",
        goalText: "Advance the forgetting curve until retained memory is at most 13% (three half-lives leave 12.5%).",
        params: { initial: 100, halfLife: 1, unit: "%", parentLabel: "Retention (%)", daughterLabel: "Forgotten (%)" },
        controls: [
          { id: "halfLives", label: "Half-lives elapsed", min: 0, max: 6, step: 0.5, initial: 0 }
        ],
        check: { remaining: { max: 13 } },
        solution: { halfLives: 3 },
        hint: "Each half-life multiplies what remains by 0.5; work out how many halvings take 100% down past 13%.",
        explanation: "In this simplified model retention follows N = N0·(1/2)^(t/T½): three half-lives leave 100%·0.5³ = 12.5%. Each spaced retrieval restores retention and slows the next decline, which is why distributed practice beats cramming."
      },
      {
        type: "sort",
        prompt: "Sort each study habit into evidence-based or weak-but-popular.",
        buckets: [
          { id: "strong", label: "Evidence-based strategy" },
          { id: "weak", label: "Common but weak strategy" }
        ],
        items: [
          { id: "s1", text: "Self-testing with flashcards (retrieval practice)", bucket: "strong" },
          { id: "s2", text: "Spreading study sessions across the week (spacing)", bucket: "strong" },
          { id: "s3", text: "Mixing several topics in one practice session (interleaving)", bucket: "strong" },
          { id: "s4", text: "Re-reading highlighted text until it feels familiar", bucket: "weak" },
          { id: "s5", text: "Cramming everything the night before the exam", bucket: "weak" },
          { id: "s6", text: "One long blocked session on a single topic", bucket: "weak" }
        ],
        hint: "Familiarity from re-reading is not the same as being able to retrieve the answer cold.",
        explanation: "Dunlosky et al. (2013) rate practice testing and distributed practice high utility and interleaving moderate utility; re-reading and highlighting rate low, and massed cramming feels productive but fades fast."
      }
    ]
  }
]);
