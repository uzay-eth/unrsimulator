// Course econ-6 "ECON 441 · Econometrics & Regression Analysis" (Economics, College of Business).
// Four econometrics mini-lessons: OLS & goodness of fit, OVB & multicollinearity, inference, panel data & robust errors.
// Simulation values are illustrative teaching examples, not real empirical estimates.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#132842';
const GRID = '#244163';
const CYAN = '#38bdf8';
const AMBER = '#f5b942';
const MINT = '#34d399';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'econ-6',
    session: 1,
    title: 'Ordinary Least Squares, Residuals & Goodness of Fit',
    skill: 'Interpret OLS slope, intercept, and residuals, and compare R-squared with adjusted R-squared.',
    brief: 'Ordinary Least Squares (OLS) fits a line y-hat = b0 + b1*x by minimizing the sum of squared residuals (SSR), where each residual e_i = y_i - y-hat_i is the vertical gap between observed and predicted outcomes. The intercept b0 is the predicted outcome when x = 0, and b1 is the average change in y associated with a one-unit rise in x. R-squared measures the share of sample variance in y explained by the line, but it never falls when you add regressors; adjusted R-squared penalizes extra predictors that add little explanatory power.',
    source: 'Hanck, Arnold, Gerber & Schmelzer, Introduction to Econometrics with R (open textbook), ch. 4 & ch. 6; OpenStax, Introductory Statistics 2e, ch. 12 (Linear Regression).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This scatter plot shows observed data points (dots) and an OLS fitted line. Match each numbered marker to the regression component it identifies.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 16, text: 'OLS Regression Line & Residuals', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // axes
            { tag: 'line', x1: 52, y1: 184, x2: 332, y2: 184, stroke: INK, strokeWidth: 1.5 },
            { tag: 'line', x1: 52, y1: 30, x2: 52, y2: 184, stroke: INK, strokeWidth: 1.5 },
            // subtle grid
            { tag: 'line', x1: 52, y1: 134, x2: 332, y2: 134, stroke: GRID, strokeWidth: 1, strokeDasharray: '3,4' },
            { tag: 'line', x1: 52, y1: 84, x2: 332, y2: 84, stroke: GRID, strokeWidth: 1, strokeDasharray: '3,4' },
            // OLS line from (52, 160) to (322, 52)
            { tag: 'line', x1: 52, y1: 160, x2: 322, y2: 52, stroke: CYAN, strokeWidth: 2.5 },
            // scatter dots
            { tag: 'circle', cx: 92, cy: 132, r: 4, fill: INK },
            { tag: 'circle', cx: 132, cy: 142, r: 4, fill: INK },
            { tag: 'circle', cx: 175, cy: 100, r: 4, fill: INK },
            { tag: 'circle', cx: 220, cy: 112, r: 4, fill: INK },
            { tag: 'circle', cx: 252, cy: 40, r: 5, fill: ROSE },
            { tag: 'circle', cx: 298, cy: 74, r: 4, fill: INK },
            // vertical residual at x=252: line is at y=80, obs is at y=40
            { tag: 'line', x1: 252, y1: 45, x2: 252, y2: 80, stroke: AMBER, strokeWidth: 2.5, strokeDasharray: '4,3' },
            // fitted dot at x=252, y=80
            { tag: 'circle', cx: 252, cy: 80, r: 4.5, fill: MINT },
            // intercept highlight at (52, 160)
            { tag: 'circle', cx: 52, cy: 160, r: 5, fill: CYAN },
            // slope triangle around x=142..192
            { tag: 'polyline', points: '142,124 192,124 192,104', fill: 'none', stroke: MINT, strokeWidth: 1.8 },
            // axis labels placed far from hotspots
            { tag: 'text', x: 192, y: 206, text: 'Predictor (X)', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 20, y: 108, text: 'Y', fill: MUTED, fontSize: 11, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'intercept', label: 'Intercept (b0 at X = 0)', x: 56, y: 158 },
          { id: 'slope', label: 'OLS slope (rise over run, b1)', x: 168, y: 124 },
          { id: 'residual', label: 'Positive residual (y_i - y-hat_i)', x: 252, y: 58 },
          { id: 'fitted', label: 'Fitted value on OLS line (y-hat_i)', x: 288, y: 88 },
        ],
        distractors: ['Omitted variable bias', 'Standard error of the mean'],
        hint: 'Look at where the line crosses the vertical axis, the step triangle measuring rise over run, the dashed vertical gap above the line, and the line itself.',
        explanation: 'OLS chooses b0 (where the line crosses X = 0) and b1 (vertical change per unit of X) to minimize the sum of squared vertical residuals. A point above the line has a positive residual y_i - y-hat_i, while points along the line are fitted predictions y-hat_i.',
      },
      {
        type: 'quiz',
        prompt: 'A researcher adds three unrelated random noise variables to an OLS wage regression. What happens to R-squared and adjusted R-squared?',
        choices: [
          'Both R-squared and adjusted R-squared must fall',
          'R-squared stays the same or rises slightly, while adjusted R-squared typically falls',
          'Both R-squared and adjusted R-squared rise by the same amount',
          'R-squared drops to zero because the noise breaks OLS',
        ],
        answer: 1,
        hint: 'OLS always minimizes SSR over all included variables, even useless ones. Which statistic subtracts a degrees-of-freedom penalty?',
        explanation: 'Adding any regressor can never increase SSR, so plain R-squared can never decrease—even when the variable is pure noise. Adjusted R-squared penalizes each added parameter via (n - 1)/(n - k - 1), so irrelevant predictors usually lower adjusted R-squared.',
      },
      {
        type: 'sim',
        prompt: 'Fit a linear model y-hat = b0 + b1*x to pass through two benchmark points: at x = 0, y = 12; at x = 10, y = 42. Tune the intercept b0 and slope b1 so the prediction at x = 0 equals 12 and the residual at x = 10 equals 0.',
        goalText: 'Set y-hat(0) = 12 and residual at x = 10 between -0.5 and 0.5 (y-hat(10) = 42).',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'yAt0', label: 'Predicted y-hat at x = 0', bias: 0, weights: { b0: 1 }, decimals: 1, gaugeMax: 30 },
            { id: 'yAt10', label: 'Predicted y-hat at x = 10', bias: 0, weights: { b0: 1, b1: 10 }, decimals: 1, gaugeMax: 60 },
            { id: 'resid10', label: 'Residual at x = 10 (42 - y-hat)', bias: 42, weights: { b0: -1, b1: -10 }, decimals: 1 },
          ],
        },
        controls: [
          { id: 'b0', label: 'Intercept (b0)', min: 0, max: 24, step: 2, initial: 20 },
          { id: 'b1', label: 'Slope (b1)', min: 0, max: 6, step: 0.5, initial: 1 },
        ],
        check: {
          yAt0: { min: 11.5, max: 12.5 },
          resid10: { min: -0.5, max: 0.5 },
        },
        solution: { b0: 12, b1: 3 },
        hint: 'Start by matching the y-intercept at x = 0, then compute (42 - 12) / 10 to find the slope that drives the residual at x = 10 to zero.',
        explanation: 'With b0 = 12 and b1 = 3, y-hat(0) = 12 and y-hat(10) = 12 + 3(10) = 42, making the residual 42 - 42 = 0. The starting values (b0 = 20, b1 = 1) missed the intercept and left a +12 residual at x = 10.',
      },
    ],
  },
  {
    courseId: 'econ-6',
    session: 2,
    title: 'Omitted Variable Bias, Confounding & Multicollinearity',
    skill: 'Predict the sign of omitted variable bias and distinguish confounding bias from multicollinearity variance inflation.',
    brief: 'Multiple regression estimates ceteris paribus effects—holding included predictors fixed. Omitted variable bias (OVB) arises when a left-out variable both affects the outcome y and correlates with an included regressor x1; the bias sign equals the product of those two relationships. Multicollinearity occurs when included regressors move tightly together: as long as collinearity is not exact, OLS remains unbiased, but standard errors inflate and individual t-statistics shrink.',
    source: 'Hanck et al., Introduction to Econometrics with R, ch. 6 "Linear Regression with Multiple Regressors" (OVB & imperfect multicollinearity); Wooldridge, Introductory Econometrics.',
    steps: [
      {
        type: 'quiz',
        prompt: 'You regress hourly wages on years of schooling but omit unobserved problem-solving ability. Ability raises wages and correlates positively with schooling. How is the estimated schooling slope biased?',
        choices: [
          'Biased upward (overstates the causal return to schooling)',
          'Biased downward (understates the causal return to schooling)',
          'Unbiased, because ability is not in the dataset',
          'Always biased toward exactly zero',
        ],
        answer: 0,
        hint: 'Multiply the sign of ability\'s effect on wages (+) by the sign of the correlation between ability and schooling (+).',
        explanation: 'OVB sign = sign(effect of omitted variable on y) × sign(correlation between omitted and included X). Here (+) × (+) = (+), so the OLS schooling slope picks up part of ability\'s payoff and overstates the pure causal effect of schooling.',
      },
      {
        type: 'sort',
        prompt: 'Sort each regression symptom or scenario by whether it reflects Omitted Variable Bias or Imperfect Multicollinearity.',
        buckets: [
          { id: 'ovb', label: 'Omitted variable bias' },
          { id: 'multi', label: 'Imperfect multicollinearity' },
        ],
        items: [
          { id: 'o1', text: 'Leaving out family income when estimating tutoring\'s effect on test scores', bucket: 'ovb' },
          { id: 'o2', text: 'Estimated slope stays systematically wrong even as sample size grows to infinity', bucket: 'ovb' },
          { id: 'o3', text: 'Violates the zero conditional mean assumption E(u | X) = 0', bucket: 'ovb' },
          { id: 'm1', text: 'Including both home square footage and total room count in one housing model', bucket: 'multi' },
          { id: 'm2', text: 'High R-squared and significant F-test, yet individual slopes have large standard errors', bucket: 'multi' },
          { id: 'm3', text: 'Variance Inflation Factor (VIF) exceeds 10 while OLS remains unbiased', bucket: 'multi' },
        ],
        hint: 'Ask whether the problem biases the coefficient itself (confounding) or leaves it unbiased while making it hard to separate two correlated predictors.',
        explanation: 'OVB breaks E(u | X) = 0 and makes OLS inconsistent regardless of sample size. Imperfect multicollinearity does not bias OLS, but high correlation between predictors inflates VIF and standard errors, making individual effects imprecise.',
      },
      {
        type: 'quiz',
        prompt: 'In a housing price regression, you include house size in square feet AND house size in square meters simultaneously. What happens when you run OLS?',
        choices: [
          'Both slopes are estimated accurately with very small p-values',
          'Perfect multicollinearity occurs; software must drop one variable because the matrix is not invertible',
          'R-squared doubles because size is counted twice',
          'Only the intercept becomes biased while both slopes stay valid',
        ],
        answer: 1,
        hint: 'Square meters is an exact constant multiple of square feet. Can you change one while holding the other constant?',
        explanation: 'Because 1 square meter = 10.764 square feet exactly, the two columns are linearly dependent (perfect multicollinearity). Holding one fixed while varying the other is impossible, so OLS has no unique solution and automatically drops one column.',
      },
    ],
  },
  {
    courseId: 'econ-6',
    session: 3,
    title: 'Hypothesis Testing & Confidence Intervals in Regression',
    skill: 'Compute and interpret t-statistics, p-values, error types, and the difference between statistical and economic significance.',
    brief: 'To test whether a slope differs from zero (H0: beta_1 = 0), compute t = (b1 - 0) / SE(b1). In large samples, |t| >= 1.96 corresponds to a two-sided p-value <= 0.05 and a 95% confidence interval [b1 - 1.96*SE, b1 + 1.96*SE] that excludes zero. A Type I error rejects a true null (false positive); a Type II error fails to reject a false null (false negative). Remember that statistical significance only gauges sampling precision—with huge samples, tiny, economically trivial effects can yield p < 0.001.',
    source: 'Hanck et al., Introduction to Econometrics with R, ch. 5 "Hypothesis Tests and Confidence Intervals in the Simple Linear Regression Model"; OpenStax, Introductory Statistics 2e, ch. 9.',
    steps: [
      {
        type: 'sim',
        prompt: 'You are designing an empirical study where residual spread is sigma = 10 ($/hr) and null slope mu0 = 0. Choose a sample size n and observed slope estimate xBar so the 95% margin of error is at most 1.00 $/hr AND the z-statistic is at least 2.00.',
        goalText: 'Reach Margin of Error <= 1.00 $/hr and z-Statistic >= 2.00.',
        formula: 'stats',
        params: { sigma: 10, z: 1.96, mu0: 0, showZScore: true, unit: '$/hr' },
        controls: [
          { id: 'n', label: 'Sample size (n)', min: 25, max: 400, step: 25, initial: 25 },
          { id: 'xBar', label: 'Estimated effect ($/hr)', min: 0.5, max: 3.0, step: 0.5, initial: 0.5 },
        ],
        check: {
          moe: { max: 1.0 },
          zScore: { min: 2.0 },
        },
        solution: { n: 400, xBar: 1.5 },
        hint: 'Standard error shrinks as 10 / sqrt(n). You need n large enough that 1.96 × (10 / sqrt(n)) <= 1.00, and an effect at least twice that standard error.',
        explanation: 'At n = 400, SE = 10 / 20 = 0.50 $/hr and the 95% margin of error is 1.96 × 0.50 = 0.98 $/hr. With an estimated effect of 1.50 $/hr, z = 1.50 / 0.50 = 3.00 (p < 0.01). At n = 25, SE = 2.00 $/hr, far too noisy to detect a modest lift.',
      },
      {
        type: 'sort',
        prompt: 'A team tests whether a job-training subsidy raises earnings (H0: effect = 0). Sort each outcome into Type I error, Type II error, or Correct decision.',
        buckets: [
          { id: 'type1', label: 'Type I error (false positive)' },
          { id: 'type2', label: 'Type II error (false negative)' },
          { id: 'ok', label: 'Correct decision' },
        ],
        items: [
          { id: 't1a', text: 'Subsidy truly has zero effect, but the study gets p = 0.03 and claims it works', bucket: 'type1' },
          { id: 't1b', text: 'Multiple-testing 20 random outcomes until one spurious slope hits p < 0.05', bucket: 'type1' },
          { id: 't2a', text: 'Subsidy truly raises wages by $2/hr, but an underpowered n = 30 sample yields p = 0.28', bucket: 'type2' },
          { id: 't2b', text: 'Concluding "no effect" solely because a wide 95% CI [-$1, +$5] includes zero', bucket: 'type2' },
          { id: 'oka', text: 'Subsidy truly raises wages by $3/hr and a well-powered test rejects H0 at p = 0.004', bucket: 'ok' },
          { id: 'okb', text: 'Subsidy truly has zero effect and the study fails to reject H0 (p = 0.62)', bucket: 'ok' },
        ],
        hint: 'Compare the hidden truth (is H0 true or false?) against what the hypothesis test concluded.',
        explanation: 'Type I error (rate alpha) falsely flags a zero effect as real. Type II error (rate beta) misses a genuine effect, often because sample size is too small. Failing to reject H0 with a wide confidence interval is lack of precision, not proof of zero.',
      },
      {
        type: 'quiz',
        prompt: 'An administrative dataset of 800,000 workers finds that a costly $4,000 certification raises annual pay by $18 (SE = $4, t = 4.5, p < 0.001). How should an economist interpret this result?',
        choices: [
          'Economically huge because p is smaller than 0.001',
          'Statistically significant due to the huge sample, but economically negligible relative to the $4,000 cost',
          'Neither statistically nor economically significant',
          'Invalid because t-statistics cannot exceed 4.0',
        ],
        answer: 1,
        hint: 'Separate precision (is $18 reliably different from $0?) from magnitude (is $18 per year worth $4,000 upfront?).',
        explanation: 'With N = 800,000, the standard error shrinks to $4, so even an $18 difference produces t = 4.5 and p < 0.001. Statistically we are confident the gap is nonzero, yet an $18/year gain takes over 200 years to pay back $4,000—economically tiny.',
      },
    ],
  },
  {
    courseId: 'econ-6',
    session: 4,
    title: 'Panel Data, Fixed Effects & Heteroskedasticity',
    skill: 'Apply entity and time fixed effects, diagnose heteroskedasticity for robust errors, and interpret log-linear regressions.',
    brief: 'Panel data track the same entities (states, firms, or people) across multiple time periods. Entity fixed effects absorb all time-invariant traits of each unit, while time fixed effects absorb national shocks shared in a given year. When residual variance changes across levels of X (heteroskedasticity), OLS slopes stay unbiased, but classical standard errors are wrong—use heteroskedasticity-robust (and panel-clustered) standard errors. Taking logs turns slopes into percentages: in ln(y) = b0 + b1*x, a 1-unit rise in x shifts y by roughly 100*b1%.',
    source: 'Hanck et al., Introduction to Econometrics with R, ch. 5.4 (Heteroskedasticity), ch. 8.2 (Logarithms) & ch. 10 (Regression with Panel Data).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This residual-vs-fitted diagnostic plot flags non-constant error variance. Match each numbered marker to the diagnostic feature shown.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 16, text: 'Residuals vs. Fitted Values (Fan Pattern)', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // axes
            { tag: 'line', x1: 48, y1: 184, x2: 334, y2: 184, stroke: INK, strokeWidth: 1.5 },
            { tag: 'line', x1: 48, y1: 30, x2: 48, y2: 184, stroke: INK, strokeWidth: 1.5 },
            // zero residual reference line
            { tag: 'line', x1: 48, y1: 108, x2: 334, y2: 108, stroke: CYAN, strokeWidth: 1.8, strokeDasharray: '5,4' },
            // fan envelope lines showing growing variance
            { tag: 'line', x1: 68, y1: 96, x2: 320, y2: 42, stroke: AMBER, strokeWidth: 1.5, strokeDasharray: '3,3' },
            { tag: 'line', x1: 68, y1: 120, x2: 320, y2: 174, stroke: AMBER, strokeWidth: 1.5, strokeDasharray: '3,3' },
            // tight residuals on left (low fitted)
            { tag: 'circle', cx: 76, cy: 103, r: 3.5, fill: MINT },
            { tag: 'circle', cx: 88, cy: 114, r: 3.5, fill: MINT },
            { tag: 'circle', cx: 102, cy: 101, r: 3.5, fill: MINT },
            { tag: 'circle', cx: 114, cy: 115, r: 3.5, fill: MINT },
            // medium spread
            { tag: 'circle', cx: 168, cy: 84, r: 3.5, fill: INK },
            { tag: 'circle', cx: 182, cy: 132, r: 3.5, fill: INK },
            { tag: 'circle', cx: 204, cy: 92, r: 3.5, fill: INK },
            { tag: 'circle', cx: 216, cy: 128, r: 3.5, fill: INK },
            // wide heteroskedastic spread on right
            { tag: 'circle', cx: 268, cy: 62, r: 3.5, fill: AMBER },
            { tag: 'circle', cx: 280, cy: 156, r: 3.5, fill: AMBER },
            { tag: 'circle', cx: 304, cy: 56, r: 3.5, fill: AMBER },
            { tag: 'circle', cx: 312, cy: 162, r: 3.5, fill: AMBER },
            // extreme outlier at top center-right
            { tag: 'circle', cx: 230, cy: 38, r: 5, fill: ROSE },
            // axis labels clear of hotspots
            { tag: 'text', x: 190, y: 206, text: 'Fitted Values (y-hat)', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 18, y: 108, text: 'e_i', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'tight', label: 'Small error variance at low fitted values', x: 96, y: 110 },
          { id: 'zero', label: 'Zero-residual reference line (e = 0)', x: 164, y: 108 },
          { id: 'outlier', label: 'High-residual outlier observation', x: 230, y: 44 },
          { id: 'fan', label: 'Widening heteroskedastic fan spread', x: 294, y: 152 },
        ],
        distractors: ['Entity fixed-effect intercept', 'Perfect multicollinearity'],
        hint: 'Trace from left to right: tight cluster near zero, the dashed center reference line, the isolated extreme red dot, and the wide fan on the right.',
        explanation: 'A megaphone or fan shape in residuals vs. fitted values signals heteroskedasticity: error variance grows with y-hat. OLS slopes remain unbiased, but classical standard errors become unreliable, so econometricians report heteroskedasticity-robust (or clustered) standard errors.',
      },
      {
        type: 'sort',
        prompt: 'In a 50-state annual panel (2005–2024) estimating how state minimum wages affect teen employment, sort each factor by what absorbs it.',
        buckets: [
          { id: 'state', label: 'Absorbed by state fixed effects' },
          { id: 'year', label: 'Absorbed by year fixed effects' },
          { id: 'control', label: 'Needs a time-varying state control' },
        ],
        items: [
          { id: 's1', text: 'Whether a state borders an ocean or is landlocked', bucket: 'state' },
          { id: 's2', text: 'A state\'s permanent historical industry mix over the window', bucket: 'state' },
          { id: 'y1', text: 'The 2008–2009 national recession hitting all states together', bucket: 'year' },
          { id: 'y2', text: 'A nationwide federal payroll tax change in a single year', bucket: 'year' },
          { id: 'c1', text: 'A state-specific tech boom starting in 2016 in only three states', bucket: 'control' },
          { id: 'c2', text: 'A state\'s own change in high-school graduation rules mid-decade', bucket: 'control' },
        ],
        hint: 'State fixed effects remove traits constant within each state over time; year fixed effects remove shocks identical across all states in a given year.',
        explanation: 'Geography and permanent baseline traits cancel out with state fixed effects; common national shocks cancel out with year fixed effects. Factors that vary both across states AND over time (like a local boom) are not absorbed and must be controlled explicitly.',
      },
      {
        type: 'quiz',
        prompt: 'An OLS log-linear wage model estimates ln(wage) = 2.05 + 0.09 × years_schooling (with robust SE = 0.015). How do you interpret the 0.09 slope?',
        choices: [
          'Each extra year of schooling raises hourly wages by $0.09',
          'Each extra year of schooling is associated with roughly a 9% increase in hourly wages',
          'A 1% increase in schooling raises wages by $0.09',
          'Schooling explains 9% of total wage variance',
        ],
        answer: 1,
        hint: 'When the outcome is in natural logs and the predictor is in raw units (log-level), multiply the slope by 100 to read an approximate percentage change.',
        explanation: 'In a log-level specification ln(y) = b0 + b1*x, a 1-unit increase in x corresponds to an approximate 100 × b1% change in y (exact: 100 × (exp(0.09) - 1) ≈ 9.4%). By contrast, a log-log model ln(y) = b0 + b1*ln(x) gives an elasticity (% change in y per 1% change in x).',
      },
    ],
  },
]);
