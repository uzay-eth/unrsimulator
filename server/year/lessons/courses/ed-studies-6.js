// Course ed-studies-6 "EDU 415 · Assessment Design & Inclusive Pedagogy" (Education, Silver Core CO10).
// Four inclusive assessment mini-lessons: rubrics & grading, IEP/504 supports, MTSS & progress monitoring, fair items & feedback.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#132842';
const CYAN = '#38bdf8';
const AMBER = '#f5b942';
const MINT = '#34d399';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'ed-studies-6',
    session: 1,
    title: 'Analytic vs. Holistic Rubrics & Criterion-Referenced Grading',
    skill: 'Choose between analytic and holistic rubrics, align rubric weights to learning outcomes, and apply criterion-referenced grading.',
    brief: 'Rubrics make expectations transparent and boost inter-rater consistency. An analytic rubric scores separate dimensions (such as evidence, reasoning, and clarity) to give diagnostic feedback, whereas a holistic rubric assigns one overall level for fast global judgment. In criterion-referenced grading, every student is measured against clear proficiency standards rather than ranked against peers on a forced bell curve (norm-referenced grading). Weighting criteria carefully ensures surface polish does not outweigh deep conceptual mastery.',
    source: 'Brookhart, How to Create and Use Rubrics for Formative Assessment and Grading (ASCD); U.S. Dept. of Education & OpenStax-aligned Educational Assessment OER (LibreTexts).',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each grading practice into Criterion-referenced (measured against explicit standards) or Norm-referenced (ranked against peers).',
        buckets: [
          { id: 'crit', label: 'Criterion-referenced' },
          { id: 'norm', label: 'Norm-referenced' },
        ],
        items: [
          { id: 'c1', text: 'Every student who meets all four proficiency indicators earns full mastery credit', bucket: 'crit' },
          { id: 'c2', text: 'A clinical skills checklist requiring 100% accuracy on sterile hand hygiene', bucket: 'crit' },
          { id: 'c3', text: 'Scoring an essay against published descriptors for thesis, evidence, and logic', bucket: 'crit' },
          { id: 'n1', text: 'Capping A grades at the top 15% of the class regardless of raw scores', bucket: 'norm' },
          { id: 'n2', text: 'Reporting only that a student scored at the 72nd percentile nationally', bucket: 'norm' },
          { id: 'n3', text: 'Shifting grade cutoffs upward solely because this semester\'s class scored higher', bucket: 'norm' },
        ],
        hint: 'Ask whether a student\'s grade depends on meeting a defined standard or on outscoring classmates.',
        explanation: 'Criterion-referenced grading evaluates performance against fixed learning targets—if everyone masters the skill, everyone can succeed. Norm-referenced approaches rank learners relative to a peer group, which can discourage collaboration and mask what students actually know.',
      },
      {
        type: 'quiz',
        prompt: 'An 8th-grade history teacher assigns a multi-draft source-analysis essay and wants students to see specifically whether they need to revise their claim, primary-source citations, or organization. Which rubric fits best?',
        choices: [
          'A single holistic 1–4 score with no separate criteria',
          'An analytic rubric with distinct weighted rows and observable descriptors for each skill',
          'A norm-referenced rank order posted from highest to lowest',
          'A participation checkmark awarding full points for turning in any draft',
        ],
        answer: 1,
        hint: 'Which rubric format breaks performance into separate traits so students know exactly where to revise?',
        explanation: 'An analytic rubric separates claim, source evidence, and organization into distinct scored rows with concrete descriptors. Students immediately see strengths and targeted revision priorities, whereas a holistic score compresses everything into one number.',
      },
      {
        type: 'sim',
        prompt: 'Design a 100-point analytic rubric for a science argument lab report. Allocate all 100 points so Claim & Evidence and Scientific Reasoning each carry at least 30% of the score, while Formatting & Mechanics stays at or below 15%.',
        goalText: 'Allocate 100 pts total (0 remaining): Evidence >= 30%, Reasoning >= 30%, Mechanics <= 15%.',
        formula: 'budget',
        params: {
          totalBudget: 100,
          unit: 'pts',
          categories: [
            { id: 'evidence', label: 'Claim & Evidence' },
            { id: 'reasoning', label: 'Scientific Reasoning' },
            { id: 'organization', label: 'Structure & Clarity' },
            { id: 'mechanics', label: 'Formatting & Mechanics' },
          ],
        },
        controls: [
          { id: 'evidence', label: 'Claim & Evidence (pts)', min: 10, max: 50, step: 5, initial: 15 },
          { id: 'reasoning', label: 'Scientific Reasoning (pts)', min: 10, max: 50, step: 5, initial: 15 },
          { id: 'organization', label: 'Structure & Clarity (pts)', min: 10, max: 35, step: 5, initial: 20 },
          { id: 'mechanics', label: 'Formatting & Mechanics (pts)', min: 5, max: 50, step: 5, initial: 50 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_evidence: { min: 30 },
          pct_reasoning: { min: 30 },
          pct_mechanics: { max: 15 },
        },
        solution: { evidence: 35, reasoning: 35, organization: 20, mechanics: 10 },
        hint: 'Currently half the grade comes from formatting! Shift points from Mechanics into Claim & Evidence and Scientific Reasoning while keeping total = 100.',
        explanation: 'Weighting Claim & Evidence (35 pts) and Scientific Reasoning (35 pts) alongside Structure (20 pts) and Mechanics (10 pts) aligns the grade with scientific thinking. When surface formatting dominates a rubric, grades reflect neatness rather than mastery of science standards.',
      },
    ],
  },
  {
    courseId: 'ed-studies-6',
    session: 2,
    title: 'IEP & Section 504: Accommodations vs. Modifications',
    skill: 'Distinguish accommodations from modifications, compare IEP and Section 504 eligibility, and apply Least Restrictive Environment principles.',
    brief: 'Federal disability laws protect inclusive access in public schools. Under IDEA, an Individualized Education Program (IEP) provides specialized instruction and measurable goals for eligible students with disabilities; under Section 504 of the Rehabilitation Act, a 504 plan ensures equal access through accommodations even when specialized instruction is not needed. Accommodations change HOW a student accesses material or demonstrates learning while keeping the grade-level standard intact; modifications alter WHAT standard is expected. Both laws prioritize the Least Restrictive Environment (LRE).',
    source: 'U.S. Department of Education, Office of Special Education Programs (IDEA Statute & Regulations, 34 CFR §300.114 LRE) and Office for Civil Rights, "Protecting Students With Disabilities" (Section 504).',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each classroom support into Accommodation (preserves the grade-level standard) or Modification (alters the learning standard).',
        buckets: [
          { id: 'accomm', label: 'Accommodation (same standard)' },
          { id: 'mod', label: 'Modification (altered standard)' },
        ],
        items: [
          { id: 'a1', text: 'Providing 50% extended time on a grade-level algebra exam', bucket: 'accomm' },
          { id: 'a2', text: 'Offering a screen reader for a student with dyslexia during a science test', bucket: 'accomm' },
          { id: 'a3', text: 'Allowing speech-to-text dictation for a student with fine-motor impairment', bucket: 'accomm' },
          { id: 'm1', text: 'Replacing 8th-grade linear equations with 4th-grade addition facts on the exam', bucket: 'mod' },
          { id: 'm2', text: 'Exempting a student from writing an evidence paragraph required by the core standard', bucket: 'mod' },
          { id: 'm3', text: 'Grading a student on 5 vocabulary definitions instead of the unit\'s 20-term standard', bucket: 'mod' },
        ],
        hint: 'Ask: is the student still demonstrating the exact same target standard in an accessible way, or has the target expectation itself been reduced?',
        explanation: 'Extended time, screen readers, and speech-to-text remove access barriers without lowering academic rigor—they are accommodations. Changing the grade-level content or dropping required standard components alters what is measured, making it a modification.',
      },
      {
        type: 'quiz',
        prompt: 'A 10th-grade student with Type 1 diabetes earns strong grades in general education without needing specialized instruction, but requires blood-glucose check breaks and excused nurse visits during timed exams. Which legal plan is most appropriate?',
        choices: [
          'A Section 504 plan providing health and testing accommodations',
          'Placement in a separate special-education classroom under an IEP',
          'Informal verbal agreements only, because diabetes is not covered by federal law',
          'Grade-level curriculum modifications lowering the exam standards',
        ],
        answer: 0,
        hint: 'Does the student need specialized academic instruction (IDEA/IEP), or equal access and health-related accommodations (Section 504)?',
        explanation: 'Section 504 protects students with physical or mental impairments that substantially limit a major life activity (including endocrine function) who need accommodations for equal access without requiring IDEA specialized instruction.',
      },
      {
        type: 'quiz',
        prompt: 'What does IDEA\'s Least Restrictive Environment (LRE) mandate require IEP teams to consider first?',
        choices: [
          'Every student with an IEP must be placed in a general education room with zero additional support',
          'Students with disabilities should be educated with nondisabled peers to the maximum extent appropriate, using supplementary aids and services before more separate placements',
          'Students with reading disabilities must automatically attend a separate resource school',
          'Teachers decide classroom placement unilaterally without parent input',
        ],
        answer: 1,
        hint: 'LRE is a presumption in favor of inclusion with supports—not abandonment without supports, and not automatic segregation.',
        explanation: 'Under IDEA, removal from the general education classroom occurs only when the nature or severity of the disability prevents satisfactory education even with supplementary aids and services. Placement is an individualized IEP team decision including parents.',
      },
    ],
  },
  {
    courseId: 'ed-studies-6',
    session: 3,
    title: 'Multi-Tiered Systems of Support & Progress Monitoring',
    skill: 'Map the three MTSS tiers, select data-driven tier supports, and balance targeted intervention intensity with Tier 1 core access.',
    brief: 'Multi-Tiered Systems of Support (MTSS) organize academic and behavioral instruction into three preventative layers guided by universal screening and ongoing progress monitoring. Tier 1 delivers high-quality universal core instruction expected to meet roughly 80% of learners. Tier 2 adds targeted small-group supplemental practice (~15%) without replacing Tier 1. Tier 3 provides intensive, individualized intervention (~5%) with frequent weekly data checks to decide whether to fade, continue, or intensify support.',
    source: 'Center on Multi-Tiered System of Supports (AIR, mtss4success.org), "Essential Components of MTSS"; National Center on Intensive Intervention (intensiveintervention.org).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This diagram outlines the three preventative tiers and data backbone of MTSS. Match each numbered marker to its MTSS component.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 16, text: 'Multi-Tiered System of Supports (MTSS)', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // 3-tier pyramid centered around x=132
            { tag: 'polygon', points: '132,34 94,84 170,84', fill: '#7f1d1d', stroke: ROSE, strokeWidth: 2 },
            { tag: 'polygon', points: '90,88 58,136 206,136 174,88', fill: '#78350f', stroke: AMBER, strokeWidth: 2 },
            { tag: 'polygon', points: '54,140 26,188 238,188 210,140', fill: '#14532d', stroke: MINT, strokeWidth: 2 },
            // side data-monitoring panel on right
            { tag: 'rect', x: 254, y: 46, width: 84, height: 140, rx: 8, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polyline', points: '266,144 282,126 298,130 314,104 328,90', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            { tag: 'line', x1: 266, y1: 148, x2: 328, y2: 148, stroke: MUTED, strokeWidth: 1.5 },
            // bottom labels well below hotspots
            { tag: 'text', x: 132, y: 208, text: 'Instructional support tiers', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 296, y: 208, text: 'Data loop', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'tier3', label: 'Tier 3: Intensive individualized (~5%)', x: 132, y: 66 },
          { id: 'tier2', label: 'Tier 2: Targeted small-group (~15%)', x: 132, y: 112 },
          { id: 'tier1', label: 'Tier 1: Universal core (~80%)', x: 132, y: 164 },
          { id: 'data', label: 'Screening & progress monitoring', x: 296, y: 116 },
        ],
        distractors: ['Automatic grade retention', 'Norm-referenced grading curve'],
        hint: 'The widest green base supports all students universally, the amber middle adds small-group support, the red apex is intensive individualized care, and the right chart tracks student growth.',
        explanation: 'MTSS layers universal Tier 1 instruction (~80% of learners), targeted Tier 2 small groups (~15%), and intensive individualized Tier 3 intervention (~5%), all steered by universal screening and progress-monitoring trend lines.',
      },
      {
        type: 'sort',
        prompt: 'Sort each school action into Tier 1 (Universal), Tier 2 (Targeted), or Tier 3 (Intensive) within an MTSS framework.',
        buckets: [
          { id: 't1', label: 'Tier 1 (Universal)' },
          { id: 't2', label: 'Tier 2 (Targeted)' },
          { id: 't3', label: 'Tier 3 (Intensive)' },
        ],
        items: [
          { id: 'a1', text: 'Research-based core math instruction delivered to every student daily', bucket: 't1' },
          { id: 'a2', text: 'Fall, winter, and spring universal reading screening across the whole grade', bucket: 't1' },
          { id: 'b1', text: 'A 4-student phonics group meeting 30 minutes, 3 times/week, with biweekly checks', bucket: 't2' },
          { id: 'b2', text: 'Check-In/Check-Out daily mentor goal card for a student with mild off-task habits', bucket: 't2' },
          { id: 'c1', text: 'Daily 1-on-1 diagnostic reading remediation adjusted weekly by a specialist', bucket: 't3' },
          { id: 'c2', text: 'Individualized functional behavior support plan reviewed weekly by a team', bucket: 't3' },
        ],
        hint: 'Compare scale and frequency: whole-class/all students (Tier 1), small-group supplemental (Tier 2), or 1-on-1 intensive individualized (Tier 3).',
        explanation: 'Tier 1 serves every learner proactively; Tier 2 adds structured small-group or standard-protocol supports; Tier 3 customizes intensive, frequent 1-on-1 intervention guided by weekly progress monitoring.',
      },
      {
        type: 'sim',
        prompt: 'A 3rd-grade student starts a 6-week Tier 2 cycle at 50 words correct per minute (WCPM). Each weekly small-group session adds +5 projected WCPM (30 min pull-out) and each structured fluency check-in adds +3 projected WCPM (5 min). Reach at least 74 WCPM while keeping weekly pull-out time at or below 140 minutes so core Tier 1 stays intact.',
        goalText: 'Reach Projected Fluency >= 74 WCPM with Weekly Pull-Out Time <= 140 min.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'wcpm', label: 'Projected 6-Week Fluency', bias: 50, weights: { groupSessions: 5, checkIns: 3 }, unit: 'WCPM', decimals: 0, gaugeMax: 100 },
            { id: 'pullOut', label: 'Weekly Pull-Out Load', bias: 0, weights: { groupSessions: 30, checkIns: 5 }, unit: 'min', decimals: 0, gaugeMax: 200 },
          ],
        },
        controls: [
          { id: 'groupSessions', label: 'Tier 2 small-group sessions/wk', min: 0, max: 5, step: 1, initial: 1 },
          { id: 'checkIns', label: 'Structured fluency check-ins/wk', min: 0, max: 5, step: 1, initial: 1 },
        ],
        check: {
          wcpm: { min: 74 },
          pullOut: { max: 140 },
        },
        solution: { groupSessions: 4, checkIns: 2 },
        hint: '5 group sessions alone would take 150 minutes (over the 140-minute cap). Try 4 small-group sessions plus enough brief check-ins to cross 74 WCPM.',
        explanation: 'Four Tier 2 small-group sessions plus two 5-minute fluency check-ins yield 50 + 20 + 6 = 76 WCPM in 130 minutes/week—hitting the growth aimline without pulling the learner out of core Tier 1 instruction.',
      },
    ],
  },
  {
    courseId: 'ed-studies-6',
    session: 4,
    title: 'Fair Assessment Items & Mastery-Based Feedback',
    skill: 'Eliminate construct-irrelevant barriers from test items and design actionable feedback and reassessment policies.',
    brief: 'A fair assessment measures the intended learning construct rather than unrelated obstacles (construct-irrelevant variance), such as obscure cultural idioms, needlessly convoluted wording on a math item, or tricky double negatives. Effective feedback is timely, tied to rubric criteria, and names a concrete next step—unlike a bare score or peer rank. Structured retakes paired with error analysis turn assessments into engines of mastery rather than one-shot sorting events.',
    source: 'AERA, APA & NCME, Standards for Educational and Psychological Testing (ch. 3 Fairness); Hattie & Timperley (2007), "The Power of Feedback", Review of Educational Research.',
    steps: [
      {
        type: 'sort',
        prompt: 'For a 6th-grade fractions unit exam, sort each item feature into Construct-relevant (validly tests fractions) or Construct-irrelevant barrier (distorts scores).',
        buckets: [
          { id: 'rel', label: 'Construct-relevant' },
          { id: 'bar', label: 'Construct-irrelevant barrier' },
        ],
        items: [
          { id: 'r1', text: 'Asking students to compare 3/4 and 5/8 using a number line or common denominator', bucket: 'rel' },
          { id: 'r2', text: 'Requiring students to explain why 2/3 equals 4/6 in plain words or diagrams', bucket: 'rel' },
          { id: 'r3', text: 'Using a clear recipe scaling problem with familiar measuring cups', bucket: 'rel' },
          { id: 'b1', text: 'Burying the fraction question inside a dense 11th-grade reading passage', bucket: 'bar' },
          { id: 'b2', text: 'Writing a double-negative stem: "Which fraction is NOT unequal to 1/2?"', bucket: 'bar' },
          { id: 'b3', text: 'Assuming knowledge of niche polo rules to interpret a word problem', bucket: 'bar' },
        ],
        hint: 'Ask: could a student who genuinely understands fractions still miss this item for an unrelated reading, cultural, or trick-wording reason?',
        explanation: 'Clear fraction tasks and visual explanations directly sample the target skill. Overly complex reading levels, double negatives, and unfamiliar cultural trivia introduce construct-irrelevant variance that depresses scores for capable learners.',
      },
      {
        type: 'quiz',
        prompt: 'Which teacher comment on a draft lab conclusion best exemplifies high-impact mastery-based feedback?',
        choices: [
          '"78% — B-. Good effort overall!"',
          '"You ranked 14th in the class; try studying harder before Friday."',
          '"Your claim matches the temperature graph, but cite two exact data points from Table 2 before revising the final paragraph."',
          '"Nice job! You are a natural scientist."',
        ],
        answer: 2,
        hint: 'Hattie & Timperley emphasize answering three questions: Where am I going? How am I doing? Where to next?',
        explanation: 'Specific, criterion-linked feedback identifies what already meets the standard (aligned claim) and gives a concrete revision action (citing two data points). Bare grades, class rankings, and generic ability praise do not tell learners how to improve.',
      },
      {
        type: 'quiz',
        prompt: 'A teacher wants to adopt mastery-based retakes without encouraging students to skip studying the first time. Which policy is strongest?',
        choices: [
          'Hand back the identical quiz and let students copy corrected answers for full credit immediately',
          'Require a brief error-analysis reflection and targeted practice before taking a parallel version of the assessment',
          'Allow retakes only for students who already scored above 85%',
          'Average the first and second scores while banning any extra review between attempts',
        ],
        answer: 1,
        hint: 'How do you ensure a retake measures genuine new learning rather than rote recall of the old test key?',
        explanation: 'Requiring error analysis plus targeted practice ensures students actually close the learning gap, and using a parallel item set verifies transferable mastery rather than memorized answers from the first version.',
      },
    ],
  },
]);
