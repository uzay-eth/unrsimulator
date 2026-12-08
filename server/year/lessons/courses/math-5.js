// Course math-5 "MATH 181 · Calculus I: Limits & Derivatives" (Mathematics, Silver Core CO2).
// Four interactive lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#16324f';
const DARK = '#0f2236';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

const pin = (x, y) => ({ tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 });

export default Object.freeze([
  {
    courseId: 'math-5',
    session: 1,
    title: 'Limits, Continuity & Discontinuities',
    skill: 'Evaluate two-sided limits algebraically, classify removable, jump, and infinite discontinuities, and apply the Intermediate Value Theorem.',
    brief: 'A limit describes the value a function approaches as x gets arbitrarily close to a point a, regardless of what happens at x = a itself. A two-sided limit exists only when the left-hand and right-hand limits agree. Continuity at a requires three facts: f(a) is defined, the limit exists, and the two match. Breaks fall into three types—removable holes, finite jumps, and vertical asymptotes—and on any closed interval where f is continuous, the Intermediate Value Theorem guarantees f hits every output between f(a) and f(b).',
    source: 'OpenStax, Calculus Volume 1 (Strang & Herman), Ch. 2 "Limits" (Sections 2.2-2.4).',
    steps: [
      {
        type: 'quiz',
        prompt: 'What is the limit of (x^2 - 9) / (x - 3) as x approaches 3?',
        choices: ['0', '3', '6', 'Does not exist because substituting x = 3 gives 0/0'],
        answer: 2,
        hint: 'Factor the numerator as a difference of squares and cancel the common factor (x - 3) for x != 3 before taking the limit.',
        explanation: 'For all x != 3, (x^2 - 9)/(x - 3) = (x - 3)(x + 3)/(x - 3) = x + 3. As x approaches 3, x + 3 approaches 6. The 0/0 form indicates a removable hole at x = 3, not a missing limit.',
      },
      {
        type: 'diagram',
        prompt: 'This graph displays a smooth continuous segment alongside three distinct types of discontinuities. Label each marked feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 20, text: 'Continuity & Discontinuity Types', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Axes
            { tag: 'line', x1: 34, y1: 186, x2: 336, y2: 186, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 34, y1: 34, x2: 34, y2: 186, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'text', x: 344, y: 190, text: 'x', fill: MUTED, fontSize: 11, textAnchor: 'middle' },
            { tag: 'text', x: 22, y: 38, text: 'y', fill: MUTED, fontSize: 11, textAnchor: 'middle' },
            // Continuous segment up to hole at (100, 124)
            { tag: 'path', d: 'M 44 166 Q 72 142 95 127', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            // Removable hole at (100, 124) + displaced point at (100, 72)
            { tag: 'circle', cx: 100, cy: 124, r: 4.5, fill: BG, stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 100, cy: 72, r: 4, fill: AMBER, stroke: AMBER, strokeWidth: 1.5 },
            // Curve from hole to jump at x=186
            { tag: 'path', d: 'M 105 123 Q 146 130 186 136', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            { tag: 'circle', cx: 186, cy: 136, r: 4, fill: CYAN, stroke: CYAN, strokeWidth: 1.5 },
            // Upper jump branch from (186, 86) rising toward asymptote at x=276
            { tag: 'circle', cx: 186, cy: 86, r: 4.5, fill: BG, stroke: MINT, strokeWidth: 2 },
            { tag: 'path', d: 'M 191 86 Q 252 84 268 38', fill: 'none', stroke: MINT, strokeWidth: 2.5 },
            // Vertical asymptote at x=276
            { tag: 'line', x1: 276, y1: 36, x2: 276, y2: 184, stroke: ROSE, strokeWidth: 1.5, strokeDasharray: '5,4' },
            // Right branch of asymptote coming up from bottom
            { tag: 'path', d: 'M 284 182 Q 294 128 330 112', fill: 'none', stroke: MINT, strokeWidth: 2.5 },
            pin(58, 154),
            pin(100, 98),
            pin(186, 112),
            pin(276, 62),
          ],
        },
        hotspots: [
          { id: 'cont', x: 58, y: 154, label: 'Continuous interval (limit equals f(x))' },
          { id: 'hole', x: 100, y: 98, label: 'Removable discontinuity (open hole)' },
          { id: 'jump', x: 186, y: 112, label: 'Jump discontinuity (unequal one-sided limits)' },
          { id: 'asymp', x: 276, y: 62, label: 'Infinite discontinuity (vertical asymptote)' },
        ],
        distractors: ['Horizontal inflection point', 'Global maximum with f\'(x) = 0'],
        hint: 'Match each visual signature: smooth unbroken curve, single hole with a displaced dot, sudden vertical step between two levels, and a dashed vertical line the curve races along.',
        explanation: 'At a removable discontinuity the two-sided limit exists even though the point is missing or displaced. At a jump discontinuity left and right limits are finite but unequal. At an infinite discontinuity outputs grow without bound near a vertical asymptote.',
      },
      {
        type: 'sort',
        prompt: 'Classify each function behavior by the type of discontinuity it exhibits at the stated point.',
        buckets: [
          { id: 'rem', label: 'Removable (hole)' },
          { id: 'jump', label: 'Jump discontinuity' },
          { id: 'inf', label: 'Infinite (asymptote)' },
        ],
        items: [
          { id: 'fac', text: 'f(x) = (x^2 - 4) / (x - 2) at x = 2', bucket: 'rem' },
          { id: 'sinx', text: 'g(x) = sin(x) / x at x = 0 (approaches 1 from both sides)', bucket: 'rem' },
          { id: 'step', text: 'Shipping fee that jumps from $5 to $12 once weight exceeds 10 lb', bucket: 'jump' },
          { id: 'sgn', text: 'h(x) = |x| / x at x = 0 (left limit -1, right limit +1)', bucket: 'jump' },
          { id: 'inv', text: 'p(x) = 1 / (x - 5) at x = 5', bucket: 'inf' },
          { id: 'inv2', text: 'q(x) = 1 / x^2 at x = 0 (grows toward +infinity)', bucket: 'inf' },
        ],
        hint: 'Check whether the two one-sided limits agree (removable), disagree at two finite numbers (jump), or blow up toward infinity (infinite).',
        explanation: 'Functions whose two-sided limits exist finitely have removable holes that a single value can patch. Step functions and |x|/x have unequal finite one-sided limits (jumps). Non-canceling zero denominators produce vertical asymptotes.',
      },
    ],
  },
  {
    courseId: 'math-5',
    session: 2,
    title: 'Derivatives as Instantaneous Rates & Core Rules',
    skill: 'Interpret the derivative as the limit of secant slopes and apply the power, product, quotient, and chain rules accurately.',
    brief: 'The average rate of change of f over [a, a + h] is the slope of the secant line connecting (a, f(a)) to (a + h, f(a + h)). Letting the horizontal step h shrink to 0 turns the secant line into the tangent line at a, whose slope is the derivative f\'(a). Rather than evaluating that limit from scratch each time, calculus supplies algebraic shortcuts: the power rule for x^n, the product and quotient rules for multiplied or divided functions, and the chain rule for nested compositions.',
    source: 'OpenStax, Calculus Volume 1 (Strang & Herman), Ch. 3 "Derivatives" (Sections 3.1-3.6).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This graph connects points P(a, f(a)) and Q(a + h, f(a + h)) on a curve y = f(x). Label the four marked geometric parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 20, text: 'Secant Line Approaching Tangent Line', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Axes
            { tag: 'line', x1: 34, y1: 188, x2: 336, y2: 188, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 34, y1: 34, x2: 34, y2: 188, stroke: MUTED, strokeWidth: 1.5 },
            // Curve y = f(x)
            { tag: 'path', d: 'M 48 176 Q 178 158 300 40', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            // Secant line through P(132, 146) and Q(252, 74)
            { tag: 'line', x1: 72, y1: 182, x2: 292, y2: 50, stroke: ROSE, strokeWidth: 2, strokeDasharray: '5,3' },
            // Tangent line at P(132, 146)
            { tag: 'line', x1: 52, y1: 174, x2: 292, y2: 90, stroke: MINT, strokeWidth: 2 },
            // Horizontal step h and vertical rise
            { tag: 'line', x1: 132, y1: 146, x2: 252, y2: 146, stroke: AMBER, strokeWidth: 1.5, strokeDasharray: '3,3' },
            { tag: 'line', x1: 252, y1: 146, x2: 252, y2: 74, stroke: AMBER, strokeWidth: 1.5, strokeDasharray: '3,3' },
            // Points P and Q
            { tag: 'circle', cx: 132, cy: 146, r: 4.5, fill: INK, stroke: CYAN, strokeWidth: 2 },
            { tag: 'circle', cx: 252, cy: 74, r: 4.5, fill: INK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 112, y: 134, text: 'P', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 268, y: 66, text: 'Q', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            pin(132, 170),
            pin(192, 92),
            pin(244, 114),
            pin(192, 166),
          ],
        },
        hotspots: [
          { id: 'ptP', x: 132, y: 170, label: 'Point of tangency P(a, f(a))' },
          { id: 'secant', x: 192, y: 92, label: 'Secant line (average rate over h)' },
          { id: 'tangent', x: 244, y: 114, label: 'Tangent line (instantaneous slope f\'(a))' },
          { id: 'stepH', x: 192, y: 166, label: 'Horizontal increment h approaching 0' },
        ],
        distractors: ['Vertical asymptote at x = a', 'Riemann sum rectangle area'],
        hint: 'The dashed pink line cuts through both P and Q, the solid green line kisses the curve only at P, and the horizontal amber dashed segment spans the run from P to Q.',
        explanation: 'The slope of the secant line through P and Q is (f(a + h) - f(a)) / h. As h shrinks toward 0, Q slides down the curve toward P and the secant line rotates into the green tangent line whose slope is f\'(a).',
      },
      {
        type: 'quiz',
        prompt: 'Use the chain rule to find the derivative of f(x) = (3x^2 + 1)^4.',
        choices: [
          '4(3x^2 + 1)^3',
          '24x(3x^2 + 1)^3',
          '4(6x)^3',
          '12x^2(3x^2 + 1)^3',
        ],
        answer: 1,
        hint: 'Differentiate the outer power u^4 to get 4u^3, keep the inner expression u = 3x^2 + 1 intact, then multiply by u\' = 6x.',
        explanation: 'With outer function u^4 and inner function u = 3x^2 + 1, the chain rule gives f\'(x) = 4(3x^2 + 1)^3 * d/dx(3x^2 + 1) = 4(3x^2 + 1)^3 * (6x) = 24x(3x^2 + 1)^3.',
      },
      {
        type: 'sort',
        prompt: 'Sort each function by the primary differentiation rule needed first.',
        buckets: [
          { id: 'power', label: 'Power & Sum Rule' },
          { id: 'prodq', label: 'Product or Quotient Rule' },
          { id: 'chain', label: 'Chain Rule' },
        ],
        items: [
          { id: 'poly', text: 'f(x) = 5x^3 - 2x + 7', bucket: 'power' },
          { id: 'root', text: 'g(x) = x^(1/2) + 4x^(-1)', bucket: 'power' },
          { id: 'xsin', text: 'p(x) = x^2 * sin(x)', bucket: 'prodq' },
          { id: 'rat', text: 'q(x) = (x + 1) / (x^2 + 3)', bucket: 'prodq' },
          { id: 'comp1', text: 'h(x) = sin(5x^2 + 1)', bucket: 'chain' },
          { id: 'comp2', text: 'k(x) = e^(3x - 4)', bucket: 'chain' },
        ],
        hint: 'Look at the outermost algebraic structure: a sum of powers of x, a product/fraction of two functions of x, or a function plugged inside another function.',
        explanation: 'Polynomials and sums of fractional/negative powers use the power and sum rules directly. Multiplied or divided variable expressions require the product or quotient rule. Nested functions like sin(5x^2 + 1) and e^(3x - 4) require the chain rule.',
      },
    ],
  },
  {
    courseId: 'math-5',
    session: 3,
    title: 'Critical Points, Extrema & Optimization',
    skill: 'Locate critical points, interpret concavity and inflection points via f\' and f\'\', and solve a constrained area optimization problem.',
    brief: 'Local maxima and minima of a smooth function can occur only at critical points where f\'(c) = 0 or f\'(c) is undefined. The first-derivative sign change tells whether a critical point is a peak, a trough, or neither; the second derivative f\'\'(x) measures concavity—concave up (cup) when f\'\' > 0 and concave down (cap) when f\'\' < 0—with concavity switches occurring at inflection points. Applied optimization turns a geometric constraint into a single-variable function and solves f\'(x) = 0.',
    source: 'OpenStax, Calculus Volume 1 (Strang & Herman), Ch. 4 "Applications of Derivatives" (Sections 4.3, 4.5, 4.7).',
    steps: [
      {
        type: 'diagram',
        prompt: 'Study this smooth curve y = f(x) with horizontal tangent markers at its turning points. Label the four marked features.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 20, text: 'Extrema, Concavity & Inflection Point', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Axes
            { tag: 'line', x1: 34, y1: 188, x2: 336, y2: 188, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 34, y1: 34, x2: 34, y2: 188, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'text', x: 344, y: 192, text: 'x', fill: MUTED, fontSize: 11, textAnchor: 'middle' },
            { tag: 'text', x: 22, y: 38, text: 'y', fill: MUTED, fontSize: 11, textAnchor: 'middle' },
            // Smooth cubic wave: rises to max(116,62), inflection(184,112), min(252,162), rises to (322,72)
            { tag: 'path', d: 'M 48 164 C 76 92 94 62 116 62 C 142 62 162 94 184 112 C 206 130 226 162 252 162 C 276 162 300 124 322 70', fill: 'none', stroke: CYAN, strokeWidth: 2.5 },
            // Horizontal tangents at max and min
            { tag: 'line', x1: 84, y1: 62, x2: 148, y2: 62, stroke: MINT, strokeWidth: 1.5, strokeDasharray: '4,3' },
            { tag: 'line', x1: 220, y1: 162, x2: 284, y2: 162, stroke: ROSE, strokeWidth: 1.5, strokeDasharray: '4,3' },
            // Inflection marker dot
            { tag: 'circle', cx: 184, cy: 112, r: 4, fill: AMBER, stroke: INK, strokeWidth: 1.5 },
            pin(116, 62),
            pin(184, 112),
            pin(252, 162),
            pin(306, 102),
          ],
        },
        hotspots: [
          { id: 'lmax', x: 116, y: 62, label: 'Local maximum (f\' = 0, concave down)' },
          { id: 'infl', x: 184, y: 112, label: 'Inflection point (concavity changes sign)' },
          { id: 'lmin', x: 252, y: 162, label: 'Local minimum (f\' = 0, concave up)' },
          { id: 'inc', x: 306, y: 102, label: 'Increasing, concave-up branch (f\' > 0)' },
        ],
        distractors: ['Jump discontinuity', 'Vertical asymptote'],
        hint: 'Identify the hilltop where f\'\' < 0, the midpoint where the curve switches from bending downward to upward, the valley floor where f\'\' > 0, and the rising rightmost arm.',
        explanation: 'At the peak, f\' = 0 and f\'\' < 0 (local maximum). Midway down, concavity flips from downward to upward at the inflection point (f\'\' = 0). At the valley floor, f\' = 0 and f\'\' > 0 (local minimum), after which both f\' and f\'\' stay positive.',
      },
      {
        type: 'quiz',
        prompt: 'A farmer builds a rectangular pen against a straight barn wall using 40 m of fencing for the other three sides (2x + y = 40), giving area A(x) = x(40 - 2x) = 40x - 2x^2. What is the maximum possible area?',
        choices: ['100 m^2', '150 m^2', '200 m^2', '400 m^2'],
        answer: 2,
        hint: 'Set A\'(x) = 40 - 4x = 0 to find the optimal side length x, then substitute x back into A(x).',
        explanation: 'Setting A\'(x) = 40 - 4x = 0 yields x = 10 m, so the side parallel to the barn is y = 40 - 2(10) = 20 m. Because A\'\'(x) = -4 < 0 everywhere, x = 10 gives the global maximum area: 10 * 20 = 200 m^2.',
      },
      {
        type: 'sim',
        prompt: 'Verify the barn-wall fence optimization interactively. Adjust the perpendicular side x and parallel side y so all 40 m of fencing are used (2x + y = 40) AND the marginal area derivative dA/dx = 40 - 4x equals 0.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'fenceUsed', label: 'Total Fence Used (2x + y)', bias: 0, weights: { x: 2, y: 1 }, unit: 'm', decimals: 0, gaugeMax: 50 },
            { id: 'dAdx', label: 'Marginal Area dA/dx (40 - 4x)', bias: 40, weights: { x: -4 }, unit: 'm', decimals: 0 },
            { id: 'aspectCheck', label: 'Balance Check (y - 2x)', bias: 0, weights: { y: 1, x: -2 }, unit: 'm', decimals: 0 },
          ],
        },
        goalText: 'Use exactly 40 m of fence and bring dA/dx to 0.',
        controls: [
          { id: 'x', label: 'Perpendicular Side x (m)', min: 2, max: 18, step: 1, initial: 4 },
          { id: 'y', label: 'Parallel Side y (m)', min: 4, max: 36, step: 2, initial: 24 },
        ],
        check: { fenceUsed: { min: 40, max: 40 }, dAdx: { min: 0, max: 0 } },
        solution: { x: 10, y: 20 },
        hint: 'First adjust x until dA/dx = 40 - 4x reaches 0, then adjust y until Total Fence Used equals 40 m.',
        explanation: 'At x = 10 m and y = 20 m, the fence budget 2(10) + 20 = 40 m is fully spent and dA/dx = 0 confirms no tiny shift in x can increase the 200 m^2 enclosed area.',
      },
    ],
  },
  {
    courseId: 'math-5',
    session: 4,
    title: 'Riemann Sums & the Fundamental Theorem of Calculus',
    skill: 'Evaluate definite integrals via antiderivatives, distinguish signed net change from total distance, and model displacement with piecewise velocities.',
    brief: 'A Riemann sum approximates the signed area between a curve y = f(x) and the x-axis by adding rectangle areas f(x_i) * dx; regions below the x-axis contribute negatively. As subinterval widths shrink to 0, the Riemann sum converges to the definite integral from a to b. The Fundamental Theorem of Calculus links integration back to differentiation: if F\'(x) = f(x), then the definite integral equals F(b) - F(a), which also expresses total net change from a rate of change.',
    source: 'OpenStax, Calculus Volume 1 (Strang & Herman), Ch. 5 "Integration" (Sections 5.1-5.4).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Use the Fundamental Theorem of Calculus to evaluate the definite integral of (2x + 1) dx from x = 0 to x = 3.',
        choices: ['7', '9', '12', '15'],
        answer: 2,
        hint: 'Find an antiderivative F(x) whose derivative is 2x + 1, then compute F(3) - F(0).',
        explanation: 'An antiderivative of 2x + 1 is F(x) = x^2 + x. Evaluating F(3) - F(0) = (9 + 3) - (0 + 0) = 12, which matches the trapezoid area under y = 2x + 1 over [0, 3].',
      },
      {
        type: 'sort',
        prompt: 'Sort each property into Signed Area / Net Displacement (integral of v(t)) or Total Distance / Unsigned Area (integral of |v(t)|).',
        buckets: [
          { id: 'signed', label: 'Signed Integral / Net Change' },
          { id: 'total', label: 'Total Distance / Unsigned Area' },
        ],
        items: [
          { id: 'below', text: 'Regions where the curve drops below the x-axis count negatively', bucket: 'signed' },
          { id: 'ftc', text: 'Equals F(b) - F(a) directly when F\'(t) = v(t)', bucket: 'signed' },
          { id: 'zero', text: 'Equals 0 km if a runner loops back to the exact starting line', bucket: 'signed' },
          { id: 'speed', text: 'Integrates speed |v(t)| rather than signed velocity v(t)', bucket: 'total' },
          { id: 'flip', text: 'Splits the interval at roots and flips negative sections positive', bucket: 'total' },
          { id: 'odo', text: 'Matches what a car odometer adds up during a round trip', bucket: 'total' },
        ],
        hint: 'Ask whether moving backward cancels forward progress (signed integral) or adds more miles to the trip counter (unsigned integral).',
        explanation: 'The definite integral of velocity computes signed net displacement F(b) - F(a), so backward motion subtracts from forward motion. Integrating |v(t)| measures total distance traveled, which only increases.',
      },
      {
        type: 'sim',
        prompt: 'A shuttle drives outbound at constant velocity vForward for 3 hours, then reverses at constant negative velocity vReturn for 2 hours. Set both velocities so the Net Displacement integral (3*vForward + 2*vReturn) is 0 km while Total Distance (3*vForward - 2*vReturn) is 240 km.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'netDisp', label: 'Net Displacement (Signed Area)', bias: 0, weights: { vForward: 3, vReturn: 2 }, unit: 'km', decimals: 0 },
            { id: 'totalDist', label: 'Total Distance (Unsigned Area)', bias: 0, weights: { vForward: 3, vReturn: -2 }, unit: 'km', decimals: 0, gaugeMax: 300 },
          ],
        },
        goalText: 'Achieve 0 km Net Displacement and 240 km Total Distance.',
        controls: [
          { id: 'vForward', label: 'Outbound Velocity (3 hr, km/h)', min: 0, max: 80, step: 5, initial: 30 },
          { id: 'vReturn', label: 'Return Velocity (2 hr, km/h)', min: -80, max: 0, step: 5, initial: -20 },
        ],
        check: { netDisp: { min: 0, max: 0 }, totalDist: { min: 240, max: 240 } },
        solution: { vForward: 40, vReturn: -60 },
        hint: 'To return to the start after 240 km total, the shuttle must cover 120 km out in 3 hours and 120 km back in 2 hours.',
        explanation: 'At +40 km/h for 3 hours (+120 km) and -60 km/h for 2 hours (-120 km), the positive and negative Riemann rectangles cancel to 0 km net displacement while summing in magnitude to 240 km total distance.',
      },
    ],
  },
]);
