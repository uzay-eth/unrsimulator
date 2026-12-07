// Course pack: econ-2 Quantitative Policy Methods (Economics, College of Business).
// Four Reno-day sessions, three interactive mini-game steps each; all four game types appear across the course.
// Builds on econ-1 (opportunity cost, supply and demand, equilibrium, tax incidence) without repeating it.
// Numbers marked "illustrative" are made up for practice.

const BG = { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: '#0b1829' };
const PANEL = '#12233c';
const BLUE = '#2f6db5';
const AMBER = '#ffd166';
const MINT = '#6bcf7f';
const ROSE = '#ff6b6b';
const INK = '#cfe0f0';
const MUTED = '#8899aa';

export default Object.freeze([
  {
    courseId: 'econ-2',
    session: 1,
    title: 'Inflation, the CPI and Real vs. Nominal Values',
    skill: 'Compute a price index and inflation rate, and convert nominal dollars into real (inflation-adjusted) dollars.',
    brief: 'Nominal values are measured in the dollars of their own time; real values remove inflation so different years can be compared. The Consumer Price Index (CPI) tracks the cost of a fixed basket of goods and services: CPI = (cost of the basket this year / cost in the base year) x 100. The inflation rate is the percent change in the CPI, and a real value = nominal value / (CPI / 100). The U.S. Bureau of Labor Statistics publishes the CPI every month.',
    source: 'OpenStax, Principles of Economics 3e, Ch. 22 "Inflation" (22.1-22.2) and 19.2 "Adjusting Nominal Values to Real Values"; U.S. BLS, Consumer Price Index handbook of methods.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Illustrative numbers: a basket of goods cost $200 in the base year and costs $230 today. What is today\'s price index (base year = 100), and how much have prices risen?',
        choices: [
          '115, so prices are up 15%',
          '130, so prices are up 30%',
          '30, so prices are up 30%',
          '87, so prices are down 13%',
        ],
        answer: 0,
        hint: 'Index = (cost now / cost in the base year) x 100. The base year is 100 by definition.',
        explanation: '(230 / 200) x 100 = 115. The base year is 100, so prices have risen 15% since then. Index numbers compare a basket\'s cost to one reference year.',
      },
      {
        type: 'sort',
        prompt: 'Sort each figure by whether it is a nominal value (current dollars) or a real value (adjusted for inflation).',
        buckets: [
          { id: 'nominal', label: 'Nominal (current dollars)' },
          { id: 'real', label: 'Real (inflation-adjusted)' },
        ],
        items: [
          { id: 'paycheck', text: 'The dollar amount printed on your paycheck', bucket: 'nominal' },
          { id: 'currentgdp', text: 'GDP measured in each year\'s own prices', bucket: 'nominal' },
          { id: 'statedrate', text: 'A loan\'s stated interest rate of 7%', bucket: 'nominal' },
          { id: 'chained', text: 'GDP in chained 2017 dollars', bucket: 'real' },
          { id: 'wagegrowth', text: 'Wage growth after subtracting the inflation rate', bucket: 'real' },
          { id: 'realrate', text: 'The interest rate minus expected inflation', bucket: 'real' },
        ],
        hint: 'If a figure uses the prices of the moment it was recorded, it is nominal. If it is restated in a base year\'s prices or has inflation subtracted, it is real.',
        explanation: 'Paychecks, current-price GDP and stated loan rates are nominal. GDP in chained 2017 dollars (how the BEA reports real GDP), inflation-adjusted wage growth and the real interest rate all strip out inflation.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative numbers: you earned $15.00 an hour in the base year, and the price index has since risen from 100 to 125. Set your new hourly wage so your real wage, in base-year dollars, is between $15.00 and $15.40.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'real', label: 'Real Wage (base-year $)', unit: '$', bias: 0, weights: { nominal: 0.8 }, decimals: 2, gaugeMax: 25 },
            { id: 'raise', label: 'Nominal Raise', unit: '$', bias: -15, weights: { nominal: 1 }, decimals: 2 },
          ],
        },
        goalText: 'Keep up with inflation: make the real wage (nominal wage / 1.25) land between $15.00 and $15.40.',
        controls: [
          { id: 'nominal', label: 'New nominal wage ($/hour)', min: 15, max: 25, step: 0.25, initial: 15 },
        ],
        check: { real: { min: 15, max: 15.4 } },
        solution: { nominal: 19 },
        hint: 'Real wage = nominal wage / (125 / 100). To keep $15.00 of base-year buying power you need 15 x 1.25.',
        explanation: 'You need at least $15.00 x 1.25 = $18.75; $19.00 gives a real wage of $15.20. An unchanged $15.00 paycheck would be worth only $12.00 in base-year dollars, a 20% real pay cut.',
      },
    ],
  },
  {
    courseId: 'econ-2',
    session: 2,
    title: 'GDP, the Circular Flow and What Counts',
    skill: 'Explain the circular flow of income and decide which transactions count in GDP.',
    brief: 'The circular-flow model shows households and firms trading through two kinds of markets: households buy goods and services from firms in product markets, and sell labor and other factors of production to firms in factor markets, so one side\'s spending is the other side\'s income. Gross domestic product (GDP) counts the market value of final goods and services newly produced in a country in a period. It leaves out resales of used goods, intermediate inputs, transfer payments, financial trades and unpaid household work.',
    source: 'OpenStax, Principles of Economics 3e, 1.4 (circular flow) and 19.1 "Measuring the Size of the Economy: Gross Domestic Product".',
    steps: [
      {
        type: 'diagram',
        prompt: 'In this circular-flow diagram the arrows trace the flow of money. Label the two sectors (the boxes) and the two kinds of markets (the circles).',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'rect', x: 30, y: 90, width: 80, height: 40, fill: PANEL, stroke: BLUE, strokeWidth: 2 },
            { tag: 'rect', x: 250, y: 90, width: 80, height: 40, fill: PANEL, stroke: BLUE, strokeWidth: 2 },
            { tag: 'circle', cx: 180, cy: 55, r: 22, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'circle', cx: 180, cy: 175, r: 22, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'line', x1: 110, y1: 100, x2: 158, y2: 62, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '158,62 154.2,70.1 149.2,63.8', fill: MUTED },
            { tag: 'line', x1: 202, y1: 62, x2: 250, y2: 100, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '250,100 241.2,98.1 246.2,91.9', fill: MUTED },
            { tag: 'line', x1: 250, y1: 120, x2: 202, y2: 168, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '202,168 210.5,165.1 204.9,159.5', fill: MUTED },
            { tag: 'line', x1: 158, y1: 168, x2: 110, y2: 120, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '110,120 112.8,128.5 118.5,122.8', fill: MUTED },
          ],
        },
        hotspots: [
          { id: 'households', label: 'Households', x: 70, y: 110 },
          { id: 'firms', label: 'Firms', x: 290, y: 110 },
          { id: 'product', label: 'Product markets', x: 180, y: 55 },
          { id: 'factor', label: 'Factor markets', x: 180, y: 175 },
        ],
        distractors: ['Central bank'],
        hint: 'Follow the money: one sector spends on goods and services (top loop), and the other pays wages, rent and interest for labor and capital (bottom loop).',
        explanation: 'Households spend in product markets, which becomes firms\' revenue. Firms pay wages, rent and interest in factor markets, which becomes households\' income. That is why total spending equals total income in the basic model.',
      },
      {
        type: 'quiz',
        prompt: 'Which of these is counted in this year\'s U.S. GDP?',
        choices: [
          'A new car built and sold to a household this year',
          'A used textbook resold between students',
          'Steel sold to an automaker to build cars',
          'Unpaid childcare provided at home',
        ],
        answer: 0,
        hint: 'GDP counts final goods and services newly produced this period, not resales or inputs that end up inside another product.',
        explanation: 'The new car is a final good produced this year. The used book was counted when it was new, the steel is already inside the car\'s price (counting it would double-count), and unpaid home work has no market transaction.',
      },
      {
        type: 'sort',
        prompt: 'Sort these transactions by whether they count in GDP.',
        buckets: [
          { id: 'counted', label: 'Counted in GDP' },
          { id: 'not', label: 'Not counted in GDP' },
        ],
        items: [
          { id: 'rent', text: 'Rent paid on an apartment', bucket: 'counted' },
          { id: 'haircut', text: 'A haircut at a salon', bucket: 'counted' },
          { id: 'highways', text: 'Government spending to build a highway', bucket: 'counted' },
          { id: 'transfer', text: 'A Social Security check paid to a retiree', bucket: 'not' },
          { id: 'stock', text: 'Buying shares of an existing company\'s stock', bucket: 'not' },
          { id: 'resale', text: 'A used bike resold on a marketplace', bucket: 'not' },
        ],
        hint: 'Ask whether something new was produced. Transfer payments, financial trades and resales just move money or existing items around.',
        explanation: 'Rent (housing services), the haircut and government purchases are new final production. Social Security is a transfer payment, buying existing stock is a financial trade, and the used bike was produced years ago.',
      },
    ],
  },
  {
    courseId: 'econ-2',
    session: 3,
    title: 'Measuring Unemployment with Survey Samples',
    skill: 'Classify people by labor-force status, compute the unemployment rate, and size a survey sample for a target margin of error.',
    brief: 'The U.S. unemployment rate comes from the Current Population Survey, a monthly sample of about 60,000 households. People with any paid work are employed. People without work who are available and looked for a job in the past four weeks, or who are on temporary layoff awaiting recall, are unemployed. Everyone else, such as retirees and students not job hunting, is not in the labor force. Unemployment rate = unemployed / (employed + unemployed) x 100.',
    source: 'U.S. Bureau of Labor Statistics, "How the Government Measures Unemployment" (Current Population Survey); OpenStax, Principles of Economics 3e, 21.1; OpenStax, Introductory Statistics 2e, 8.3.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each person by how the official U.S. labor-force survey would classify them.',
        buckets: [
          { id: 'employed', label: 'Employed' },
          { id: 'unemployed', label: 'Unemployed' },
          { id: 'nilf', label: 'Not in the labor force' },
        ],
        items: [
          { id: 'barista', text: 'A part-time barista who wants full-time hours', bucket: 'employed' },
          { id: 'miner', text: 'A laid-off miner who applied for three jobs last week', bucket: 'unemployed' },
          { id: 'layoff', text: 'A factory worker on temporary layoff expecting recall', bucket: 'unemployed' },
          { id: 'retiree', text: 'A retiree who is not looking for work', bucket: 'nilf' },
          { id: 'discouraged', text: 'A discouraged worker who stopped searching months ago', bucket: 'nilf' },
          { id: 'student', text: 'A full-time student with no job who is not job hunting', bucket: 'nilf' },
        ],
        hint: 'Any paid work counts as employed, even part-time. Unemployed means no work but actively searching in the last four weeks (or waiting to be recalled). No search means outside the labor force.',
        explanation: 'The barista is employed, though underemployed. The job-seeking miner and the worker on temporary layoff are unemployed. Retirees, non-searching students and discouraged workers are not in the labor force, which is why the rate can fall when people give up looking.',
      },
      {
        type: 'quiz',
        prompt: 'Illustrative town: 190 adults have jobs, 10 have no job and are actively looking, and 80 are retired or not looking. What is the unemployment rate?',
        choices: ['5%', '3.6%', '10%', '33%'],
        answer: 0,
        hint: 'The denominator is the labor force (employed + unemployed), not every adult.',
        explanation: 'Labor force = 190 + 10 = 200, so the rate is 10 / 200 = 5%. Dividing by all 280 adults (3.6%) wrongly counts the 80 people outside the labor force.',
      },
      {
        type: 'sim',
        prompt: 'Your county wants its own survey estimate of an unemployment rate near 5%. For a rate p, each person\'s yes-or-no answer has a standard deviation of sqrt(p(1 - p)), about 21.8 percentage points at 5%. Choose a sample size that gives a 95% margin of error of 1 point or less.',
        formula: 'stats',
        params: { sigma: 21.8, z: 1.96, mu0: 0, unit: 'pts' },
        goalText: 'Size the survey so the 95% margin of error on the unemployment rate is at most 1 percentage point.',
        controls: [
          { id: 'n', label: 'People surveyed (n)', min: 200, max: 3000, step: 100, initial: 200 },
        ],
        check: { moe: { max: 1 } },
        solution: { n: 1900 },
        hint: 'MOE = 1.96 x 21.8 / sqrt(n). Solve sqrt(n) >= 1.96 x 21.8 / 1, then square it.',
        explanation: 'n >= (1.96 x 21.8)^2, about 1,826, so 1,900 people gives MOE = 42.7 / sqrt(1900), about 0.98 points. Precise rates for many states and groups each month are why the national survey samples about 60,000 households.',
      },
    ],
  },
  {
    courseId: 'econ-2',
    session: 4,
    title: 'Causal Evidence and Cost-Benefit Analysis',
    skill: 'Rank study designs by causal strength, read a randomized trial\'s design, and run a break-even cost-benefit check.',
    brief: 'A good policy evaluation asks whether a program caused an outcome, not just whether the two move together. Randomized controlled trials (RCTs) assign treatment by chance, so the groups differ only by luck and the program. Quasi-experiments use a natural comparison, such as a neighboring state that did not change a law (difference-in-differences) or an eligibility cutoff (regression discontinuity). A credible effect estimate then feeds a cost-benefit analysis: do total benefits exceed total costs?',
    source: 'Angrist & Pischke, Mastering \'Metrics (Princeton UP, 2015), Ch. 1 (randomized trials), 4 (regression discontinuity) and 5 (differences-in-differences); OMB Circular A-4, Regulatory Analysis.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort these studies by research design.',
        buckets: [
          { id: 'rct', label: 'Randomized experiment' },
          { id: 'quasi', label: 'Quasi-experiment' },
          { id: 'obs', label: 'Simple observational comparison' },
        ],
        items: [
          { id: 'jobtrial', text: 'Applicants to a job-training program randomly given a seat or not', bucket: 'rct' },
          { id: 'voucher', text: 'Families randomly offered a housing voucher to move', bucket: 'rct' },
          { id: 'did', text: 'Comparing a state that raised its minimum wage with a neighbor that did not', bucket: 'quasi' },
          { id: 'cutoff', text: 'Comparing students just above vs. just below a scholarship test-score cutoff', bucket: 'quasi' },
          { id: 'coffee', text: 'Comparing wages of coffee drinkers vs. non-drinkers', bucket: 'obs' },
          { id: 'beforeafter', text: 'Crime in one city before vs. after a law, with no comparison city', bucket: 'obs' },
        ],
        hint: 'Who decided who got the treatment? Chance means randomized. A rule or border that splits otherwise similar groups is a quasi-experiment. People sorting themselves, or no comparison group, means a simple observational study.',
        explanation: 'Random seats and random vouchers are RCTs. The two-state comparison (Card and Krueger\'s difference-in-differences) and the cutoff (regression discontinuity) are quasi-experiments. Coffee drinkers choose themselves, and a lone before-after comparison cannot separate the law from other changes.',
      },
      {
        type: 'diagram',
        prompt: 'This flowchart shows how a randomized controlled trial of a job-training program is set up. Label each step.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            BG,
            { tag: 'rect', x: 40, y: 85, width: 60, height: 50, rx: 6, fill: PANEL, stroke: BLUE, strokeWidth: 2 },
            { tag: 'circle', cx: 58, cy: 102, r: 4, fill: INK },
            { tag: 'circle', cx: 70, cy: 102, r: 4, fill: INK },
            { tag: 'circle', cx: 82, cy: 102, r: 4, fill: INK },
            { tag: 'circle', cx: 64, cy: 118, r: 4, fill: INK },
            { tag: 'circle', cx: 76, cy: 118, r: 4, fill: INK },
            { tag: 'line', x1: 100, y1: 110, x2: 118, y2: 110, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '140,88 162,110 140,132 118,110', fill: '#1d3557', stroke: AMBER, strokeWidth: 2 },
            { tag: 'line', x1: 155, y1: 98, x2: 190, y2: 70, stroke: MUTED, strokeWidth: 2 },
            { tag: 'line', x1: 155, y1: 122, x2: 190, y2: 150, stroke: MUTED, strokeWidth: 2 },
            { tag: 'rect', x: 190, y: 45, width: 60, height: 40, rx: 6, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'circle', cx: 210, cy: 65, r: 4, fill: MINT },
            { tag: 'circle', cx: 230, cy: 65, r: 4, fill: MINT },
            { tag: 'rect', x: 190, y: 135, width: 60, height: 40, rx: 6, fill: PANEL, stroke: MUTED, strokeWidth: 2 },
            { tag: 'circle', cx: 210, cy: 155, r: 4, fill: INK },
            { tag: 'circle', cx: 230, cy: 155, r: 4, fill: INK },
            { tag: 'line', x1: 250, y1: 65, x2: 278, y2: 100, stroke: MUTED, strokeWidth: 2 },
            { tag: 'line', x1: 250, y1: 155, x2: 278, y2: 120, stroke: MUTED, strokeWidth: 2 },
            { tag: 'rect', x: 278, y: 88, width: 44, height: 44, rx: 6, fill: PANEL, stroke: ROSE, strokeWidth: 2 },
            { tag: 'rect', x: 288, y: 108, width: 8, height: 16, fill: MINT },
            { tag: 'rect', x: 304, y: 114, width: 8, height: 10, fill: INK },
          ],
        },
        hotspots: [
          { id: 'sample', label: 'Eligible applicants', x: 70, y: 110 },
          { id: 'random', label: 'Random assignment', x: 140, y: 110 },
          { id: 'treatment', label: 'Treatment group (gets training)', x: 220, y: 65 },
          { id: 'control', label: 'Control group (no training)', x: 220, y: 155 },
          { id: 'compare', label: 'Compare average outcomes', x: 300, y: 110 },
        ],
        distractors: ['Self-selection into training'],
        hint: 'Read left to right: a pool of people, a chance-based split, two groups, then a comparison of results such as earnings a year later.',
        explanation: 'Because a lottery (not motivation or need) decides who is trained, the two groups are alike on average in everything except the program. The difference in their average outcomes therefore estimates the program\'s causal effect.',
      },
      {
        type: 'sim',
        prompt: 'Illustrative numbers: a job-training program has a $50,000 fixed cost plus $2,000 per trainee, and an RCT estimates each trainee gains $2,600 in future earnings (present value). Choose an enrollment that breaks even or better without exceeding the $250,000 budget.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'totalCost', label: 'Total Cost', unit: '$', bias: 50000, weights: { trainees: 2000 }, decimals: 0, gaugeMax: 250000 },
            { id: 'netBenefit', label: 'Net Benefit (benefits - costs)', unit: '$', bias: -50000, weights: { trainees: 600 }, decimals: 0 },
          ],
        },
        goalText: 'Make net benefit $0 or more while keeping total cost at or under $250,000.',
        controls: [
          { id: 'trainees', label: 'Trainees enrolled', min: 0, max: 150, step: 5, initial: 0 },
        ],
        check: { netBenefit: { min: 0 }, totalCost: { max: 250000 } },
        solution: { trainees: 90 },
        hint: 'Each trainee adds $2,600 - $2,000 = $600 of net benefit, which must cover the $50,000 fixed cost. The budget caps enrollment at (250,000 - 50,000) / 2,000.',
        explanation: 'Break-even needs 50,000 / 600, about 83.3 trainees, and the budget allows at most 100, so 85 to 100 works. At 90: cost = $230,000, benefits = $234,000, net benefit = $4,000. A small program cannot cover its fixed cost.',
      },
    ],
  },
]);
