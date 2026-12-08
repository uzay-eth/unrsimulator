// Course econ-5 "ECON 103 · Principles of Macroeconomics" (Economics, Silver Core CO6).
// Four interactive college lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const AMBER = '#f5b942';
const ROSE = '#fb7185';
const CYAN = '#4fc3f7';
const EMERALD = '#34d399';

export default Object.freeze([
  {
    courseId: 'econ-5',
    session: 1,
    title: 'Aggregate Demand, Aggregate Supply & Macroeconomic Equilibrium',
    skill: 'Analyze how demand and supply shocks shift AD, SRAS, and LRAS to change the aggregate price level and real GDP.',
    brief: 'The Aggregate Demand–Aggregate Supply (AD–AS) model explains economy-wide output and price levels. Aggregate Demand sums planned spending across households, firms, government, and net exports (Y = C + I + G + NX) and slopes downward because higher prices reduce real wealth, raise interest rates, and dampen exports. Short-Run Aggregate Supply (SRAS) slopes upward while nominal wages and input contracts remain sticky, whereas Long-Run Aggregate Supply (LRAS) stands vertical at potential real GDP (Y*), determined by labor, capital, and technology.',
    source: 'OpenStax, Principles of Macroeconomics 3e, chapter 11 "The Aggregate Demand/Aggregate Supply Model"; Federal Reserve Education.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This AD–AS graph depicts an economy in long-run macroeconomic equilibrium. Label each numbered curve or intersection.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Axes
            { tag: 'line', x1: 52, y1: 30, x2: 52, y2: 184, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 52, y1: 184, x2: 332, y2: 184, stroke: INK, strokeWidth: 2 },
            // Vertical LRAS at x=184
            { tag: 'line', x1: 184, y1: 34, x2: 184, y2: 184, stroke: EMERALD, strokeWidth: 3 },
            // Downward AD line passing through (184, 110)
            { tag: 'line', x1: 84, y1: 52, x2: 284, y2: 168, stroke: CYAN, strokeWidth: 3 },
            // Upward SRAS line passing through (184, 110)
            { tag: 'line', x1: 84, y1: 168, x2: 284, y2: 52, stroke: AMBER, strokeWidth: 3 },
            // Dashed reference line to price axis
            { tag: 'line', x1: 52, y1: 110, x2: 184, y2: 110, stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '5,4' },
            // Equilibrium dot
            { tag: 'circle', cx: 184, cy: 110, r: 5, fill: ROSE, stroke: INK, strokeWidth: 1.5 },
            // Axis labels positioned far from hotspots
            { tag: 'text', x: 52, y: 18, text: 'Price Level (P)', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            { tag: 'text', x: 184, y: 204, text: 'Y*', fill: EMERALD, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 332, y: 204, text: 'Real GDP (Y)', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'end' },
          ],
        },
        hotspots: [
          { id: 'lras', x: 184, y: 48, label: 'LRAS (Potential Real GDP)' },
          { id: 'eq', x: 184, y: 110, label: 'Long-Run Macro Equilibrium' },
          { id: 'sras', x: 268, y: 62, label: 'SRAS (Short-Run Aggregate Supply)' },
          { id: 'ad', x: 268, y: 158, label: 'AD (Aggregate Demand)' },
        ],
        distractors: ['Production Possibility Frontier', 'Lorenz Inequality Curve'],
        hint: 'Match each slope: long-run potential output is vertical, short-run supply slopes upward as prices rise, aggregate demand slopes downward, and all three meet at equilibrium.',
        explanation: 'Vertical LRAS anchors potential output Y*, upward-sloping SRAS reflects sticky short-run costs, and downward-sloping AD captures total spending. Where all three cross defines long-run macroeconomic equilibrium.',
      },
      {
        type: 'sort',
        prompt: 'Sort each macroeconomic shock by which curve it shifts first.',
        buckets: [
          { id: 'ad', label: 'Shifts AD (Spending)' },
          { id: 'sras', label: 'Shifts SRAS (Short-Run Costs)' },
          { id: 'lras', label: 'Shifts LRAS (Long-Run Capacity)' },
        ],
        items: [
          { id: 'conf', text: 'Sharp rise in household optimism boosting consumption (C)', bucket: 'ad' },
          { id: 'exp', text: 'Foreign recession cutting demand for domestic exports (NX)', bucket: 'ad' },
          { id: 'oil', text: 'Sudden global crude oil spike raising freight and electricity costs', bucket: 'sras' },
          { id: 'wage', text: 'Abrupt economy-wide rise in nominal input prices', bucket: 'sras' },
          { id: 'tech', text: 'Nationwide automation and productivity breakthrough across industries', bucket: 'lras' },
          { id: 'labor', text: 'Sustained expansion of the skilled workforce and capital stock', bucket: 'lras' },
        ],
        hint: 'Separate changes in total spending (C+I+G+NX), temporary production-cost jumps, and permanent increases in productive capacity.',
        explanation: 'Shifts in consumption or exports move Aggregate Demand. Temporary spikes in energy or input prices shift SRAS. Gains in technology, capital, and skilled labor expand LRAS (and usually SRAS) permanently.',
      },
      {
        type: 'quiz',
        prompt: 'Suppose an economy starts at long-run equilibrium and suffers a severe adverse supply shock—such as a sharp spike in energy prices—shifting SRAS to the left while AD stays unchanged. What happens in the short run?',
        choices: [
          'Real GDP rises and the price level falls',
          'Real GDP falls while the price level rises (stagflation)',
          'Both real GDP and the price level fall together',
          'Neither real GDP nor the price level changes because LRAS is vertical',
        ],
        answer: 1,
        hint: 'Trace the intersection along a fixed downward-sloping AD curve when SRAS moves up and to the left.',
        explanation: 'A leftward shift in SRAS moves equilibrium up and left along the AD curve: output contracts (higher unemployment) at the same time inflation jumps—the painful combination economists call stagflation.',
      },
    ],
  },
  {
    courseId: 'econ-5',
    session: 2,
    title: 'Business Cycles, Output Gaps & Okun\'s Law',
    skill: 'Identify business cycle phases, distinguish recessionary from inflationary gaps, and relate cyclical unemployment to output via Okun\'s Law.',
    brief: 'Real GDP does not grow in a straight line; it fluctuates around its long-run potential trend in business cycles moving through expansion, peak, recession (contraction), and trough. When actual output falls below potential GDP (Y < Y*), the economy suffers a recessionary gap and cyclical unemployment rises above the natural rate (u*). When Y > Y*, an inflationary gap overheats labor markets. Okun\'s Law summarizes a robust empirical link: each 1 percentage point that actual unemployment sits above the natural rate corresponds to roughly a 2% shortfall of real GDP below potential.',
    source: 'OpenStax, Principles of Macroeconomics 3e, chapters 6 & 8; Federal Reserve Bank of St. Louis (FRED) Business Cycle Guides.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This chart plots Actual Real GDP fluctuating around a rising Potential GDP trend over time. Label each numbered phase or feature.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Axes
            { tag: 'line', x1: 44, y1: 30, x2: 44, y2: 184, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 44, y1: 184, x2: 332, y2: 184, stroke: INK, strokeWidth: 2 },
            // Straight upward Potential GDP trend line
            { tag: 'line', x1: 56, y1: 156, x2: 324, y2: 62, stroke: EMERALD, strokeWidth: 2.5, strokeDasharray: '7,4' },
            // Smooth business cycle curve
            { tag: 'path', d: 'M 56 156 C 86 112 104 70 126 70 C 148 70 162 110 176 130 C 190 150 200 156 212 154 C 236 150 264 96 318 46', fill: 'none', stroke: CYAN, strokeWidth: 3 },
            // Highlight dots at peak and trough
            { tag: 'circle', cx: 126, cy: 70, r: 4.5, fill: AMBER },
            { tag: 'circle', cx: 212, cy: 154, r: 4.5, fill: ROSE },
            // Axis titles far from hotspots
            { tag: 'text', x: 44, y: 18, text: 'Real GDP', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            { tag: 'text', x: 332, y: 204, text: 'Time (Years)', fill: MUTED, fontSize: 10, fontWeight: 'bold', textAnchor: 'end' },
          ],
        },
        hotspots: [
          { id: 'peak', x: 126, y: 70, label: 'Business Cycle Peak' },
          { id: 'recession', x: 166, y: 114, label: 'Recession (Contraction)' },
          { id: 'trough', x: 212, y: 154, label: 'Business Cycle Trough' },
          { id: 'trend', x: 296, y: 72, label: 'Potential GDP Growth Trend' },
        ],
        distractors: ['Price Ceiling', 'Reserve Ratio'],
        hint: 'Follow the blue wave left to right: it crests at a high point, slides downward during contraction, bottoms out below the dashed green trend, and recovers.',
        explanation: 'A business cycle crests at a peak, declines through a recession to a trough below potential output, and then enters expansion. The dashed green line traces long-run Potential GDP growth.',
      },
      {
        type: 'quiz',
        prompt: 'An economy\'s natural rate of unemployment is 4.5%, and a recession pushes actual unemployment up to 6.5%. Using Okun\'s Law, approximately how large is the resulting output gap?',
        choices: [
          'Actual GDP is roughly 1% below potential GDP',
          'Actual GDP is roughly 4% below potential GDP',
          'Actual GDP is roughly 2% above potential GDP',
          'Actual GDP equals potential GDP because only frictional unemployment changed',
        ],
        answer: 1,
        hint: 'Find cyclical unemployment (actual minus natural = 2.0 percentage points) and multiply by Okun\'s coefficient of -2.',
        explanation: 'Cyclical unemployment is 6.5% - 4.5% = 2.0 percentage points. By Okun\'s Law, each percentage point of cyclical unemployment lowers output by about 2%, creating a -4% recessionary output gap.',
      },
      {
        type: 'sim',
        prompt: 'An economy with Potential GDP of $1,000B and natural unemployment of 4.5% sits in a deep recession at 8.0% unemployment. Use Okun\'s Law to find the unemployment rate that closes the output gap (within -0.5% to +0.5%) and restores full-employment GDP ($990B–$1,010B).',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'cyclicalU', label: 'Cyclical Unemployment', bias: -4.5, weights: { unempRate: 1 }, unit: '%', decimals: 1 },
            { id: 'outputGapPct', label: 'Output Gap ((Y - Y*)/Y*)', bias: 9, weights: { unempRate: -2 }, unit: '%', decimals: 1 },
            { id: 'actualGdp', label: 'Actual Real GDP', bias: 1090, weights: { unempRate: -20 }, unit: '$B', decimals: 0, gaugeMax: 1100 },
          ],
        },
        goalText: 'Adjust the unemployment rate so the Output Gap lies between -0.5% and +0.5% and Actual Real GDP reaches $990B–$1,010B.',
        controls: [
          { id: 'unempRate', label: 'Actual unemployment rate', min: 2.5, max: 9.5, step: 0.5, initial: 8.0, unit: '%' },
        ],
        check: {
          outputGapPct: { min: -0.5, max: 0.5 },
          actualGdp: { min: 990, max: 1010 },
        },
        solution: { unempRate: 4.5 },
        hint: 'Notice what happens to cyclical unemployment and the output gap when actual unemployment equals the natural rate (4.5%).',
        explanation: 'At 4.5% actual unemployment, cyclical unemployment drops to 0% (leaving only normal frictional and structural unemployment), closing the output gap and restoring Real GDP to its $1,000B potential.',
      },
    ],
  },
  {
    courseId: 'econ-5',
    session: 3,
    title: 'Banking, Reserve Requirements & Money Creation',
    skill: 'Construct a commercial bank balance sheet, distinguish M1 and M2 aggregates, and apply the fractional-reserve money multiplier.',
    brief: 'Economists track the money supply using liquidity tiers: M1 covers the most spendable money (currency, checkable deposits, and liquid savings deposits), while M2 adds small time deposits and retail money-market funds. Commercial banks record their finances on a T-account where Assets (reserves, loans, securities) equal Liabilities (customer deposits) plus Net Worth. Under fractional-reserve banking, banks hold a fraction rr of deposits as reserves and lend the rest; as those loans are redeposited elsewhere, total checkable deposits can expand up to 1 / rr times the initial new deposit.',
    source: 'OpenStax, Principles of Macroeconomics 3e, chapter 14 "Money and Banking"; Federal Reserve Board, H.6 Money Stock Measures.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each commercial bank balance-sheet item into Bank Assets (what the bank owns or is owed) or Bank Liabilities (what the bank owes depositors).',
        buckets: [
          { id: 'asset', label: 'Bank Assets' },
          { id: 'liab', label: 'Bank Liabilities' },
        ],
        items: [
          { id: 'reserves', text: 'Vault cash and reserve balances held at the Federal Reserve', bucket: 'asset' },
          { id: 'loans', text: 'Auto loans, mortgages, and small-business credit lines issued', bucket: 'asset' },
          { id: 'bonds', text: 'U.S. Treasury securities owned by the bank', bucket: 'asset' },
          { id: 'checking', text: 'Customer checking account balances payable on demand', bucket: 'liab' },
          { id: 'savings', text: 'Household savings deposits held at the bank', bucket: 'liab' },
          { id: 'cds', text: 'Certificates of deposit owed back to savers at maturity', bucket: 'liab' },
        ],
        hint: 'View every item from the bank\'s perspective: customer deposits must be repaid on demand, whereas loans and bonds bring income to the bank.',
        explanation: 'Reserves, loans, and Treasury bonds are bank assets because the bank owns them or expects repayment. Customer checking, savings, and time deposits are liabilities because the bank legally owes those funds back to depositors.',
      },
      {
        type: 'quiz',
        prompt: 'A depositor puts $1,000 of new cash into a banking system facing a 10% reserve requirement (rr = 0.10). Assuming banks lend out all excess reserves and borrowers redeposit every dollar with no cash leakage, what is the maximum total checkable deposits created across the system?',
        choices: [
          '$900',
          '$1,100',
          '$10,000',
          '$100,000',
        ],
        answer: 2,
        hint: 'Use the simple money multiplier formula: Total Deposits = Initial Deposit × (1 / rr).',
        explanation: 'With rr = 0.10, the simple money multiplier is 1 / 0.10 = 10. Each round of lending and redepositing expands checkable deposits up to $1,000 × 10 = $10,000 (an extra $9,000 in newly created loans).',
      },
      {
        type: 'sim',
        prompt: 'A community bank receives $1,000K in new customer deposits. Allocate all $1,000K across reserves, loans, and liquid Treasuries to meet a 10–20% reserve ratio, hold at least 5% in Treasuries, and deploy at least 75% into interest-earning loans.',
        formula: 'budget',
        params: {
          totalBudget: 1000,
          unit: '$K',
          categories: [
            { id: 'reserves', label: 'Cash & Fed Reserves' },
            { id: 'loans', label: 'Customer Loans' },
            { id: 'treasuries', label: 'Liquid Treasuries' },
          ],
        },
        goalText: 'Allocate all $1,000K with Reserves at 10–20%, Customer Loans at 75% or more, and Treasuries at 5% or more.',
        controls: [
          { id: 'reserves', label: 'Cash & Fed reserves', min: 0, max: 500, step: 50, initial: 50, unit: '$K' },
          { id: 'loans', label: 'Business & home loans', min: 0, max: 1000, step: 50, initial: 600, unit: '$K' },
          { id: 'treasuries', label: 'Liquid Treasury bonds', min: 0, max: 500, step: 50, initial: 150, unit: '$K' },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_reserves: { min: 10, max: 20 },
          pct_loans: { min: 75 },
          pct_treasuries: { min: 5 },
        },
        solution: { reserves: 100, loans: 800, treasuries: 100 },
        hint: 'Set reserves to $100K–$200K (10–20%), Treasuries to at least $50K (5%), and put at least $750K (75%) into loans so all three sum to $1,000K.',
        explanation: 'Holding $100K in reserves (10%), $100K in liquid Treasuries (10%), and $800K in loans (80%) balances regulatory safety, liquidity, and interest earnings while matching the $1,000K deposit liability.',
      },
    ],
  },
  {
    courseId: 'econ-5',
    session: 4,
    title: 'Exchange Rates, Trade Balances & Current vs. Capital Accounts',
    skill: 'Analyze foreign-exchange equilibrium, predict how currency appreciation affects net exports, and classify Balance of Payments entries.',
    brief: 'In floating currency markets, exchange rates adjust until the quantity of a currency demanded equals the quantity supplied. When the U.S. dollar appreciates (buys more foreign currency), imported goods and overseas travel become cheaper for Americans, while U.S. exports become pricier for foreign buyers—tending to shrink net exports (NX). Countries record all cross-border flows in the Balance of Payments, where the Current Account (goods and services trade, investment income, transfers) and the Financial/Capital Account (foreign direct investment, stocks, bonds, and reserve assets) offset each other.',
    source: 'OpenStax, Principles of Macroeconomics 3e, chapter 16 "Exchange Rates and International Capital Flows"; Federal Reserve Bank of St. Louis (FRED).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Suppose the U.S. dollar appreciates sharply against the euro, moving from $1.20 per euro down to $1.00 per euro. How does this appreciation affect trade prices?',
        choices: [
          'U.S. exports become cheaper for European buyers, raising U.S. net exports',
          'European goods and travel become cheaper for Americans while U.S. exports become pricier in Europe, tending to lower U.S. net exports',
          'Both U.S. exports and European imports become simultaneously more expensive',
          'Exchange-rate movements affect stock markets only and never change trade flows',
        ],
        answer: 1,
        hint: 'Ask how many dollars an American now needs to buy a 100-euro hotel room, and how many euros a European needs to buy a $100 American jacket.',
        explanation: 'A stronger dollar lowers the dollar price of European imports (from $120 to $100 for a 100-euro item) while raising the euro price of U.S. exports—encouraging imports, discouraging exports, and reducing net exports.',
      },
      {
        type: 'sort',
        prompt: 'Classify each cross-border transaction into the U.S. Current Account or the Financial / Capital Account.',
        buckets: [
          { id: 'curr', label: 'Current Account' },
          { id: 'fin', label: 'Financial / Capital Account' },
        ],
        items: [
          { id: 'soft', text: 'Cloud software licenses exported by a U.S. firm to Germany', bucket: 'curr' },
          { id: 'cars', text: 'Japanese hybrid vehicles imported to a California port', bucket: 'curr' },
          { id: 'remit', text: 'International remittances and dividend income paid across borders', bucket: 'curr' },
          { id: 'fdi', text: 'A Korean battery manufacturer building a new factory in Nevada (FDI)', bucket: 'fin' },
          { id: 'tbonds', text: 'A European pension fund purchasing U.S. Treasury bonds', bucket: 'fin' },
          { id: 'equity', text: 'An American mutual fund acquiring shares of Tokyo tech firms', bucket: 'fin' },
        ],
        hint: 'Separate flows of goods, services, income, and transfers from cross-border purchases of factories, stocks, and bonds.',
        explanation: 'Trade in goods and services, investment income, and remittances belong in the Current Account. Cross-border asset ownership—such as foreign direct investment (factories) and portfolio purchases of stocks or bonds—belongs in the Financial/Capital Account.',
      },
      {
        type: 'sim',
        prompt: 'In this foreign-exchange market for euros (priced in USD per 100 EUR), the rate starts too low at $90 per 100 EUR, creating a euro shortage. Slide the exchange rate to clear the market where euro quantity demanded equals quantity supplied.',
        formula: 'equilibrium',
        params: {
          supplyIntercept: 0,
          supplySlope: 0.5,
          demandIntercept: 240,
          demandSlope: 1.5,
          unit: 'M EUR',
          priceUnit: '$',
          maxPrice: 150,
        },
        goalText: 'Find the market-clearing exchange rate ($ per 100 EUR) where Surplus / Shortage equals 0.',
        controls: [
          { id: 'price', label: 'Exchange rate ($ per 100 EUR)', min: 80, max: 150, step: 5, initial: 90, unit: '$' },
        ],
        check: { gap: { min: -2, max: 2 } },
        solution: { price: 120 },
        hint: 'At $90 per 100 EUR, demand for euros far exceeds supply. Raise the dollar price of euros until Quantity Supplied matches Quantity Demanded.',
        explanation: 'At $120 per 100 EUR ($1.20/EUR), both euro supply and euro demand equal 60M EUR, clearing the foreign-exchange market with zero shortage or surplus.',
      },
    ],
  },
]);
