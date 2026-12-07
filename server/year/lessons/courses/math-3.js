// math-3 — "Applied Modelling Seminar" (tier 3): 4 Reno-day interactive mini-game sessions.
export default Object.freeze([
  {
    courseId: "math-3",
    session: 1,
    title: "Exponential vs. Logistic Growth",
    skill: "Contrast exponential and logistic growth and identify carrying capacity, inflection, and phases on the S-curve.",
    brief: "Populations and money often grow by a constant percentage — exponential growth — but real systems hit limits, producing the S-shaped logistic curve with a carrying capacity. You will contrast the two models, sort real scenarios into the right model, and label the phases and limits of the logistic curve.",
    source: "Verhulst, P.-F., 'Notice sur la loi que la population poursuit dans son accroissement', Corresp. Math. Phys. 10, 1838; OpenStax, Biology 2e, §45.3 (openstax.org)",
    steps: [
      {
        type: "quiz",
        prompt: "How does logistic growth differ from exponential growth?",
        choices: [
          "It is always decreasing",
          "Growth starts exponential but slows as the population nears the carrying capacity K, leveling off at K",
          "It only applies to money and interest",
          "It has no growth-rate parameter"
        ],
        answer: 1,
        hint: "The logistic equation multiplies the growth rate by (1 − N/K), a brake that strengthens as N approaches K.",
        explanation: "Exponential growth dN/dt = rN accelerates without limit; logistic growth dN/dt = rN(1 − N/K) adds a crowding brake so the population levels off at the carrying capacity K."
      },
      {
        type: "sort",
        prompt: "Sort each scenario into exponential growth or logistic growth (limited by a carrying capacity).",
        buckets: [
          { id: "exp", label: "Exponential growth" },
          { id: "log", label: "Logistic growth (has a limit K)" }
        ],
        items: [
          { id: "g1", text: "Bacteria doubling in a fresh broth with unlimited nutrients", bucket: "exp" },
          { id: "g2", text: "Compound interest in a savings account with no withdrawals", bucket: "exp" },
          { id: "g3", text: "A new virus in its first weeks, while nearly everyone is still susceptible", bucket: "exp" },
          { id: "g4", text: "Yeast in a closed flask limited by waste buildup", bucket: "log" },
          { id: "g5", text: "Fish in a lake with a limited food supply", bucket: "log" },
          { id: "g6", text: "Deer reintroduced to an island with a fixed amount of forage", bucket: "log" }
        ],
        hint: "Ask whether anything in the environment caps how large the quantity can get.",
        explanation: "Unlimited resources give exponential growth (an epidemic is only near-exponential early on); when a limit exists (food, space, waste buildup), growth follows the logistic curve and settles toward carrying capacity K."
      },
      {
        type: "diagram",
        prompt: "Label each marked point on this S-shaped (logistic) growth curve.",
        hint: "The curve starts slow, is steepest where it crosses the half-way dashed line, then flattens toward the top dashed limit.",
        explanation: "The logistic curve starts slowly because N is small, accelerates almost exponentially, is steepest at the inflection N = K/2 (dN/dt = rK/4 there), then decelerates as it levels off at the carrying capacity K.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 40, y1: 30, x2: 40, y2: 195, stroke: "#64748b", strokeWidth: 2 },
            { tag: "line", x1: 40, y1: 195, x2: 330, y2: 195, stroke: "#64748b", strokeWidth: 2 },
            { tag: "line", x1: 40, y1: 45, x2: 330, y2: 45, stroke: "#fbbf24", strokeWidth: 1, strokeDasharray: "6 5" },
            { tag: "line", x1: 40, y1: 120, x2: 330, y2: 120, stroke: "#f472b6", strokeWidth: 1, strokeDasharray: "3 5" },
            { tag: "polyline", points: "40,192.8 54,191.7 68,190 82,187.5 96,183.8 110,178.6 124,171.4 138,161.9 152,149.8 166,135.5 180,120 194,104.5 208,90.2 222,78.1 236,68.6 250,61.4 264,56.2 278,52.5 292,50 306,48.3 320,47.2", fill: "none", stroke: "#34d399", strokeWidth: 3 },
            { tag: "text", x: 335, y: 208, text: "t", fill: "#64748b", fontSize: 12 },
            { tag: "text", x: 26, y: 28, text: "N", fill: "#64748b", fontSize: 12 }
          ]
        },
        hotspots: [
          { id: "p1", label: "Slow start — few individuals reproducing", x: 65, y: 190 },
          { id: "p2", label: "Near-exponential acceleration", x: 130, y: 168 },
          { id: "p3", label: "Inflection point — fastest growth at N = K/2", x: 180, y: 120 },
          { id: "p4", label: "Deceleration as crowding bites", x: 235, y: 69 },
          { id: "p5", label: "Carrying capacity K", x: 305, y: 45 }
        ]
      }
    ]
  },
  {
    courseId: "math-3",
    session: 2,
    title: "Linear Optimization & Feasible Regions",
    skill: "Formulate a linear program — objective, constraints, feasible region — and find an optimal corner point.",
    brief: "Linear programming turns a real decision into an objective to maximize subject to linear constraints, and the optimum lies at a corner of the feasible region. You will define the parts of a linear program, solve a furniture-shop profit problem in a simulation, and sort LP vocabulary into objectives, constraints, and feasible-region ideas.",
    source: "Hillier, F. S. & Lieberman, G. J., Introduction to Operations Research, 10th ed., McGraw-Hill, 2015, ch. 3; Winston, W. L., Operations Research, 4th ed., Brooks/Cole, 2004, ch. 3",
    steps: [
      {
        type: "quiz",
        prompt: "In a linear program, the feasible region is...",
        choices: [
          "The set of all points satisfying every constraint",
          "The single point that maximizes profit",
          "The slope of the objective line",
          "The slack left in one constraint"
        ],
        answer: 0,
        hint: "It is the region where all the ≤ and ≥ rules hold at once.",
        explanation: "The feasible region is the set of all decision-variable values that satisfy every constraint; the objective is optimized over this region, and for linear programs an optimum occurs at a vertex (corner point)."
      },
      {
        type: "sim",
        prompt: "A shop makes chairs (x) and desks (y). Profit = 5x + 4y dollars; labor 2x + 3y ≤ 100 hours; material 3x + 2y ≤ 120 kg. Choose x and y to reach at least $200 profit without exceeding either limit.",
        formula: "linear",
        goalText: "Pick production counts (chairs, desks) inside both limits with profit of at least $200.",
        params: {
          metrics: [
            { id: "profit", label: "Profit", unit: "$", decimals: 0, gaugeMax: 250, bias: 0, weights: { chairs: 5, desks: 4 } },
            { id: "laborH", label: "Labor used", unit: "h", decimals: 0, gaugeMax: 100, bias: 0, weights: { chairs: 2, desks: 3 } },
            { id: "materialKg", label: "Material used", unit: "kg", decimals: 0, gaugeMax: 120, bias: 0, weights: { chairs: 3, desks: 2 } }
          ]
        },
        controls: [
          { id: "chairs", label: "Chairs produced (x)", min: 0, max: 60, step: 1, initial: 0 },
          { id: "desks", label: "Desks produced (y)", min: 0, max: 50, step: 1, initial: 0 }
        ],
        check: { profit: { min: 200 }, laborH: { max: 100 }, materialKg: { max: 120 } },
        solution: { chairs: 32, desks: 12 },
        hint: "Try corner points of the feasible region — one candidate is where the labor and material limits both bind at once.",
        explanation: "At x = 32 chairs and y = 12 desks, labor = 64 + 36 = 100 h and material = 96 + 24 = 120 kg exactly, and profit = 5·32 + 4·12 = $208. The other corners give $0, $200 (40, 0) and about $133 (0, 33⅓), so this corner is the optimum."
      },
      {
        type: "sort",
        prompt: "Sort each LP term into objective function, constraint, or feasible-region concept.",
        buckets: [
          { id: "objective", label: "Objective function" },
          { id: "constraint", label: "Constraint" },
          { id: "feasible", label: "Feasible region" }
        ],
        items: [
          { id: "v1", text: "Maximize profit P = 5x + 4y", bucket: "objective" },
          { id: "v2", text: "Labor: 2x + 3y ≤ 100 hours", bucket: "constraint" },
          { id: "v3", text: "Material: 3x + 2y ≤ 120 kg", bucket: "constraint" },
          { id: "v4", text: "All (x, y) points meeting every constraint", bucket: "feasible" },
          { id: "v5", text: "A corner point (vertex) of the feasible region", bucket: "feasible" },
          { id: "v6", text: "Unused labor hours left over (slack)", bucket: "constraint" }
        ],
        hint: "The objective is what you optimize, constraints are the limits, and the feasible region is everything satisfying the limits.",
        explanation: "Objective functions are optimized subject to constraints; their intersection defines the feasible region, whose vertices are where linear-programming optima are found."
      }
    ]
  },
  {
    courseId: "math-3",
    session: 3,
    title: "2x2 Systems, Matrices & Determinants",
    skill: "Solve a 2x2 linear system with matrices, compute a 2x2 determinant, and apply Cramer's rule.",
    brief: "A system of two linear equations in two unknowns can be written as a matrix equation, and when its determinant is nonzero, Cramer's rule gives the unique solution. You will compute a 2x2 determinant, sort valid elementary row operations, and use Cramer's rule in a simulation to hit a target solution.",
    source: "OpenStax, College Algebra 2e, §7.8 'Solving Systems with Cramer's Rule' (openstax.org); Strang, G., Introduction to Linear Algebra, 6th ed., Wellesley-Cambridge, 2023",
    steps: [
      {
        type: "quiz",
        prompt: "The determinant of the 2x2 matrix [[a, b], [c, d]] is...",
        choices: [
          "a + b + c + d",
          "ad − bc",
          "ab − cd",
          "ad + bc"
        ],
        answer: 1,
        hint: "Multiply along the main diagonal, then subtract the product along the other diagonal.",
        explanation: "det = ad − bc. If det ≠ 0 the matrix is invertible and Ax = b has exactly one solution; if det = 0 the system has either no solution or infinitely many."
      },
      {
        type: "sort",
        prompt: "Sort each matrix operation into valid elementary row operation or not valid.",
        buckets: [
          { id: "valid", label: "Valid elementary row operation" },
          { id: "invalid", label: "Not a valid elementary row operation" }
        ],
        items: [
          { id: "r1", text: "Swap two rows", bucket: "valid" },
          { id: "r2", text: "Multiply a row by a nonzero constant", bucket: "valid" },
          { id: "r3", text: "Add a multiple of one row to another row", bucket: "valid" },
          { id: "r4", text: "Multiply a row by zero", bucket: "invalid" },
          { id: "r5", text: "Add two rows together and replace both rows with the sum", bucket: "invalid" },
          { id: "r6", text: "Multiply one row by another row element-by-element", bucket: "invalid" }
        ],
        hint: "The three valid operations are reversible: swap, scale by a nonzero constant, and add a multiple of one row to another.",
        explanation: "Elementary row operations — swap, nonzero scaling, row addition — preserve the solution set; multiplying a row by zero destroys information and is not allowed."
      },
      {
        type: "sim",
        prompt: "For the system 2x + y = b1 and x + 3y = b2, the determinant is 2·3 − 1·1 = 5. By Cramer's rule, choose the right-hand sides b1 and b2 so the solution is exactly x = 2 and y = 1.",
        formula: "linear",
        goalText: "Set b1 and b2 so the Cramer's-rule solution of the system is exactly x = 2, y = 1 (det = 5).",
        params: {
          metrics: [
            { id: "x", label: "Solution x = (3·b1 − 1·b2)/5", decimals: 2, gaugeMax: 10, bias: 0, weights: { b1: 0.6, b2: -0.2 } },
            { id: "y", label: "Solution y = (2·b2 − 1·b1)/5", decimals: 2, gaugeMax: 10, bias: 0, weights: { b1: -0.2, b2: 0.4 } }
          ]
        },
        controls: [
          { id: "b1", label: "Right-hand side b1", min: 0, max: 10, step: 1, initial: 0 },
          { id: "b2", label: "Right-hand side b2", min: 0, max: 10, step: 1, initial: 0 }
        ],
        check: { x: { min: 2, max: 2 }, y: { min: 1, max: 1 } },
        solution: { b1: 5, b2: 5 },
        hint: "x = (3·b1 − b2)/5 and y = (2·b2 − b1)/5 — plug the target x = 2, y = 1 into the original equations and solve for b1 and b2.",
        explanation: "Cramer's rule gives x = (b1·d − b·b2)/det and y = (a·b2 − c·b1)/det. For the solution x = 2, y = 1 the system needs b1 = 2·2 + 1 = 5 and b2 = 2 + 3·1 = 5."
      }
    ]
  },
  {
    courseId: "math-3",
    session: 4,
    title: "Mixing, Half-Life & Equilibrium",
    skill: "Apply dilution (C1V1 = C2V2), half-life decay, and the equilibrium concept where opposing rates balance.",
    brief: "Three workhorse models of change: dilution conserves the amount of solute (C1V1 = C2V2), radioactive decay removes a fixed fraction per unit time and so has a constant half-life, and systems settle at equilibrium where inflow equals outflow. You will compute a dilution, run a half-life simulation, and define equilibrium in a rate model.",
    source: "OpenStax, Calculus Volume 1, §6.8 'Exponential Growth and Decay' (openstax.org); Zumdahl, S. S. & DeCoste, D. J., Chemical Principles, 8th ed., Cengage, 2017 (half-life)",
    steps: [
      {
        type: "quiz",
        prompt: "You have 100 mL of a 2.0 M stock solution. How much water must you add to dilute it to 0.50 M?",
        choices: [
          "100 mL",
          "200 mL",
          "300 mL",
          "900 mL"
        ],
        answer: 2,
        hint: "Use C1V1 = C2(V1 + Vw): 2.0·100 = 0.50·(100 + Vw).",
        explanation: "C1V1 = C2V2 over the total volume: 200 = 0.50·(100 + Vw) gives Vw = 300 mL, so the final volume is 400 mL at 0.50 M."
      },
      {
        type: "sim",
        prompt: "A sample starts with 800 mg of a radioisotope whose half-life is 6 hours (illustrative numbers). Advance the clock until at most 100 mg remains.",
        formula: "decay",
        goalText: "Set the elapsed time so the remaining isotope is at most 100 mg (N = 800·0.5^(t/6)).",
        params: { initial: 800, halfLife: 6, unit: "mg", parentLabel: "Isotope remaining", daughterLabel: "Decayed amount" },
        controls: [
          { id: "elapsed", label: "Elapsed time (hours)", min: 0, max: 36, step: 3, initial: 0 }
        ],
        check: { remaining: { max: 100 } },
        solution: { elapsed: 18 },
        hint: "Each 6 hours halves the amount; count how many halvings take 800 mg down below 100 mg.",
        explanation: "N = N0·(1/2)^(t/T½): three half-lives (18 h) take 800 → 400 → 200 → 100 mg, meeting the target; at 24 h 50 mg remains. The half-life is the time for half of a sample to decay."
      },
      {
        type: "quiz",
        prompt: "In a differential rate model, equilibrium means...",
        choices: [
          "Everything has stopped because all motion ceased",
          "The rate of inflow equals the rate of outflow, so the amount stays constant",
          "The concentration is exactly zero",
          "The system grows without bound"
        ],
        answer: 1,
        hint: "Equilibrium is a balance of opposing rates, not a shutdown.",
        explanation: "At equilibrium dN/dt = 0 because opposing rates (inflow vs. outflow, formation vs. decay) are equal, so the quantity holds steady — as in a mixing tank where diluted outflow balances concentrated inflow."
      }
    ]
  }
]);
