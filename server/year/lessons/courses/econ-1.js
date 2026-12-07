// Course econ-1 "Economic Principles" (Economics, College of Business).
// Four interactive intro-college lessons. Schema and safety rules: server/year/lessons/validate.js.
// Market numbers in the simulations are illustrative teaching values, not real Reno data.

const BG = '#0b1829';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';

// Illustrative weekend bike-rental market: Qd = 120 - 4P, Qs = -30 + 6(P - tax).
const BIKE_MARKET = Object.freeze({
  supplyIntercept: -30,
  supplySlope: 6,
  demandIntercept: 120,
  demandSlope: 4,
  unit: 'rentals',
  priceUnit: '$',
  maxPrice: 30,
});

export default Object.freeze([
  {
    courseId: 'econ-1',
    session: 1,
    title: 'Scarcity, Opportunity Cost and the Budget Constraint',
    skill: 'Calculate the full opportunity cost of a choice and allocate a fixed budget, recognizing that more of one thing means less of another.',
    brief: 'Economics studies how people make choices under scarcity: wants are unlimited, but time and money are not. Every choice has an opportunity cost, the value of the best alternative you give up, which includes money spent and income or time forgone. A budget constraint shows every combination you can afford with a fixed income. Microeconomics studies individual people, households and firms; macroeconomics studies the economy as a whole.',
    source: 'OpenStax, Principles of Economics 3e, Ch. 1 (1.2 Microeconomics and Macroeconomics) and Ch. 2 (2.1 How Individuals Make Choices Based on Their Budget Constraint).',
    steps: [
      {
        type: 'quiz',
        prompt: 'You skip a 6-hour Saturday shift that pays $15 an hour so you can go skiing, and the lift ticket costs $80. What is the full opportunity cost of your ski day?',
        choices: ['$80', '$90', '$170', '$0, because you enjoyed it'],
        answer: 2,
        hint: 'Add up everything you gave up: the money you spent and the money you would have earned instead.',
        explanation: 'You give up $80 that could have bought something else plus 6 x $15 = $90 in wages you did not earn, so the opportunity cost is $170. Choosing to ski can still be smart if the day is worth more than $170 to you.',
      },
      {
        type: 'sort',
        prompt: 'Sort each question by the branch of economics that studies it.',
        buckets: [
          { id: 'micro', label: 'Microeconomics' },
          { id: 'macro', label: 'Macroeconomics' },
        ],
        items: [
          { id: 'barista', text: 'Should a Reno coffee shop hire another barista?', bucket: 'micro' },
          { id: 'gas', text: 'How does a higher gas price change one commuter\'s driving?', bucket: 'micro' },
          { id: 'passes', text: 'How does a ski-pass sale change the number of passes sold?', bucket: 'micro' },
          { id: 'inflation', text: 'What causes inflation across the whole country?', bucket: 'macro' },
          { id: 'unemployment', text: 'Why does the national unemployment rate rise in a recession?', bucket: 'macro' },
          { id: 'gdp', text: 'How do Federal Reserve interest rate changes affect total GDP?', bucket: 'macro' },
        ],
        hint: 'Is the question about one decision-maker or one market, or about totals for the entire economy?',
        explanation: 'Hiring at one shop, one commuter\'s choices and sales in one market are microeconomic questions. Inflation, national unemployment and total GDP describe the whole economy, so they belong to macroeconomics.',
      },
      {
        type: 'sim',
        prompt: 'You have $1,000 for the month. Your lease requires at least $450 in rent, you need at least $200 for food, and you want to save at least 10%. Assign every dollar.',
        formula: 'budget',
        params: {
          totalBudget: 1000,
          unit: '$',
          categories: [
            { id: 'rent', label: 'Rent' },
            { id: 'food', label: 'Food' },
            { id: 'fun', label: 'Fun' },
            { id: 'savings', label: 'Savings' },
          ],
        },
        goalText: 'Rent at least $450, food at least $200, savings at least $100, and a Remaining Balance of exactly $0.',
        controls: [
          { id: 'rent', label: 'Rent', min: 0, max: 700, step: 25, initial: 450, unit: '$' },
          { id: 'food', label: 'Food', min: 0, max: 500, step: 25, initial: 300, unit: '$' },
          { id: 'fun', label: 'Fun', min: 0, max: 500, step: 25, initial: 300, unit: '$' },
          { id: 'savings', label: 'Savings', min: 0, max: 500, step: 25, initial: 0, unit: '$' },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_rent: { min: 45 },
          pct_food: { min: 20 },
          pct_savings: { min: 10 },
        },
        solution: { rent: 450, food: 250, fun: 200, savings: 100 },
        hint: 'You start $50 over budget with nothing saved. Every dollar you add to savings has to come out of another category.',
        explanation: 'One plan is $450 rent, $250 food, $200 fun and $100 savings. The budget constraint makes trade-offs unavoidable: each extra $25 of fun costs exactly $25 of food or savings, which is the opportunity cost of that fun.',
      },
    ],
  },
  {
    courseId: 'econ-1',
    session: 2,
    title: 'Demand and Supply Curves',
    skill: 'Read a supply and demand graph and tell a movement along the demand curve apart from a shift of the whole curve.',
    brief: 'The law of demand says that, other things equal (ceteris paribus), a higher price lowers the quantity buyers want. A demand curve slopes downward; a supply curve slopes upward because higher prices make selling more worthwhile. A change in the good\'s own price moves you along the curve. A change in anything else, such as income, tastes, population, expectations or the prices of related goods, shifts the whole curve.',
    source: 'OpenStax, Principles of Economics 3e, Ch. 3 (3.1 Demand, Supply, and Equilibrium in Markets; 3.2 Shifts in Demand and Supply).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Other things equal, the price of ski passes rises. What happens in the market for ski passes?',
        choices: [
          'The demand curve shifts to the right',
          'The quantity demanded rises',
          'The supply curve shifts to the left',
          'The quantity demanded falls',
        ],
        answer: 3,
        hint: 'Only the good\'s own price changed. Does that move buyers along the existing curve, or move the whole curve?',
        explanation: 'By the law of demand, a higher price lowers the quantity demanded: a movement up and to the left along the same demand curve. The curve itself shifts only when some factor other than the good\'s own price changes.',
      },
      {
        type: 'sort',
        prompt: 'Sort each event by whether it causes a movement along the demand curve or a shift of the whole demand curve for the good named.',
        buckets: [
          { id: 'move', label: 'Movement along the curve' },
          { id: 'shift', label: 'Shift of the demand curve' },
        ],
        items: [
          { id: 'passprice', text: 'Ski-pass prices drop, so more students buy passes', bucket: 'move' },
          { id: 'coffeeprice', text: 'Coffee prices rise, so people buy fewer cups of coffee', bucket: 'move' },
          { id: 'income', text: 'Household incomes rise, so people want more restaurant meals', bucket: 'shift' },
          { id: 'tea', text: 'Tea prices rise, so people want more coffee at every price', bucket: 'shift' },
          { id: 'trend', text: 'A viral video makes a snack more popular', bucket: 'shift' },
          { id: 'pop', text: 'The Reno area\'s population grows, raising demand for housing', bucket: 'shift' },
        ],
        hint: 'If the change is the price of the very good being bought, buyers slide along the curve. Anything else changes how much they want at every price.',
        explanation: 'A change in the good\'s own price causes a movement along its demand curve. Income (for a normal good), the price of a substitute such as tea, tastes and population are non-price factors, so they shift the whole curve.',
      },
      {
        type: 'diagram',
        prompt: 'Label the numbered parts of this market graph. Price is on the vertical axis and quantity on the horizontal axis.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Axes
            { tag: 'line', x1: 50, y1: 22, x2: 50, y2: 195, stroke: MUTED, strokeWidth: 2 },
            { tag: 'line', x1: 50, y1: 195, x2: 342, y2: 195, stroke: MUTED, strokeWidth: 2 },
            { tag: 'text', x: 58, y: 20, text: 'Price ($)', fill: MUTED, fontSize: 11, textAnchor: 'start' },
            { tag: 'text', x: 342, y: 212, text: 'Quantity', fill: MUTED, fontSize: 11, textAnchor: 'end' },
            // Guide lines from equilibrium to axes
            { tag: 'line', x1: 50, y1: 112.5, x2: 195, y2: 112.5, stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '4,4' },
            { tag: 'line', x1: 195, y1: 112.5, x2: 195, y2: 195, stroke: MUTED, strokeWidth: 1.5, strokeDasharray: '4,4' },
            // Downward-sloping and upward-sloping curves
            { tag: 'line', x1: 70, y1: 45, x2: 320, y2: 180, stroke: CYAN, strokeWidth: 4 },
            { tag: 'line', x1: 70, y1: 180, x2: 320, y2: 45, stroke: AMBER, strokeWidth: 4 },
            { tag: 'circle', cx: 195, cy: 112.5, r: 6, fill: MINT, stroke: INK, strokeWidth: 1.5 },
          ],
        },
        hotspots: [
          { id: 'demand', x: 290, y: 164, label: 'Demand curve' },
          { id: 'supply', x: 290, y: 61, label: 'Supply curve' },
          { id: 'eq', x: 195, y: 112, label: 'Equilibrium point' },
          { id: 'pstar', x: 50, y: 112, label: 'Equilibrium price' },
          { id: 'qstar', x: 195, y: 195, label: 'Equilibrium quantity' },
        ],
        distractors: ['Price ceiling', 'Surplus'],
        hint: 'Buyers want more when prices are low, so their curve falls from left to right. Read across to the price axis and down to the quantity axis from where the curves cross.',
        explanation: 'The downward-sloping line is demand and the upward-sloping line is supply. They cross at the equilibrium point; reading across gives the equilibrium price and reading down gives the equilibrium quantity, where buyers want exactly what sellers offer.',
      },
    ],
  },
  {
    courseId: 'econ-1',
    session: 3,
    title: 'Finding Market Equilibrium',
    skill: 'Find the market-clearing price where quantity supplied equals quantity demanded, and predict how surpluses and shortages push price.',
    brief: 'A market is in equilibrium at the price where the quantity buyers want equals the quantity sellers offer. Above that price there is a surplus: unsold goods pile up and sellers cut prices. Below it there is a shortage: buyers compete for too few goods and prices rise. These pressures push a free market toward equilibrium. Here you will work with an illustrative market for weekend bike rentals around Reno, where demand is Qd = 120 - 4P and supply is Qs = 6P - 30.',
    source: 'OpenStax, Principles of Economics 3e, Ch. 3 (3.1 Demand, Supply, and Equilibrium in Markets; 3.4 Price Ceilings and Price Floors).',
    steps: [
      {
        type: 'quiz',
        prompt: 'At a price of $25 per day, shops offer 120 bike rentals but riders want only 20. What is this situation called, and what tends to happen next?',
        choices: [
          'A shortage; shops raise their prices',
          'A surplus; shops cut their prices',
          'Equilibrium; nothing changes',
          'A surplus; shops raise their prices',
        ],
        answer: 1,
        hint: 'Compare quantity supplied with quantity demanded. What would a shop with idle bikes do to attract riders?',
        explanation: 'Quantity supplied (120) exceeds quantity demanded (20), so there is a surplus of 100 rentals. Shops with idle bikes cut prices, which raises quantity demanded and lowers quantity supplied until the gap closes.',
      },
      {
        type: 'sim',
        prompt: 'Adjust the daily rental price until the market clears. Watch the surplus (+) or shortage (-) readout.',
        formula: 'equilibrium',
        params: BIKE_MARKET,
        goalText: 'Find the price where quantity supplied equals quantity demanded (surplus/shortage = 0).',
        controls: [
          { id: 'price', label: 'Price per day', min: 0, max: 30, step: 1, initial: 25, unit: '$' },
        ],
        check: { gap: { min: 0, max: 0 } },
        solution: { price: 15 },
        hint: 'A positive readout means a surplus, so the price is too high; a negative readout means a shortage. You can also set 120 - 4P equal to 6P - 30 and solve for P.',
        explanation: 'Setting 120 - 4P = 6P - 30 gives 150 = 10P, so P = $15. At that price both quantities are 60 rentals: the market clears, with no surplus and no shortage.',
      },
      {
        type: 'sort',
        prompt: 'Sort each situation by whether it describes a surplus or a shortage.',
        buckets: [
          { id: 'surplus', label: 'Surplus (Qs > Qd)' },
          { id: 'shortage', label: 'Shortage (Qd > Qs)' },
        ],
        items: [
          { id: 'above', text: 'The price is set above the equilibrium price', bucket: 'surplus' },
          { id: 'piles', text: 'Unsold inventory piles up in warehouses', bucket: 'surplus' },
          { id: 'floor', text: 'A binding price floor, set above equilibrium', bucket: 'surplus' },
          { id: 'below', text: 'The price is set below the equilibrium price', bucket: 'shortage' },
          { id: 'lines', text: 'Long lines form and shelves are empty', bucket: 'shortage' },
          { id: 'ceiling', text: 'A binding price ceiling, set below equilibrium', bucket: 'shortage' },
        ],
        hint: 'A price that is too high makes buyers want less and sellers offer more. A price that is too low does the opposite.',
        explanation: 'Prices above equilibrium, including binding price floors, create surpluses and unsold goods. Prices below equilibrium, including binding price ceilings, create shortages, lines and empty shelves.',
      },
    ],
  },
  {
    courseId: 'econ-1',
    session: 4,
    title: 'Who Really Pays a Tax? Elasticity and Incidence',
    skill: 'Show how a per-unit tax changes the equilibrium, and explain how price elasticity decides whether buyers or sellers bear more of it.',
    brief: 'Price elasticity of demand measures how strongly quantity demanded responds to price. Demand is inelastic when buyers have few substitutes or need the good, and elastic when close substitutes are easy to find. Elasticity also decides who really pays a tax. Whoever the law says must pay, the burden (the tax incidence) is shared between buyers and sellers, and the side that is less responsive to price bears more of it.',
    source: 'OpenStax, Principles of Economics 3e, Ch. 5 (5.1 Price Elasticity of Demand and Price Elasticity of Supply; 5.3 Elasticity and Pricing, tax incidence).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A new law says sellers must send the government $5 for every unit they sell. Who ends up bearing the cost of the tax?',
        choices: [
          'Only sellers, because the law names them',
          'Only buyers, because sellers always pass on the full tax',
          'Buyers and sellers share it, depending on their price elasticities',
          'Nobody, because the government collects it',
        ],
        answer: 2,
        hint: 'After the tax, the price buyers pay and the price sellers keep can both change. Which side can more easily walk away from the market?',
        explanation: 'Who writes the check (statutory incidence) does not decide who bears the burden (economic incidence). The tax drives a wedge between the price buyers pay and the price sellers keep, and the less price-responsive side absorbs the larger share.',
      },
      {
        type: 'sim',
        prompt: 'Back in the bike-rental market (equilibrium $15, 60 rentals), a $5 per-rental tax is placed on shops. Set the tax to $5, then find the new market-clearing price that riders pay.',
        formula: 'equilibrium',
        params: BIKE_MARKET,
        goalText: 'With a $5 tax on sellers, find the price where the market clears again (surplus/shortage = 0).',
        controls: [
          { id: 'price', label: 'Price riders pay', min: 0, max: 30, step: 1, initial: 15, unit: '$' },
          { id: 'tax', label: 'Tax per rental', min: 0, max: 10, step: 1, initial: 0, unit: '$' },
        ],
        check: { gap: { min: 0, max: 0 }, qd: { min: 48, max: 48 } },
        solution: { price: 18, tax: 5 },
        hint: 'Sellers now keep only the price minus the tax, so supply shrinks and a surplus or shortage appears. Raise the price a dollar at a time until it closes.',
        explanation: 'Solving 120 - 4P = 6(P - 5) - 30 gives P = $18 and 48 rentals. Riders pay $3 more than before and shops keep $13, $2 less, so buyers bear 60% of the tax. Buyers carry more here because demand is less price-responsive than supply.',
      },
      {
        type: 'sort',
        prompt: 'Sort each good by whether its demand tends to be price-inelastic or price-elastic.',
        buckets: [
          { id: 'inelastic', label: 'Inelastic (few substitutes)' },
          { id: 'elastic', label: 'Elastic (easy substitutes)' },
        ],
        items: [
          { id: 'insulin', text: 'Insulin for a person with diabetes', bucket: 'inelastic' },
          { id: 'gas', text: 'Gasoline in the short run', bucket: 'inelastic' },
          { id: 'salt', text: 'Table salt', bucket: 'inelastic' },
          { id: 'water', text: 'One brand of bottled water among many', bucket: 'elastic' },
          { id: 'cereal', text: 'One particular brand of breakfast cereal', bucket: 'elastic' },
          { id: 'vacation', text: 'Vacation trips by air', bucket: 'elastic' },
        ],
        hint: 'Ask how easily a buyer could switch to something else, put the purchase off, or do without if the price jumped.',
        explanation: 'Necessities with no close substitutes, like insulin, short-run gasoline and salt (a tiny share of spending), have inelastic demand. A single brand among many competitors, or a postponable luxury like a vacation flight, has elastic demand. When demand is less elastic than supply, buyers bear most of a tax.',
      },
    ],
  },
]);
