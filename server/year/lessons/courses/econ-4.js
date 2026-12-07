// Course econ-4 "Economics Senior Capstone" (Economics, College of Business).
// Four capstone-level interactive lessons. Schema and safety rules: server/year/lessons/validate.js.
// Simulation numbers (budgets, wages, policy rates) are illustrative teaching values, not real policy data.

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
    courseId: 'econ-4',
    session: 1,
    title: 'Monetary Policy: Central Bank Tools, Inflation and Trade-offs',
    skill: 'Identify the central bank\'s policy tools and use a Taylor-style rule to see how the policy rate responds to inflation and the output gap.',
    brief: 'Monetary policy is run by the central bank, the Federal Reserve in the U.S., to keep inflation low and stable and employment high. Tools include the federal funds rate target, open market operations, quantitative easing or tightening, the interest on reserves, reserve requirements and forward guidance. Raising the policy rate cools demand and inflation (contractionary); lowering it stimulates (expansionary). The Taylor rule is a benchmark: the policy rate rises with inflation above target and a positive output gap, roughly i = r* + inflation + 0.5 x (inflation - target) + 0.5 x gap.',
    source: 'Federal Reserve monetary policy primer (federalreserve.gov); Taylor (1993), "Discretion versus Policy Rules in Practice"; Mankiw, Macroeconomics (10th ed.), monetary policy chapters.',
    steps: [
      {
        type: 'quiz',
        prompt: 'To fight high inflation, a central bank typically does what?',
        choices: [
          'Lowers the policy interest rate to stimulate demand',
          'Buys long-term bonds to inject money (quantitative easing)',
          'Raises the policy interest rate, making credit more expensive and cooling demand',
          'Cuts reserve requirements so banks lend more',
        ],
        answer: 2,
        hint: 'Inflation means demand is running ahead of supply. What does a higher interest rate do to borrowing, spending and investment?',
        explanation: 'The standard contractionary move is to raise the policy rate: mortgages, car loans and business credit all get pricier, spending slows, and inflation pressure eases. Rate cuts and bond buying do the opposite and are used against weak demand and recessions.',
      },
      {
        type: 'sort',
        prompt: 'Sort each central bank action by whether it is expansionary (eases money) or contractionary (tightens money).',
        buckets: [
          { id: 'easy', label: 'Expansionary (easy money)' },
          { id: 'tight', label: 'Contractionary (tight money)' },
        ],
        items: [
          { id: 'cut', text: 'Cutting the federal funds rate target', bucket: 'easy' },
          { id: 'qe', text: 'Quantitative easing: buying long-term bonds to push down long rates', bucket: 'easy' },
          { id: 'reserve', text: 'Lowering reserve requirements', bucket: 'easy' },
          { id: 'iorb', text: 'Raising the interest rate paid on reserve balances', bucket: 'tight' },
          { id: 'qt', text: 'Quantitative tightening: letting the bond portfolio roll off', bucket: 'tight' },
          { id: 'discount', text: 'Raising the discount rate', bucket: 'tight' },
        ],
        hint: 'Ask whether the action makes borrowing cheaper and money more plentiful, or more expensive and scarcer.',
        explanation: 'Rate cuts, bond purchases (QE) and lower reserve requirements are expansionary. Raising the rate on reserves, QT (shrinking the balance sheet) and higher discount rates are contractionary. The stance chosen depends on inflation and employment conditions.',
      },
      {
        type: 'sim',
        prompt: 'Taylor (1993) rule with r* = 2% and a 2% inflation target, simplified: policy rate i = 1 + 1.5 x inflation + 0.5 x output gap. Set inflation and the output gap so the recommended policy rate reads 6%.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'infGap', label: 'Inflation gap (inflation - 2% target)', bias: -2, weights: { inflation: 1 }, unit: '%', decimals: 2 },
            { id: 'targetRate', label: 'Taylor-rule policy rate', bias: 1, weights: { inflation: 1.5, gap: 0.5 }, unit: '%', decimals: 2, gaugeMax: 10 },
          ],
        },
        goalText: 'Policy rate between 5.9% and 6.1%.',
        controls: [
          { id: 'inflation', label: 'Inflation rate', min: 0, max: 6, step: 0.25, initial: 4, unit: '%' },
          { id: 'gap', label: 'Output gap', min: -4, max: 4, step: 0.5, initial: 2, unit: '%' },
        ],
        check: { targetRate: { min: 5.9, max: 6.1 } },
        solution: { inflation: 3, gap: 1 },
        hint: 'The rule adds 1.5 x inflation plus 0.5 x gap to a base of 1. With inflation 3% and gap +1%, what is the sum?',
        explanation: 'i = 1 + 1.5 x 3 + 0.5 x 1 = 6%. The rule leans against both high inflation and an overheating (positive-gap) economy; if inflation were at the 2% target with a zero gap, it would recommend about 4%.',
      },
    ],
  },
  {
    courseId: 'econ-4',
    session: 2,
    title: 'Fiscal Policy: Multipliers, Automatic Stabilizers and Public Debt',
    skill: 'Compute the spending multiplier from the MPC, distinguish automatic stabilizers from discretionary policy, and balance a budget with a stimulus package.',
    brief: 'Fiscal policy is government spending and taxation. The spending multiplier is 1/(1 - MPC): with a marginal propensity to consume of 0.8, each $1 of new spending raises GDP by $5 in the simple Keynesian model, because recipients spend 80% of each round. Automatic stabilizers, like unemployment benefits and progressive income taxes, swing the budget on their own in the cycle; discretionary policy, like a new stimulus bill, requires legislation. Persistent deficits accumulate into public debt, and the debt dynamics depend on the difference between the interest rate and the growth rate of the economy.',
    source: 'OpenStax, Principles of Macroeconomics 2e, ch. 12 (multiplier) and ch. 17-18 (fiscal policy, stabilizers, borrowing); CBO, "The Budget and Economic Outlook" (cbo.gov); Mankiw, Macroeconomics, multiplier chapter.',
    steps: [
      {
        type: 'quiz',
        prompt: 'If the marginal propensity to consume is 0.8, the simple spending multiplier is 1/(1 - 0.8) = ...?',
        choices: ['0.8', '1.25', '5', '8'],
        answer: 2,
        hint: 'The multiplier is 1 divided by the marginal propensity to save, which is 1 - MPC.',
        explanation: '1/(1 - 0.8) = 1/0.2 = 5. Each dollar of spending becomes income, 80 cents of which is spent again, and the geometric series 1 + 0.8 + 0.64 + ... sums to 5. Real-world multipliers are smaller because of taxes, imports and monetary offset.',
      },
      {
        type: 'sort',
        prompt: 'Sort each fiscal item by whether it is an automatic stabilizer or discretionary fiscal policy.',
        buckets: [
          { id: 'auto', label: 'Automatic stabilizer' },
          { id: 'disc', label: 'Discretionary policy' },
        ],
        items: [
          { id: 'ui', text: 'Unemployment benefits rising in a recession with no new vote', bucket: 'auto' },
          { id: 'tax', text: 'Income tax revenue falling automatically as incomes fall', bucket: 'auto' },
          { id: 'snap', text: 'SNAP enrollment expanding with eligibility rules', bucket: 'auto' },
          { id: 'bill', text: 'A new stimulus bill passed by Congress and signed into law', bucket: 'disc' },
          { id: 'infra', text: 'A one-time infrastructure spending package', bucket: 'disc' },
          { id: 'cut', text: 'Deliberate tax cuts enacted by a new law', bucket: 'disc' },
        ],
        hint: 'Automatic stabilizers are built into existing law and respond to the cycle by themselves; discretionary actions require a new legislative decision.',
        explanation: 'Unemployment insurance, progressive taxes and means-tested programs automatically inject or withdraw spending as the economy swings. Stimulus bills, infrastructure packages and legislated tax cuts are discretionary: they take time to design and pass, which is why stabilizers do the first-line work.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative federal budget of $800B revenue. A $200B stimulus package must be added, and you may re-balance the other lines, while keeping the budget balanced within $20B and giving stimulus at least 25% of the budget.',
        formula: 'budget',
        params: {
          totalBudget: 800,
          unit: '$B',
          categories: [
            { id: 'defense', label: 'Defense' },
            { id: 'transfers', label: 'Transfers' },
            { id: 'interest', label: 'Interest on debt' },
            { id: 'stimulus', label: 'Stimulus package' },
          ],
        },
        goalText: 'Remaining balance between $0 and $20B, and stimulus share at least 25% of the budget.',
        controls: [
          { id: 'defense', label: 'Defense', min: 0, max: 400, step: 10, initial: 300, unit: '$B' },
          { id: 'transfers', label: 'Transfers', min: 0, max: 400, step: 10, initial: 250, unit: '$B' },
          { id: 'interest', label: 'Interest on debt', min: 0, max: 200, step: 10, initial: 50, unit: '$B' },
          { id: 'stimulus', label: 'Stimulus package', min: 0, max: 200, step: 10, initial: 0, unit: '$B' },
        ],
        check: {
          remaining: { min: 0, max: 20 },
          pct_stimulus: { min: 25 },
        },
        solution: { defense: 280, transfers: 250, interest: 50, stimulus: 200 },
        hint: 'Stimulus at $200B is exactly 25% of $800B. The other three lines already total $600B, so the full $200B fits; trimming a line by up to $20B also keeps the balance inside the window.',
        explanation: 'Defense $280B + transfers $250B + interest $50B + stimulus $200B = $780B, leaving $20B, with stimulus at 25%. Here the stimulus is funded by reallocation; financed by borrowing instead, it would add to the deficit, and the debt ratio is easier to stabilize when growth exceeds the interest rate on the debt.',
      },
    ],
  },
  {
    courseId: 'econ-4',
    session: 3,
    title: "Game Theory: Dominant Strategies, Nash Equilibrium, Prisoner's Dilemma",
    skill: 'Identify dominant strategies and Nash equilibria in 2x2 games, and explain why the prisoner\'s dilemma makes mutual defection the equilibrium.',
    brief: 'Game theory studies strategic interaction: each player\'s payoff depends on everyone\'s choices. A dominant strategy is best regardless of what the others do. A Nash equilibrium is a set of strategies where no player can gain by changing their own choice alone. In the prisoner\'s dilemma, each prisoner\'s dominant strategy is to confess, so both confessing is the unique Nash equilibrium, even though both cooperating would give each a better payoff: individual rationality can produce a collectively worse outcome. Games like chicken or the stag hunt have no dominant strategy, only equilibria that depend on the other player.',
    source: 'Dixit & Nalebuff, The Art of Strategy (basic 2x2 games); Osborne, An Introduction to Game Theory, ch. 2-3 (dominant strategies, Nash equilibrium); Poundstone, Prisoner\'s Dilemma (1992) on applications.',
    steps: [
      {
        type: 'quiz',
        prompt: 'In the prisoner\'s dilemma, why is (Defect, Defect) a Nash equilibrium even though (Cooperate, Cooperate) pays both players more?',
        choices: [
          'Because cooperation is illegal in the game',
          'Because confessing is each player\'s dominant strategy: given the other confesses, confessing pays more than cooperating, so neither can gain by switching alone',
          'Because the game is zero-sum',
          'Because the players cannot communicate',
        ],
        answer: 1,
        hint: 'Check each player\'s best response to the other defecting. An equilibrium only requires that no one wants to deviate unilaterally.',
        explanation: 'Given the other defects, defecting yields 1 instead of 0, so defection is dominant for both. At (Defect, Defect) neither can improve by switching to cooperate alone, so it is a Nash equilibrium, despite (Cooperate, Cooperate) being better for both, 3 instead of 1. Communication alone does not remove the incentive to defect.',
      },
      {
        type: 'sort',
        prompt: 'Sort each game by whether a dominant strategy exists for the players.',
        buckets: [
          { id: 'dom', label: 'Has a dominant strategy' },
          { id: 'nash', label: 'No dominant strategy (equilibrium only)' },
        ],
        items: [
          { id: 'pd', text: 'Prisoner\'s dilemma: confessing pays more whatever the other does', bucket: 'dom' },
          { id: 'pubgood', text: 'One-shot public-goods game: contributing nothing pays more whatever others give', bucket: 'dom' },
          { id: 'rps', text: 'Rock-paper-scissors: the best pick depends on the opponent', bucket: 'nash' },
          { id: 'chicken', text: 'Chicken: swerving or going straight is best only relative to the other driver', bucket: 'nash' },
          { id: 'stag', text: 'Stag hunt: hunting stag pays only if the other hunts stag too', bucket: 'nash' },
          { id: 'pennies', text: 'Matching pennies: no single choice is always best', bucket: 'nash' },
        ],
        hint: 'A dominant strategy is best against every possible move of the opponent. If the best move depends on what the opponent does, there is none.',
        explanation: 'In the prisoner\'s dilemma and the one-shot public-goods game, one action (defect, free-ride) dominates. In rock-paper-scissors, chicken, the stag hunt and matching pennies, each player\'s best response depends on the other\'s choice, so analysis goes through mutual best responses (Nash equilibrium) instead.',
      },
      {
        type: 'diagram',
        prompt: 'This is the classic prisoner\'s dilemma payoff matrix: player A chooses rows, player B chooses columns, payoffs are (A, B). Label the marked parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 22, text: '2x2 payoff matrix, sketch', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Table
            { tag: 'rect', x: 90, y: 70, width: 230, height: 110, fill: '#122036', stroke: CYAN, strokeWidth: 2 },
            { tag: 'line', x1: 90, y1: 125, x2: 320, y2: 125, stroke: CYAN, strokeWidth: 1.5 },
            { tag: 'line', x1: 205, y1: 70, x2: 205, y2: 180, stroke: CYAN, strokeWidth: 1.5 },
            // Row and column choice letters
            { tag: 'text', x: 72, y: 102, text: 'C', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 72, y: 157, text: 'D', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 140, y: 62, text: 'C', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 272, y: 62, text: 'D', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            // Payoffs (row player first)
            { tag: 'text', x: 147, y: 103, text: '3, 3', fill: MINT, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 262, y: 103, text: '0, 5', fill: INK, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 147, y: 158, text: '5, 0', fill: INK, fontSize: 13, textAnchor: 'middle' },
            { tag: 'text', x: 262, y: 158, text: '1, 1', fill: ROSE, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            ...marker(115, 85),
            ...marker(230, 140),
            ...marker(50, 128),
            ...marker(205, 50),
            ...marker(115, 140),
          ],
        },
        hotspots: [
          { id: 'cc', x: 115, y: 85, label: 'Both cooperate: the best joint payoff' },
          { id: 'dd', x: 230, y: 140, label: 'Both defect: the Nash equilibrium' },
          { id: 'rows', x: 50, y: 128, label: "Player A's strategies (rows)" },
          { id: 'cols', x: 205, y: 50, label: "Player B's strategies (columns)" },
          { id: 'tempt', x: 115, y: 140, label: 'A defects while B cooperates (temptation)' },
        ],
        distractors: ['Mixed-strategy cell', 'Zero-sum cell'],
        hint: 'The Nash equilibrium is the cell where neither player wants to switch alone: check what each would get by changing their own choice while the other stays put.',
        explanation: 'At (D, D) with payoffs 1, 1, player A switching to C would get 0, and player B switching to C would get 0, so neither switches: it is the Nash equilibrium. (C, C) pays both 3 but is not an equilibrium, because each would gain by defecting to 5.',
      },
    ],
  },
  {
    courseId: 'econ-4',
    session: 4,
    title: 'Causal Inference: Randomized Trials, Difference-in-Differences, Instruments',
    skill: 'Distinguish randomized experiments from quasi-experimental designs, and compute a difference-in-differences estimate under parallel trends.',
    brief: 'Correlation is not causation: treated and untreated groups often differ in other ways. Randomized controlled trials solve this by assigning treatment randomly, so outcome differences identify the causal effect. When randomization is impossible, quasi-experimental methods help: difference-in-differences compares the treated group\'s before-after change with a control group\'s, valid under parallel trends; regression discontinuity exploits a cutoff; instrumental variables use outside variation, as in Card\'s 1995 study of distance to college and education.',
    source: 'Angrist & Pischke, Mostly Harmless Econometrics, ch. 2-6 (experiments, IV, DiD, RD); Card (1995), college proximity and the return to schooling; Stock & Watson, Introduction to Econometrics, ch. 12-13.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A difference-in-differences estimate compares (treated post - treated pre) with (control post - control pre). What assumption makes it a causal estimate?',
        choices: [
          'That the treated and control groups have identical income levels',
          'The parallel-trends assumption: without treatment, both groups\' outcomes would have changed by the same amount',
          'That the treatment group is larger than the control group',
          'That the outcome is measured in dollars',
        ],
        answer: 1,
        hint: 'DiD does not require the groups to be equal in levels; it subtracts out any fixed differences. What must be true about their trends absent treatment?',
        explanation: 'DiD differences out time-invariant differences between groups, so it identifies the treatment effect if, absent treatment, the two groups would have followed parallel trends. The control group\'s before-after change is the counterfactual for the treated group.',
      },
      {
        type: 'sort',
        prompt: 'Sort each study design by whether it is a randomized experiment or a quasi-experimental design.',
        buckets: [
          { id: 'rct', label: 'Randomized experiment' },
          { id: 'quasi', label: 'Quasi-experimental' },
        ],
        items: [
          { id: 'job', text: 'A randomized controlled trial of a job-training program', bucket: 'rct' },
          { id: 'field', text: 'A field experiment randomizing which households get a text reminder', bucket: 'rct' },
          { id: 'lab', text: 'A lab experiment with randomly assigned treatment', bucket: 'rct' },
          { id: 'did', text: 'Difference-in-differences using a neighboring state as control', bucket: 'quasi' },
          { id: 'rd', text: 'Regression discontinuity at an exam-score cutoff', bucket: 'quasi' },
          { id: 'iv', text: 'Instrumental variables using distance to college (Card 1995 style)', bucket: 'quasi' },
        ],
        hint: 'Random assignment by the researcher defines an experiment. Designs that exploit policy rules, cutoffs, timing or outside instruments are quasi-experimental.',
        explanation: 'RCTs, field experiments and lab experiments randomize treatment, the gold standard. DiD, regression discontinuity and instrumental variables are quasi-experimental: they use real-world variation and rely on specific identifying assumptions instead of random assignment.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative hourly wages. Before the policy: treatment group $20, control group $18. After the policy: control group $19. Set the treatment group\'s after-policy wage so the difference-in-differences estimate reads about $4 per hour.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'treatChange', label: 'Treatment group change (post - pre)', bias: -20, weights: { postT: 1 }, unit: '$/hr (illustrative)', decimals: 1 },
            { id: 'did', label: 'DiD estimate: (T post - T pre) - (C post - C pre)', bias: -21, weights: { postT: 1 }, unit: '$/hr', decimals: 1, gaugeMax: 10 },
          ],
        },
        goalText: 'DiD estimate between $3.5 and $4.5 per hour.',
        controls: [
          { id: 'postT', label: 'Treatment wage after the policy', min: 10, max: 40, step: 1, initial: 20, unit: '$/hr' },
        ],
        check: { did: { min: 3.5, max: 4.5 } },
        solution: { postT: 25 },
        hint: 'DiD = (postT - 20) - (19 - 18) = postT - 21. Which postT makes that equal 4?',
        explanation: 'With postT = $25, DiD = (25 - 20) - (19 - 18) = 5 - 1 = $4/hr. The control group\'s $1 drift, which also affected the treated group under parallel trends, is subtracted out; the remaining $4 is the estimated causal effect of the policy.',
      },
    ],
  },
]);
