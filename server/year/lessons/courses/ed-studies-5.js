// Course ed-studies-5 "HDFS 201 · Human Development & Lifespan Learning" (Education / HDFS, Silver Core CO6).
// Four lifespan development mini-lessons: attachment & Piaget, adolescent brain & Erikson, self-regulation, Bronfenbrenner.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#132842';
const CYAN = '#38bdf8';
const AMBER = '#f5b942';
const MINT = '#34d399';
const ROSE = '#fb7185';
const PURPLE = '#a78bfa';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'ed-studies-5',
    session: 1,
    title: 'Early Attachment & Piaget\'s Cognitive Stages',
    skill: 'Match Piaget\'s four cognitive stages to key milestones and distinguish secure from insecure infant attachment patterns.',
    brief: 'Early relationships and thinking grow side by side. In Mary Ainsworth\'s Strange Situation, securely attached infants use a caregiver as a safe base to explore and are comforted on reunion, whereas insecure-avoidant and insecure-resistant patterns reflect inconsistent or unresponsive caregiving. Jean Piaget proposed four stages of cognitive development—sensorimotor (0–2), preoperational (2–7), concrete operational (7–11), and formal operational (11+)—marking shifts from object permanence to conservation and abstract hypothetical reasoning.',
    source: 'OpenStax, Lifespan Development (2024), ch. 4 (Infancy & Attachment) and ch. 5–7 (Piaget\'s Cognitive Development); OpenStax, Psychology 2e, ch. 9.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This staircase traces Piaget\'s four stages of cognitive development from birth into adolescence. Match each numbered marker to its stage.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 16, text: 'Piaget\'s Cognitive Development Staircase', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // 4 ascending stage blocks
            { tag: 'rect', x: 24, y: 146, width: 72, height: 42, rx: 6, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 104, y: 116, width: 72, height: 42, rx: 6, fill: '#1e3a5f', stroke: MINT, strokeWidth: 2 },
            { tag: 'rect', x: 184, y: 84, width: 72, height: 42, rx: 6, fill: '#1e3a5f', stroke: AMBER, strokeWidth: 2 },
            { tag: 'rect', x: 264, y: 50, width: 72, height: 42, rx: 6, fill: '#1e3a5f', stroke: PURPLE, strokeWidth: 2 },
            // arrows / connectors
            { tag: 'polyline', points: '96,154 104,142', fill: 'none', stroke: MUTED, strokeWidth: 2 },
            { tag: 'polyline', points: '176,124 184,110', fill: 'none', stroke: MUTED, strokeWidth: 2 },
            { tag: 'polyline', points: '256,92 264,76', fill: 'none', stroke: MUTED, strokeWidth: 2 },
            // age labels along bottom well clear of hotspots (>= 26 px)
            { tag: 'text', x: 60, y: 206, text: '0–2 yrs', fill: CYAN, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 140, y: 206, text: '2–7 yrs', fill: MINT, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 220, y: 206, text: '7–11 yrs', fill: AMBER, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 300, y: 206, text: '11+ yrs', fill: PURPLE, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'sensorimotor', label: 'Sensorimotor (object permanence)', x: 60, y: 166 },
          { id: 'preop', label: 'Preoperational (symbolic play)', x: 140, y: 136 },
          { id: 'concrete', label: 'Concrete operational (conservation)', x: 220, y: 104 },
          { id: 'formal', label: 'Formal operational (abstract logic)', x: 300, y: 70 },
        ],
        distractors: ['Secure attachment base', 'Postconventional morality'],
        hint: 'Follow the ages from left to right: infancy sensing and moving, early symbolic play, elementary logical conservation, and adolescent abstract reasoning.',
        explanation: 'Piaget ordered cognitive milestones from sensorimotor action and object permanence (0–2), to preoperational symbolic thought (2–7), to concrete operational conservation and reversibility (7–11), to formal operational hypothetical-deductive reasoning (11+).',
      },
      {
        type: 'sort',
        prompt: 'In Ainsworth\'s Strange Situation, sort each toddler reunion behavior into the attachment pattern it best illustrates.',
        buckets: [
          { id: 'secure', label: 'Secure attachment' },
          { id: 'avoidant', label: 'Insecure-avoidant' },
          { id: 'resistant', label: 'Insecure-resistant' },
        ],
        items: [
          { id: 's1', text: 'Explores toys freely while caregiver is present and checks back occasionally', bucket: 'secure' },
          { id: 's2', text: 'Cries briefly at separation, seeks contact on return, and calms quickly', bucket: 'secure' },
          { id: 'a1', text: 'Shows little visible distress when caregiver leaves the room', bucket: 'avoidant' },
          { id: 'a2', text: 'Turns away or ignores the caregiver upon reunion', bucket: 'avoidant' },
          { id: 'r1', text: 'Clings anxiously before separation and resists exploring nearby toys', bucket: 'resistant' },
          { id: 'r2', text: 'Runs to caregiver on return yet pushes away angrily and stays hard to soothe', bucket: 'resistant' },
        ],
        hint: 'Notice how the child uses the caregiver during exploration and how easily they accept comfort upon reunion.',
        explanation: 'Securely attached infants treat the caregiver as a reliable base and soothe smoothly upon reunion. Avoidant infants suppress bids for closeness, while resistant (ambivalent) infants show intense distress mixed with pushing away.',
      },
      {
        type: 'quiz',
        prompt: 'Water from a short, wide beaker is poured into a tall, narrow cylinder while a 4-year-old watches. The child insists the tall cylinder now holds more water. Which Piagetian concept explains this?',
        choices: [
          'Lack of object permanence in the sensorimotor stage',
          'Centration and lack of conservation in the preoperational stage',
          'Hypothetical-deductive error in the formal operational stage',
          'Failure of habituation in early infancy',
        ],
        answer: 1,
        hint: 'The child focuses on just one striking visual dimension (height) and ignores width.',
        explanation: 'Preoperational thinkers (ages ~2–7) show centration—locking onto one feature such as liquid height—and have not yet mastered conservation (recognizing that quantity stays unchanged despite a change in container shape).',
      },
    ],
  },
  {
    courseId: 'ed-studies-5',
    session: 2,
    title: 'Adolescent Brain Maturation & Erikson\'s Identity Stage',
    skill: 'Explain the dual-systems brain maturation gap in adolescence and classify Erikson and Marcia identity pathways.',
    brief: 'Adolescent brain development follows an asynchronous timeline: the limbic and reward networks mature rapidly around puberty, heightening sensitivity to emotion and peer approval, while prefrontal cortex circuits governing long-term planning and impulse control continue myelinating into the mid-20s. Psychosocially, Erik Erikson framed adolescence around Identity vs. Role Confusion; James Marcia extended this into four identity statuses based on active exploration and personal commitment.',
    source: 'OpenStax, Lifespan Development (2024), ch. 9–10 (Adolescent Brain & Psychosocial Identity); Steinberg (2008), "A Social Neuroscience Perspective on Adolescent Risk-Taking".',
    steps: [
      {
        type: 'diagram',
        prompt: 'This simplified lateral brain profile highlights four regions active in adolescent learning and decision-making. Match each numbered marker to its structure.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 16, text: 'Adolescent Brain Systems (Side View)', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // outer cerebral cortex silhouette (facing left: front on left, back on right)
            { tag: 'path', d: 'M86 140 C64 134 58 92 80 62 C108 32 184 26 244 46 C294 62 308 106 286 138 C264 156 226 154 202 152 C176 164 114 156 86 140 Z', fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            // prefrontal region highlight (front-left)
            { tag: 'path', d: 'M86 138 C66 132 62 94 82 64 C98 46 122 42 132 48 L128 144 C110 146 96 142 86 138 Z', fill: '#1e3a8a', opacity: 0.85 },
            // limbic center
            { tag: 'ellipse', cx: 184, cy: 104, rx: 32, ry: 22, fill: '#7f1d1d', stroke: ROSE, strokeWidth: 2 },
            // hippocampus curve below limbic
            { tag: 'path', d: 'M162 128 C178 144 214 142 228 122', fill: 'none', stroke: AMBER, strokeWidth: 5 },
            // cerebellum at lower rear (right)
            { tag: 'ellipse', cx: 266, cy: 164, rx: 30, ry: 18, fill: '#14532d', stroke: MINT, strokeWidth: 2 },
            // brainstem
            { tag: 'rect', x: 204, y: 152, width: 22, height: 40, rx: 6, fill: '#334155', stroke: MUTED, strokeWidth: 1.5 },
            // orientation cue at bottom corners clear of hotspots
            { tag: 'text', x: 56, y: 206, text: 'Front (anterior)', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 300, y: 206, text: 'Back (posterior)', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'pfc', label: 'Prefrontal cortex (planning & control)', x: 98, y: 94 },
          { id: 'limbic', label: 'Limbic system (emotion & peer reward)', x: 184, y: 100 },
          { id: 'hippo', label: 'Hippocampus (memory consolidation)', x: 196, y: 136 },
          { id: 'cerebellum', label: 'Cerebellum (motor & skill coordination)', x: 268, y: 164 },
        ],
        distractors: ['Spinal reflex arc', 'Retinal optic disc'],
        hint: 'The brain faces left: executive planning sits right behind the forehead, emotional reward deep in the center, memory just underneath it, and motor coordination tucked at the lower back.',
        explanation: 'In adolescence, deep limbic reward circuits surge ahead of the front-located prefrontal cortex, creating heightened emotional and peer responsiveness while executive regulation is still maturing. The hippocampus consolidates new learning, and the cerebellum refines coordinated skills.',
      },
      {
        type: 'quiz',
        prompt: 'In driving-simulator studies, 16-year-olds drive almost as cautiously as adults when alone, yet take far more yellow-light risks when two friends watch. What best explains this shift?',
        choices: [
          'Adolescents forget traffic laws whenever other people enter the room',
          'Peer presence amplifies reward-sensitive limbic activation faster than developing prefrontal control dampens it',
          'Visual acuity in the occipital cortex drops sharply around age 16',
          'Adults lack limbic systems and rely exclusively on reflexes',
        ],
        answer: 1,
        hint: 'Notice that teens already know the safe choice when calm and alone—what changes socially in the moment?',
        explanation: 'Under the dual-systems model, adolescents possess strong cool-cognition reasoning alone, but peer presence spikes socioemotional reward signaling in limbic circuits, outpacing still-maturing prefrontal inhibitory control.',
      },
      {
        type: 'sort',
        prompt: 'Sort each young adult vignette into Marcia\'s identity status: Moratorium (exploring), Achievement (explored + committed), or Diffusion (neither yet).',
        buckets: [
          { id: 'moratorium', label: 'Moratorium (active exploration)' },
          { id: 'achievement', label: 'Identity achievement' },
          { id: 'diffusion', label: 'Identity diffusion' },
        ],
        items: [
          { id: 'm1', text: 'Job-shadowing three healthcare fields this semester before picking a major', bucket: 'moratorium' },
          { id: 'm2', text: 'Questioning childhood political views and reading diverse perspectives', bucket: 'moratorium' },
          { id: 'a1', text: 'After comparing engineering and teaching via internships, commits to teaching math', bucket: 'achievement' },
          { id: 'a2', text: 'Articulates personal values refined through college debates and community work', bucket: 'achievement' },
          { id: 'd1', text: 'Avoids thinking about majors or career goals and shrugs off advising meetings', bucket: 'diffusion' },
          { id: 'd2', text: 'Drifts from one friend group\'s priorities to another without exploring own interests', bucket: 'diffusion' },
        ],
        hint: 'Check two axes: has the person actively explored alternatives, and have they made a grounded personal commitment?',
        explanation: 'Moratorium combines high exploration with an open commitment; achievement combines exploration followed by commitment; diffusion reflects low exploration and low commitment. (Committing without ever exploring is foreclosure.)',
      },
    ],
  },
  {
    courseId: 'ed-studies-5',
    session: 3,
    title: 'Sociocultural Learning, Self-Efficacy & Self-Regulation',
    skill: 'Differentiate core executive functions, identify Bandura\'s self-efficacy sources, and balance a self-regulated learning cycle.',
    brief: 'Learning across adolescence and adulthood relies on executive function—working memory, inhibitory control, and cognitive flexibility—and on metacognitive self-regulation. Albert Bandura showed that self-efficacy (belief in one\'s capacity to succeed on a specific task) grows most powerfully through authentic mastery experiences, alongside vicarious peer modeling and constructive encouragement. Barry Zimmerman modeled self-regulated learning as a three-phase loop: forethought (goal setting), performance (active strategy use), and self-reflection (evaluating errors to adapt next time).',
    source: 'OpenStax, Lifespan Development (2024), ch. 6 & ch. 10 (Executive Function & Metacognition); Bandura (1997), Self-Efficacy; Zimmerman (2002), "Becoming a Self-Regulated Learner".',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each classroom or study behavior into the core executive function it primarily engages.',
        buckets: [
          { id: 'wm', label: 'Working memory' },
          { id: 'inhib', label: 'Inhibitory control' },
          { id: 'flex', label: 'Cognitive flexibility' },
        ],
        items: [
          { id: 'w1', text: 'Holding a three-step lab procedure in mind while measuring reagents', bucket: 'wm' },
          { id: 'w2', text: 'Mentally carrying a remainder while solving a multi-digit math problem', bucket: 'wm' },
          { id: 'i1', text: 'Silencing phone notifications and resisting checking messages during a reading block', bucket: 'inhib' },
          { id: 'i2', text: 'Pausing to verify a trick question instead of circling the first familiar keyword', bucket: 'inhib' },
          { id: 'f1', text: 'Switching from an outline to a concept map when prose notes feel confusing', bucket: 'flex' },
          { id: 'f2', text: 'Re-examining a historical event from a second primary source\'s perspective', bucket: 'flex' },
        ],
        hint: 'Holding and updating info = working memory; pausing an impulse = inhibitory control; shifting strategies or viewpoints = cognitive flexibility.',
        explanation: 'Working memory keeps task information active in mind, inhibitory control filters distractions and impulsive replies, and cognitive flexibility lets learners pivot strategies or perspectives when conditions change.',
      },
      {
        type: 'quiz',
        prompt: 'According to Bandura\'s social cognitive theory, which experience builds durable academic self-efficacy most strongly?',
        choices: [
          'Hearing general praise like "You are naturally smart" without attempting hard problems',
          'Succeeding on a genuinely challenging task through effort and effective strategy (mastery experience)',
          'Comparing oneself favorably against classmates who received lower grades',
          'Avoiding difficult assignments to keep a spotless score record',
        ],
        answer: 1,
        hint: 'Which source gives the learner direct, undeniable personal evidence that their own actions can overcome difficulty?',
        explanation: 'Bandura identified mastery experiences—persisting through a real challenge and succeeding—as the strongest driver of self-efficacy. Vicarious modeling (seeing similar peers succeed) and specific feedback help, whereas empty praise or avoidance crumbles under new setbacks.',
      },
      {
        type: 'sim',
        prompt: 'Plan a 12-hour weekly self-regulated study cycle using Zimmerman\'s three phases. Allocate all 12 hours so Performance (active practice) takes 55–75% of the week while Forethought (planning) and Self-Reflection (error review) each get at least 15%.',
        goalText: 'Allocate 12 hrs total (0 remaining): Performance 55–75%, Forethought >= 15%, Reflection >= 15%.',
        formula: 'budget',
        params: {
          totalBudget: 12,
          unit: 'hrs',
          categories: [
            { id: 'forethought', label: 'Forethought & Planning' },
            { id: 'performance', label: 'Performance & Practice' },
            { id: 'reflection', label: 'Self-Reflection & Error Review' },
          ],
        },
        controls: [
          { id: 'forethought', label: 'Forethought & planning (hrs)', min: 0, max: 6, step: 0.5, initial: 0 },
          { id: 'performance', label: 'Active practice (hrs)', min: 0, max: 12, step: 0.5, initial: 12 },
          { id: 'reflection', label: 'Error review & reflection (hrs)', min: 0, max: 6, step: 0.5, initial: 0 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_performance: { min: 55, max: 75 },
          pct_forethought: { min: 15 },
          pct_reflection: { min: 15 },
        },
        solution: { forethought: 2, performance: 8, reflection: 2 },
        hint: '15% of 12 hours is 1.8 hours, so at least 2 hours each for planning and reflection leaves 8 hours (66.7%) for active practice.',
        explanation: 'Allocating 2 hrs to forethought (16.7%), 8 hrs to active performance (66.7%), and 2 hrs to reflection (16.7%) balances doing the work with setting clear goals and diagnosing mistakes. Putting all 12 hours into unexamined repetition skips the feedback loop that drives transfer.',
      },
    ],
  },
  {
    courseId: 'ed-studies-5',
    session: 4,
    title: 'Bronfenbrenner\'s Ecological Systems & Lifespan Resilience',
    skill: 'Map nested environmental influences in Bronfenbrenner\'s model and identify protective resilience factors across adulthood.',
    brief: 'Urie Bronfenbrenner argued that human development unfolds inside nested ecological layers: the microsystem (daily face-to-face settings like family and classes), mesosystem (links between microsystems, such as parent-teacher communication), exosystem (settings the learner does not enter directly, like a parent\'s workplace shift policy), macrosystem (cultural values, laws, and economy), and chronosystem (historical events and life transitions over time). Across adulthood, protective relationships and purpose foster resilience amid change.',
    source: 'OpenStax, Lifespan Development (2024), ch. 1 (Ecological Systems Theory) and ch. 14–16 (Adult Learning & Resilience); Bronfenbrenner (1979), The Ecology of Human Development.',
    steps: [
      {
        type: 'diagram',
        prompt: 'These concentric rings illustrate Bronfenbrenner\'s Ecological Systems around a developing learner at the center. Match each numbered ring or band to its system.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 15, text: 'Ecological Systems Model (Nested Layers)', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // chronosystem outer frame bar along bottom/outer arc
            { tag: 'rect', x: 24, y: 26, width: 312, height: 172, rx: 14, fill: '#0f2238', stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '5,4' },
            // 4 concentric ellipses centered at (180, 112)
            { tag: 'ellipse', cx: 180, cy: 112, rx: 138, ry: 78, fill: '#172554', stroke: PURPLE, strokeWidth: 2 },
            { tag: 'ellipse', cx: 180, cy: 112, rx: 106, ry: 60, fill: '#1e3a5f', stroke: AMBER, strokeWidth: 2 },
            { tag: 'ellipse', cx: 180, cy: 112, rx: 74, ry: 42, fill: '#164e63', stroke: MINT, strokeWidth: 2 },
            { tag: 'ellipse', cx: 180, cy: 112, rx: 42, ry: 24, fill: '#0c4a6e', stroke: CYAN, strokeWidth: 2 },
            // center dot representing the learner
            { tag: 'circle', cx: 180, cy: 112, r: 9, fill: ROSE },
            // bottom legend clear of hotspots
            { tag: 'text', x: 180, y: 213, text: 'Center dot = Individual learner', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'micro', label: 'Microsystem (immediate family & classroom)', x: 152, y: 112 },
          { id: 'meso', label: 'Mesosystem (links across microsystems)', x: 234, y: 112 },
          { id: 'exo', label: 'Exosystem (indirect community & workplace)', x: 180, y: 62 },
          { id: 'macro', label: 'Macrosystem (culture, laws & social norms)', x: 64, y: 112 },
          { id: 'chrono', label: 'Chronosystem (time & historical shifts)', x: 314, y: 174 },
        ],
        distractors: ['Sensorimotor schema'],
        hint: 'Work outward from the learner at the center: closest ring (micro), second ring (meso), third ring (exo), widest ellipse (macro), and the dashed outer time frame (chrono).',
        explanation: 'Bronfenbrenner nested the immediate microsystem inside mesosystem bridges, indirect exosystem settings, broad macrosystem values/policies, and the chronosystem capturing life transitions and historical eras over time.',
      },
      {
        type: 'sort',
        prompt: 'Sort each influence on a first-year university student into the matching Bronfenbrenner ecological layer.',
        buckets: [
          { id: 'inner', label: 'Microsystem / Mesosystem' },
          { id: 'exo', label: 'Exosystem (indirect setting)' },
          { id: 'outer', label: 'Macrosystem / Chronosystem' },
        ],
        items: [
          { id: 'i1', text: 'Weekly study group with residence-hall peers and lab instructor', bucket: 'inner' },
          { id: 'i2', text: 'Coordination between academic advisor and campus tutoring center', bucket: 'inner' },
          { id: 'e1', text: 'A parent\'s employer suddenly cutting overtime pay, tightening family tuition funds', bucket: 'exo' },
          { id: 'e2', text: 'City transit board changing bus routes that serve campus commuters', bucket: 'exo' },
          { id: 'o1', text: 'National cultural norms around higher education and financial aid law', bucket: 'outer' },
          { id: 'o2', text: 'Graduating high school during a major economic recession or pandemic', bucket: 'outer' },
        ],
        hint: 'Ask: is the student directly participating here (micro/meso), affected indirectly by another setting (exo), or shaped by broad culture/history (macro/chrono)?',
        explanation: 'Direct relationships and bridges between them belong to the microsystem and mesosystem. Settings the student does not directly enter (a parent\'s workplace, city transit board) sit in the exosystem, while laws, culture, and historical timing belong to the macro- and chronosystems.',
      },
      {
        type: 'quiz',
        prompt: 'Lifespan research on resilience shows that students who thrive despite early adversity most consistently benefit from which factor?',
        choices: [
          'An innate, fixed personality trait that cannot be strengthened after age 10',
          'At least one stable, supportive adult relationship paired with adaptive coping and community resources',
          'Complete shielding from every minor challenge or disappointment',
          'Ignoring prior life experiences when entering adult education',
        ],
        answer: 1,
        hint: 'Think of resilience as an ordinary, teachable ecological process rather than a rare solo superpower.',
        explanation: 'Developmental scientists describe resilience as "ordinary magic": it arises from protective systems—especially caring mentors or family ties, self-regulation skills, and supportive school or community resources—that remain malleable across adulthood.',
      },
    ],
  },
]);
