// Course math-4 "Mathematics Senior Capstone" (Mathematics, College of Science).
// Four capstone-level interactive lessons. Schema and safety rules: server/year/lessons/validate.js.
// Simulation numbers (population counts, matrix entries, interval widths) are illustrative teaching values.

const BG = '#0b1829';
const PANEL = '#16324f';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

const marker = (x, y) => [
  { tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
];

export default Object.freeze([
  {
    courseId: 'math-4',
    session: 1,
    title: 'Proof Techniques: Direct, Contrapositive, Contradiction, Induction',
    skill: 'Choose and apply the right proof technique: direct proof, contrapositive, contradiction, or mathematical induction.',
    brief: 'A proof is a rigorous argument that a statement is true for all cases it covers. A direct proof derives the conclusion from definitions and known facts. A contrapositive proof proves "if not Q then not P" instead of "if P then Q", which are logically equivalent. A proof by contradiction assumes the statement is false and derives an impossibility. Mathematical induction proves a statement P(n) for all integers n at or above a starting value by showing a base case and an inductive step: if P(k) holds then P(k+1) holds. Each technique fits different shapes of statement.',
    source: 'Velleman, How to Prove It (2nd ed.), ch. 3 and 6; Hammack, Book of Proof (open text), ch. 10; Levin, Discrete Mathematics: An Open Introduction.',
    steps: [
      {
        type: 'quiz',
        prompt: 'To prove "if n squared is even, then n is even" for integers n, which route is cleanest?',
        choices: [
          'Prove the converse: assume n is even and show n squared is even',
          'Prove the contrapositive: if n is odd, then n squared is odd',
          'Check n = 2, 4, 6, 8 and conclude it always holds',
          'Square both sides and cancel',
        ],
        answer: 1,
        hint: 'The statement is hard to use directly because "n squared is even" gives little grip. What happens to the square of an odd number, 2k+1?',
        explanation: 'The contrapositive "if n is odd then n squared is odd" is easy: n = 2k+1 gives n squared = 4k squared + 4k + 1 = 2(2k squared + 2k) + 1, which is odd. Since a statement and its contrapositive are equivalent, the original claim follows. Checking a few even n is not a proof.',
      },
      {
        type: 'sort',
        prompt: 'Sort each classic proof by the technique it uses.',
        buckets: [
          { id: 'construct', label: 'Direct or contrapositive' },
          { id: 'contrad', label: 'Proof by contradiction' },
          { id: 'induct', label: 'Mathematical induction' },
        ],
        items: [
          { id: 'sqrt2', text: 'Prove that the square root of 2 is irrational', bucket: 'contrad' },
          { id: 'primes', text: 'Prove there are infinitely many prime numbers', bucket: 'contrad' },
          { id: 'sum', text: 'Prove 1 + 2 + ... + n = n(n+1)/2 for all n at least 1', bucket: 'induct' },
          { id: 'pow2', text: 'Prove 2^n > n for every integer n at least 1', bucket: 'induct' },
          { id: 'even', text: 'Prove: if n squared is even, then n is even', bucket: 'construct' },
          { id: 'abs', text: 'Prove |x + y| is at most |x| + |y| from the definition of absolute value', bucket: 'construct' },
        ],
        hint: 'Contradiction proofs assume the negation and hit an impossibility. Induction proves a base case and a P(k) to P(k+1) step. Contrapositive rewrites "P implies Q" as "not Q implies not P".',
        explanation: 'Irrationality of the square root of 2 and infinitude of primes are classic contradiction proofs. The sum formula and 2^n > n are natural induction proofs. The even-square claim goes by contrapositive, and the triangle inequality directly from the definition of absolute value.',
      },
      {
        type: 'diagram',
        prompt: 'This sketch illustrates proof by mathematical induction as a chain reaction. Label the marked parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 22, text: 'Induction as falling dominoes', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Base case block
            { tag: 'rect', x: 38, y: 155, width: 34, height: 34, rx: 4, fill: '#14532d', stroke: MINT, strokeWidth: 2 },
            // Domino chain
            { tag: 'rect', x: 84, y: 160, width: 18, height: 29, rx: 2, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 108, y: 160, width: 18, height: 29, rx: 2, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 132, y: 160, width: 18, height: 29, rx: 2, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 156, y: 160, width: 18, height: 29, rx: 2, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            // Arrow from dominoes to inductive step
            { tag: 'line', x1: 176, y1: 172, x2: 212, y2: 140, stroke: INK, strokeWidth: 2 },
            { tag: 'polygon', points: '218,134 206,140 216,146', fill: INK },
            // Inductive step box
            { tag: 'rect', x: 218, y: 100, width: 84, height: 40, rx: 6, fill: '#713f12', stroke: AMBER, strokeWidth: 2 },
            // Arrow up to conclusion
            { tag: 'line', x1: 240, y1: 100, x2: 205, y2: 68, stroke: INK, strokeWidth: 2 },
            { tag: 'polygon', points:  '200,62 210,68 202,76', fill: INK },
            // Conclusion box
            { tag: 'rect', x: 140, y: 36, width: 90, height: 26, rx: 6, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 2 },
            ...marker(55, 172),
            ...marker(125, 174),
            ...marker(255, 120),
            ...marker(180, 48),
          ],
        },
        hotspots: [
          { id: 'base', x: 55, y: 172, label: 'Base case: P(1) is verified' },
          { id: 'chain', x: 125, y: 174, label: 'The chain of cases n = 1, 2, 3, ...' },
          { id: 'step', x: 255, y: 120, label: 'Inductive step: P(k) implies P(k+1)' },
          { id: 'concl', x: 180, y: 48, label: 'Conclusion: P(n) holds for all n' },
        ],
        distractors: ['Circular reasoning', 'Proof by example'],
        hint: 'Induction needs two ingredients: one verified starting block, and a rule that knocks over the next block whenever the previous one falls.',
        explanation: 'The green block is the base case. The amber box is the inductive step, "P(k) implies P(k+1)". Together they knock over every domino, so the conclusion P(n) for all n at least 1 follows. Neither ingredient alone proves anything.',
      },
    ],
  },
  {
    courseId: 'math-4',
    session: 2,
    title: 'Eigenvalues, Eigenvectors and Stability of Linear Systems',
    skill: 'Compute how a 2x2 matrix transforms a vector, identify eigenvectors and eigenvalues, and classify stability by the magnitude of the eigenvalues.',
    brief: 'A linear dynamical system repeats the same linear map: x at time t+1 equals M times x at time t, for a matrix M. An eigenvector of M is a special direction that the map only stretches, by a factor called its eigenvalue lambda: Mv = lambda v. The eigenvalues decide stability: if every eigenvalue has magnitude less than 1, the system shrinks toward zero and is stable; if any magnitude exceeds 1, typical starting states grow without bound and the system is unstable; magnitude exactly 1 is the marginal case. Eigenvalues are found from the characteristic equation det(M - lambda I) = 0.',
    source: 'Strang, Introduction to Linear Algebra (6th ed.), ch. 6 (eigenvalues); Lay, Linear Algebra and Its Applications (5th ed.), ch. 5; Strogatz, Nonlinear Dynamics and Chaos, ch. 10 (stability of maps).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A discrete linear system updates by x(t+1) = lambda x(t) with lambda = 1.2. What happens as t grows?',
        choices: [
          'x decays to zero',
          'x grows without bound, so the system is unstable',
          'x oscillates with constant amplitude',
          'x converges to exactly 1',
        ],
        answer: 1,
        hint: 'Each step multiplies by lambda. What does repeated multiplication by a number bigger than 1 do?',
        explanation: 'Each iteration multiplies the state by 1.2, so the magnitude grows like 1.2^t without bound: |lambda| > 1 means unstable. If |lambda| < 1 the state decays to zero; |lambda| = 1 keeps constant magnitude.',
      },
      {
        type: 'sort',
        prompt: 'A 1D linear system x(t+1) = lambda x(t) is classified by |lambda|. Sort each eigenvalue by the behavior it produces.',
        buckets: [
          { id: 'stable', label: 'Stable: |lambda| < 1' },
          { id: 'unstable', label: 'Unstable: |lambda| > 1' },
          { id: 'marginal', label: 'Marginal: |lambda| = 1' },
        ],
        items: [
          { id: 'l1', text: 'lambda = 0.5 (decays smoothly to 0)', bucket: 'stable' },
          { id: 'l2', text: 'lambda = -0.5 (decays while flipping sign)', bucket: 'stable' },
          { id: 'l3', text: 'lambda = 1.5 (grows without bound)', bucket: 'unstable' },
          { id: 'l4', text: 'lambda = -2 (grows while flipping sign)', bucket: 'unstable' },
          { id: 'l5', text: 'lambda = 1 (stays constant)', bucket: 'marginal' },
          { id: 'l6', text: 'lambda = -1 (oscillates with constant size)', bucket: 'marginal' },
        ],
        hint: 'Only the magnitude matters for growth: compare |lambda| with 1. A negative lambda adds sign-flipping but does not change the magnitude.',
        explanation: '|lambda| < 1 drives the state to zero (stable), |lambda| > 1 drives it to infinity (unstable), and |lambda| = 1 keeps its size (marginal). Negative eigenvalues add oscillation: the state flips direction each step while decaying, growing, or holding steady.',
      },
      {
        type: 'sim',
        prompt: 'A 2x2 matrix M = [[a, b], [c, d]] acts on the fixed vector v = (1, 2). Set the four matrix entries so the image Mv lands exactly on (2, 4) = 2v, which makes v an eigenvector with eigenvalue 2 (illustrative values).',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'x1', label: 'Image x-component: a*1 + b*2', bias: 0, weights: { a: 1, b: 2 }, unit: '', decimals: 1 },
            { id: 'y1', label: 'Image y-component: c*1 + d*2', bias: 0, weights: { c: 1, d: 2 }, unit: '', decimals: 1 },
          ],
        },
        goalText: 'Make the image of v = (1, 2) equal exactly (2, 4) = 2v: x-component 2 and y-component 4.',
        controls: [
          { id: 'a', label: 'Entry a (top-left)', min: -4, max: 4, step: 0.5, initial: 0 },
          { id: 'b', label: 'Entry b (top-right)', min: -4, max: 4, step: 0.5, initial: 0 },
          { id: 'c', label: 'Entry c (bottom-left)', min: -4, max: 4, step: 0.5, initial: 0 },
          { id: 'd', label: 'Entry d (bottom-right)', min: -4, max: 4, step: 0.5, initial: 0 },
        ],
        check: {
          x1: { min: 2, max: 2 },
          y1: { min: 4, max: 4 },
        },
        solution: { a: 0, b: 1, c: 2, d: 1 },
        hint: 'The image is (a + 2b, c + 2d). You need a + 2b = 2 and c + 2d = 4. Many matrices work, for example a = 0, b = 1 with c = 2, d = 1.',
        explanation: 'With M = [[0, 1], [2, 1]] the image is (0*1 + 1*2, 2*1 + 1*2) = (2, 4) = 2*(1, 2). So Mv = 2v: v is an eigenvector with eigenvalue 2. Its characteristic equation lambda^2 - lambda - 2 = 0 gives eigenvalues 2 and -1.',
      },
    ],
  },
  {
    courseId: 'math-4',
    session: 3,
    title: "Bayes' Theorem, False Positives and the Base-Rate Fallacy",
    skill: 'Apply Bayes\' theorem to a medical-style test, compute true and false positives from prevalence, sensitivity and specificity, and explain the base-rate fallacy.',
    brief: 'Bayes\' theorem updates beliefs with evidence: P(disease | positive test) = P(positive | disease) x P(disease) / P(positive). Sensitivity is P(positive | disease) and specificity is P(negative | healthy). The base-rate fallacy is ignoring prevalence P(disease): when a disease is rare, even a highly accurate test produces many false positives among the healthy majority, so a positive result can mean far less than intuition says. The lab below uses an illustrative population of 10,000 with a 99% sensitive, 99% specific test.',
    source: 'Kahneman & Tversky, "On the Psychology of Prediction" (1973); Blitzstein & Hwang, Introduction to Probability, ch. 2; Gigerenzer, Calculated Risks (2002), natural frequencies.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A screening test is 99% sensitive and 99% specific, and the disease prevalence is 1%. About what is P(disease | positive test)?',
        choices: ['About 99%', 'About 50%', 'About 1%', 'About 0.01%'],
        answer: 1,
        hint: 'Work per 10,000 people: 100 have the disease and 99 of them test positive; 9,900 are healthy and 1% of them, 99, falsely test positive.',
        explanation: 'True positives = 99 and false positives = 99, so P(disease | positive) = 99 / (99 + 99) = about 50%. The rare base rate makes false positives rival true positives, which is the base-rate fallacy: intuition says 99% accurate means 99% chance, but prevalence dominates.',
      },
      {
        type: 'sort',
        prompt: 'Sort each quantity by the conditional probability it defines in a screening-test setting.',
        buckets: [
          { id: 'sens', label: 'Sensitivity P(test + | disease)' },
          { id: 'spec', label: 'Specificity P(test - | healthy)' },
          { id: 'ppv', label: 'PPV P(disease | test +)' },
        ],
        items: [
          { id: 'i1', text: 'P(test positive | has the disease)', bucket: 'sens' },
          { id: 'i2', text: 'Share of sick people the test catches', bucket: 'sens' },
          { id: 'i3', text: 'P(test negative | healthy)', bucket: 'spec' },
          { id: 'i4', text: 'Share of healthy people correctly cleared', bucket: 'spec' },
          { id: 'i5', text: 'P(disease | test positive)', bucket: 'ppv' },
          { id: 'i6', text: 'How likely you are actually sick after a positive result', bucket: 'ppv' },
        ],
        hint: 'Read the vertical bar as "given": sensitivity and specificity condition on the disease state, while PPV conditions on the test result, which is why it depends on prevalence.',
        explanation: 'Sensitivity and specificity describe the test\'s accuracy given the true state; PPV describes the patient\'s situation given a result, and by Bayes\' theorem it also depends on the base rate, so the same test means different things in different populations.',
      },
      {
        type: 'sim',
        prompt: 'In an illustrative population of 10,000 people, a test has 99% sensitivity and 99% specificity (numbers baked in). Slide the prevalence to the value where true positives and false positives come out about equal.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'diseased', label: 'Diseased people in 10,000', bias: 0, weights: { prevalence: 10000 }, unit: 'people', decimals: 0, gaugeMax: 500 },
            { id: 'truePos', label: 'True positives (99% sensitivity)', bias: 0, weights: { prevalence: 9900 }, unit: 'people', decimals: 1, gaugeMax: 500 },
            { id: 'falsePos', label: 'False positives (99% specificity)', bias: 100, weights: { prevalence: -100 }, unit: 'people', decimals: 1, gaugeMax: 500 },
          ],
        },
        goalText: 'Prevalence such that true positives and false positives are both about 99 (between 98 and 100 each).',
        controls: [
          { id: 'prevalence', label: 'Prevalence (share with the disease)', min: 0, max: 0.05, step: 0.01, initial: 0, unit: '' },
        ],
        check: {
          truePos: { min: 98, max: 100 },
          falsePos: { min: 98, max: 100 },
        },
        solution: { prevalence: 0.01 },
        hint: 'True positives grow as 9,900 x prevalence; false positives start at 100 and shrink as 100 x (1 - prevalence). Set them equal and solve.',
        explanation: 'At prevalence 1%, the population has 100 diseased, giving 99 true positives, and 9,900 healthy, giving 99 false positives. Equal counts mean a positive test is only about 50% predictive: the base rate, not just test accuracy, drives decisions.',
      },
    ],
  },
  {
    courseId: 'math-4',
    session: 4,
    title: 'Numerical Methods: Rounding Error, Convergence and Approximation',
    skill: 'Explain rounding error and convergence order of quadrature and root-finding methods, and use bisection to shrink a bracket to a target width.',
    brief: 'Numerical methods approximate answers a computer can reach, governed by two questions. Convergence: does the approximation approach the true value as the step size shrinks, and how fast? For smooth functions, trapezoidal error is proportional to h squared, midpoint likewise, Simpson to h to the fourth, a one-sided rectangle rule only to h. Rounding error is different: every floating-point operation adds a tiny relative error that can accumulate. Bisection root-finding is slow but dependable: if a continuous function changes sign over an interval, halving the interval each step keeps the root bracketed and halves the uncertainty.',
    source: 'Burden & Faires, Numerical Analysis (10th ed.), ch. 1-2, 4; Heath, Scientific Computing (2nd ed.), ch. 1, 5 and 8.',
    steps: [
      {
        type: 'quiz',
        prompt: 'For a smooth function, the trapezoidal rule\'s error is proportional to h squared. If you double the number of subintervals (halving h), the error shrinks by about what factor?',
        choices: ['A factor of 2', 'A factor of 4', 'A factor of 8', 'It does not change'],
        answer: 1,
        hint: 'Error is proportional to h squared, and halving h means h becomes h/2, so h squared becomes h squared / 4.',
        explanation: 'Halving h multiplies the error by (1/2) squared = 1/4: second-order convergence. Simpson\'s rule gains a factor of 16 per halving (fourth order), while a one-sided rectangle rule only gains a factor of 2 (first order). Higher order is why better rules are worth their extra evaluations.',
      },
      {
        type: 'sort',
        prompt: 'Sort each method by its convergence order in the step size h (for smooth integrands or ODEs).',
        buckets: [
          { id: 'o1', label: 'First order: error ~ h' },
          { id: 'o2', label: 'Second order: error ~ h squared' },
          { id: 'o4', label: 'Fourth order: error ~ h^4' },
        ],
        items: [
          { id: 'rect', text: 'Left-endpoint rectangle rule for integration', bucket: 'o1' },
          { id: 'euler', text: 'Euler\'s method for an ODE', bucket: 'o1' },
          { id: 'trap', text: 'Trapezoidal rule for integration', bucket: 'o2' },
          { id: 'mid', text: 'Midpoint rule for integration', bucket: 'o2' },
          { id: 'simpson', text: 'Simpson\'s rule for integration', bucket: 'o4' },
          { id: 'rk4', text: 'Classic Runge-Kutta RK4 for an ODE', bucket: 'o4' },
        ],
        hint: 'Ask how much the error drops when h is halved: by 2 (first order), 4 (second order), or 16 (fourth order).',
        explanation: 'Rectangle rules and Euler\'s method are first order. Trapezoidal and midpoint rules are second order. Simpson\'s rule and RK4 are fourth order, which is why they achieve high accuracy with far fewer steps for smooth problems, before rounding error starts to matter.',
      },
      {
        type: 'sim',
        prompt: 'A continuous function changes sign across a bracket of width 1024 units, so a root is inside (illustrative numbers). Each bisection step halves the bracket. Set the iteration count so the remaining bracket width is at most 1 unit.',
        formula: 'decay',
        params: {
          initial: 1024,
          halfLife: 1,
          unit: 'units',
          parentLabel: 'Bracket width remaining',
          daughterLabel: 'Width eliminated',
        },
        goalText: 'Remaining bracket width between 0 and 1 unit (inclusive).',
        controls: [
          { id: 'halfLives', label: 'Bisection iterations', min: 0, max: 20, step: 1, initial: 0, unit: '' },
        ],
        check: { remaining: { min: 0, max: 1 } },
        solution: { halfLives: 10 },
        hint: 'The width after k steps is 1024 / 2^k. Since 2^10 = 1024, how many steps does it take to reach width 1?',
        explanation: 'After 10 bisections the width is 1024 / 2^10 = 1, so the root is pinned within 1 unit. Bisection always converges for a sign change and its error is bounded by the bracket width, unlike faster methods that can diverge; the cost is the many function evaluations.',
      },
    ],
  },
]);
