// Course nursing-5 "NUTR 121 · Human Nutrition & Preventive Health" (Nursing / Nutrition, Silver Core CO4).
// Four preventive nutrition mini-lessons: macronutrients, micronutrients, Nutrition Facts labels, therapeutic & lifecycle diets.
// Educational practice only; individualized medical nutrition therapy follows a registered dietitian or clinician.
// Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#132842';
const CARD = '#0f2238';
const CYAN = '#38bdf8';
const AMBER = '#f5b942';
const MINT = '#34d399';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'nursing-5',
    session: 1,
    title: 'Macronutrients, Energy Balance & Glycemic Response',
    skill: 'Calculate energy from carbohydrate, protein, and fat grams, distinguish essential amino acids, and explain fiber\'s glycemic impact.',
    brief: 'Carbohydrates and proteins supply 4 kcal per gram, while lipids (fats) supply 9 kcal per gram. Acceptable Macronutrient Distribution Ranges (AMDR) for adults are 45–65% of calories from carbohydrates, 10–35% from protein, and 20–35% from fat. Complete proteins supply all nine essential amino acids the body cannot synthesize. Viscous soluble fiber slows gastric emptying and blunts rapid post-meal blood glucose spikes compared with refined starches and sugary drinks.',
    source: 'USDA & HHS, Dietary Guidelines for Americans (2020–2025); University of Hawaiʻi at Mānoa, Human Nutrition (OER), ch. 4–6; NIH MedlinePlus, "Carbohydrates", "Dietary Fats", "Protein in Diet".',
    steps: [
      {
        type: 'quiz',
        prompt: 'A campus grain bowl contains 50 g of available carbohydrate, 25 g of protein, and 10 g of fat. Using standard Atwater factors (4, 4, and 9 kcal/g), how many kilocalories does it provide?',
        choices: [
          '340 kcal',
          '390 kcal',
          '440 kcal',
          '565 kcal',
        ],
        answer: 1,
        hint: 'Multiply carbs and protein each by 4 kcal/g, multiply fat by 9 kcal/g, and sum the three numbers.',
        explanation: '50 g carbs × 4 = 200 kcal; 25 g protein × 4 = 100 kcal; 10 g fat × 9 = 90 kcal. Total = 200 + 100 + 90 = 390 kcal. Fat is more than twice as energy-dense per gram as carbohydrate or protein.',
      },
      {
        type: 'sort',
        prompt: 'Sort each nutrient trait or food example into its primary macronutrient group.',
        buckets: [
          { id: 'carb', label: 'Carbohydrates & Fiber' },
          { id: 'prot', label: 'Proteins' },
          { id: 'fat', label: 'Lipids (Fats)' },
        ],
        items: [
          { id: 'c1', text: 'Soluble oat beta-glucan that slows glucose absorption and lowers LDL', bucket: 'carb' },
          { id: 'c2', text: 'Primary fuel stored as hepatic and skeletal-muscle glycogen (4 kcal/g)', bucket: 'carb' },
          { id: 'p1', text: 'Supplies nine essential amino acids needed for tissue repair and enzymes', bucket: 'prot' },
          { id: 'p2', text: 'Soy, eggs, and beans-plus-rice combinations supplying complementary amino acids', bucket: 'prot' },
          { id: 'f1', text: 'Energy-dense 9 kcal/g macronutrient aiding absorption of vitamins A, D, E, and K', bucket: 'fat' },
          { id: 'f2', text: 'Omega-3 polyunsaturated fatty acids from walnuts, flaxseed, and salmon', bucket: 'fat' },
        ],
        hint: 'Match energy density (4 vs 9 kcal/g), fiber/glycogen, essential amino acids, and fat-soluble vitamin transport to each group.',
        explanation: 'Carbohydrates supply 4 kcal/g plus fiber that moderates glycemic response; proteins provide 4 kcal/g and essential amino acids for structural and enzymatic work; lipids provide 9 kcal/g, essential fatty acids, and a carrier for fat-soluble vitamins.',
      },
      {
        type: 'sim',
        prompt: 'Assemble a balanced 600 kcal lunch plate by choosing grams of carbohydrate, protein, and fat. Aim for 580–620 total kcal, at least 120 kcal from protein (>= 30 g), and 120–200 kcal from fat (~20–33% of total energy).',
        goalText: 'Total 580–620 kcal, Protein >= 120 kcal, and Fat 120–200 kcal.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'kcal', label: 'Total Meal Energy', bias: 0, weights: { carbsG: 4, proteinG: 4, fatG: 9 }, unit: 'kcal', decimals: 0, gaugeMax: 900 },
            { id: 'proteinKcal', label: 'Protein Energy', bias: 0, weights: { proteinG: 4 }, unit: 'kcal', decimals: 0, gaugeMax: 300 },
            { id: 'fatKcal', label: 'Fat Energy', bias: 0, weights: { fatG: 9 }, unit: 'kcal', decimals: 0, gaugeMax: 400 },
          ],
        },
        controls: [
          { id: 'carbsG', label: 'Carbohydrates (g)', min: 20, max: 120, step: 5, initial: 100 },
          { id: 'proteinG', label: 'Protein (g)', min: 5, max: 60, step: 5, initial: 10 },
          { id: 'fatG', label: 'Fat (g)', min: 5, max: 45, step: 5, initial: 35 },
        ],
        check: {
          kcal: { min: 580, max: 620 },
          proteinKcal: { min: 120 },
          fatKcal: { min: 120, max: 200 },
        },
        solution: { carbsG: 75, proteinG: 30, fatG: 20 },
        hint: 'Start by raising protein to at least 30 g (120 kcal) and cutting fat down near 15–20 g (135–180 kcal), then adjust carbohydrates so the total lands right around 600 kcal.',
        explanation: 'At 75 g carbs (300 kcal, 50%), 30 g protein (120 kcal, 20%), and 20 g fat (180 kcal, 30%), the meal hits exactly 600 kcal with every macronutrient comfortably inside adult AMDR guidelines.',
      },
    ],
  },
  {
    courseId: 'nursing-5',
    session: 2,
    title: 'Micronutrients, Electrolytes & Deficiency Prevention',
    skill: 'Distinguish fat- from water-soluble vitamins, pair synergistic micronutrients, and explain sodium-potassium fluid balance.',
    brief: 'Vitamins and minerals yield zero calories yet act as indispensable coenzymes, antioxidants, and structural ions. Fat-soluble vitamins (A, D, E, K) are stored in the liver and adipose tissue, so megadose supplements carry higher toxicity risk; water-soluble vitamins (B-complex, vitamin C) dissolve in body water and excess amounts are largely excreted in urine. Key preventive nutrients include iron for oxygen transport, vitamin D and calcium for bone health, folate for neural tube development, and potassium to counter excess dietary sodium.',
    source: 'NIH Office of Dietary Supplements (ods.od.nih.gov), Fact Sheets for Health Professionals; University of Hawaiʻi, Human Nutrition (OER), ch. 9–11; NIH MedlinePlus, "Vitamins & Minerals".',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each vitamin or clinical property into Fat-soluble (A, D, E, K) or Water-soluble (B-complex, C).',
        buckets: [
          { id: 'fat', label: 'Fat-soluble (A, D, E, K)' },
          { id: 'water', label: 'Water-soluble (B-complex, C)' },
        ],
        items: [
          { id: 'f1', text: 'Vitamin D (aids intestinal calcium absorption and bone mineralization)', bucket: 'fat' },
          { id: 'f2', text: 'Vitamin K (essential for hepatic synthesis of blood clotting factors)', bucket: 'fat' },
          { id: 'f3', text: 'Stored in adipose and liver tissue; high-dose supplements risk toxicity', bucket: 'fat' },
          { id: 'w1', text: 'Folate / Vitamin B9 (prevents neural tube defects in early pregnancy)', bucket: 'water' },
          { id: 'w2', text: 'Vitamin C (supports collagen synthesis and enhances non-heme iron uptake)', bucket: 'water' },
          { id: 'w3', text: 'Vitamin B12 (supports red blood cell maturation and myelin maintenance)', bucket: 'water' },
        ],
        hint: 'Remember the acronym ADEK for fat-soluble vitamins; all B vitamins (including folate and B12) and vitamin C are water-soluble.',
        explanation: 'Vitamins A, D, E, and K require dietary fat and bile for absorption and accumulate in body stores. B-complex vitamins (like folate and B12) and vitamin C circulate in watery compartments and require regular dietary replenishment.',
      },
      {
        type: 'quiz',
        prompt: 'A college runner who eats a plant-based diet has mild iron-deficiency anemia. Which meal pairing best boosts absorption of plant (non-heme) iron?',
        choices: [
          'Spinach and lentil salad dressed with lemon juice and red bell peppers (vitamin C)',
          'Oatmeal paired with a double espresso and a calcium supplement taken together',
          'White rice paired with plain black tea right during the meal',
          'Skipping citrus fruit so stomach acid stays neutral',
        ],
        answer: 0,
        hint: 'Which water-soluble vitamin chemically reduces ferric iron into the more absorbable ferrous form in the gut?',
        explanation: 'Vitamin C (ascorbic acid) in citrus and bell peppers substantially increases absorption of non-heme iron from beans and greens. Conversely, polyphenols in strong tea/coffee and large simultaneous calcium doses can inhibit non-heme iron uptake.',
      },
      {
        type: 'quiz',
        prompt: 'Why do preventive health guidelines emphasize both lowering excess dietary sodium AND increasing dietary potassium from whole foods?',
        choices: [
          'Potassium completely replaces sodium in table salt with identical blood-pressure effects',
          'Excess sodium promotes fluid retention and higher vascular pressure, whereas potassium helps blunt sodium\'s pressor effect and supports healthy vascular tone',
          'Sodium is a fat-soluble vitamin that accumulates in liver tissue',
          'Potassium prevents all forms of iron-deficiency anemia',
        ],
        answer: 1,
        hint: 'Think of sodium and potassium as balancing electrolytes across extracellular and intracellular fluid compartments.',
        explanation: 'High sodium intake expands extracellular fluid volume and raises blood pressure; potassium-rich foods (beans, leafy greens, potatoes, fruit) promote renal sodium excretion and vascular relaxation. (Patients with advanced kidney disease must individualize potassium with a clinician.)',
      },
    ],
  },
  {
    courseId: 'nursing-5',
    session: 3,
    title: 'Reading Nutrition Facts Labels & Dietary Guidelines',
    skill: 'Navigate FDA Nutrition Facts label sections, apply the 5%/20% Daily Value rule, and scale nutrients for multi-serving packages.',
    brief: 'The updated FDA Nutrition Facts label highlights servings per container and calories in bold so shoppers can scale nutrition to what they actually eat. Added sugars appear indented beneath total sugars to separate naturally occurring fruit or milk sugars from syrups and sweeteners added during processing. Use the quick % Daily Value (% DV) rule: 5% DV or less is considered low (ideal for sodium, saturated fat, and added sugars), while 20% DV or more is considered high (ideal for dietary fiber, calcium, potassium, and iron).',
    source: 'U.S. Food and Drug Administration (fda.gov), "How to Understand and Use the Nutrition Facts Label"; USDA & HHS, Dietary Guidelines for Americans (2020–2025).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This simplified FDA Nutrition Facts panel breaks a package label into four key decision zones. Match each numbered marker to the label feature it marks.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 15, text: 'FDA Nutrition Facts Panel Zones', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // outer label card centered horizontally
            { tag: 'rect', x: 74, y: 24, width: 212, height: 184, rx: 6, fill: CARD, stroke: INK, strokeWidth: 2 },
            // Zone 1 band: servings header
            { tag: 'rect', x: 82, y: 32, width: 196, height: 32, rx: 3, fill: '#1e3a5f', stroke: CYAN, strokeWidth: 1.5 },
            // bold divider bar
            { tag: 'rect', x: 82, y: 68, width: 196, height: 6, fill: INK },
            // Zone 2 band: calories row
            { tag: 'rect', x: 82, y: 78, width: 196, height: 34, rx: 3, fill: '#1e3a5f', stroke: AMBER, strokeWidth: 1.5 },
            // medium divider
            { tag: 'rect', x: 82, y: 116, width: 196, height: 3, fill: MUTED },
            // Zone 3 left block: saturated fat, sodium, added sugars lines
            { tag: 'rect', x: 82, y: 124, width: 126, height: 76, rx: 3, fill: '#162f4a', stroke: ROSE, strokeWidth: 1.5 },
            { tag: 'line', x1: 90, y1: 144, x2: 198, y2: 144, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 90, y1: 164, x2: 198, y2: 164, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 98, y1: 184, x2: 198, y2: 184, stroke: ROSE, strokeWidth: 2 },
            // Zone 4 right column: % Daily Value column
            { tag: 'rect', x: 214, y: 124, width: 64, height: 76, rx: 3, fill: '#14532d', stroke: MINT, strokeWidth: 1.5 },
            // side hint text outside card well clear of all hotspots
            { tag: 'text', x: 36, y: 112, text: 'Top-to-', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 36, y: 126, text: 'bottom', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 324, y: 162, text: '5% / 20%', fill: MINT, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'servings', label: 'Serving size & servings per container', x: 180, y: 48 },
          { id: 'calories', label: 'Calories per single serving', x: 180, y: 95 },
          { id: 'nutrients', label: 'Nutrients to limit (sat. fat, added sugars)', x: 144, y: 162 },
          { id: 'dv', label: '% Daily Value column (5% low / 20% high)', x: 246, y: 162 },
        ],
        distractors: ['Sell-by expiration date', 'UPC barcode'],
        hint: 'Read the label from top to bottom: serving count first, large calorie line second, indented nutrient rows on the lower left, and the percentage column on the lower right.',
        explanation: 'Always check serving size and servings per container first because every number below scales to one serving. Then inspect calories, check nutrients like saturated fat and added sugars, and scan the right-hand % Daily Value column with the 5%/20% guide.',
      },
      {
        type: 'quiz',
        prompt: 'A bottle of sweetened iced tea lists "2.5 servings per container", 110 kcal per serving, and 16 g of added sugars per serving. If you drink the whole bottle, how much energy and added sugar do you consume?',
        choices: [
          '110 kcal and 16 g added sugars',
          '220 kcal and 32 g added sugars',
          '275 kcal and 40 g added sugars',
          '550 kcal and 80 g added sugars',
        ],
        answer: 2,
        hint: 'Multiply both per-serving values by the total number of servings in the container (2.5).',
        explanation: '110 kcal × 2.5 = 275 kcal, and 16 g × 2.5 = 40 g of added sugars—already 80% of the FDA\'s 50 g daily reference limit (10% of a 2,000 kcal diet) from a single bottle.',
      },
      {
        type: 'sort',
        prompt: 'Using the FDA 5% / 20% Daily Value rule, sort each label reading into Low source (<= 5% DV) or High source (>= 20% DV).',
        buckets: [
          { id: 'low', label: 'Low source (<= 5% DV)' },
          { id: 'high', label: 'High source (>= 20% DV)' },
        ],
        items: [
          { id: 'l1', text: 'Sodium: 4% DV in plain unsalted rolled oats', bucket: 'low' },
          { id: 'l2', text: 'Saturated fat: 3% DV in grilled skinless chicken breast', bucket: 'low' },
          { id: 'l3', text: 'Added sugars: 0% DV in plain Greek yogurt', bucket: 'low' },
          { id: 'h1', text: 'Dietary fiber: 28% DV in a cup of black beans', bucket: 'high' },
          { id: 'h2', text: 'Sodium: 34% DV in a single cup of instant ramen noodles', bucket: 'high' },
          { id: 'h3', text: 'Calcium: 25% DV in a serving of fortified soy milk', bucket: 'high' },
        ],
        hint: 'Remember: 5% DV or less is "low" and 20% DV or more is "high"—whether that is helpful or cautionary depends on the nutrient.',
        explanation: 'Aim for low % DV (<= 5%) on saturated fat, sodium, and added sugars, and high % DV (>= 20%) on fiber, calcium, potassium, iron, and vitamin D. The 5%/20% shortcut lets shoppers compare packages in seconds.',
      },
    ],
  },
  {
    courseId: 'nursing-5',
    session: 4,
    title: 'Therapeutic Diets, High-Desert Hydration & Lifecycle Nutrition',
    skill: 'Apply DASH blood-pressure principles, manage hydration in arid high-elevation climates, and adapt key nutrients across life stages.',
    brief: 'Preventive nutrition adapts to clinical goals, climate, and life stage. The NIH-developed DASH pattern lowers blood pressure by pairing potassium-, magnesium-, and calcium-rich produce, legumes, whole grains, and low-fat dairy with sodium limits (<= 2,300 mg/day, or <= 1,500 mg/day for tighter control). In Nevada\'s arid high-desert (~4,500 ft in Reno), low humidity and altitude raise insensible fluid loss from breathing and rapid sweat evaporation. Across the lifespan, folate and iron surge in pregnancy, while older adults need steady protein, vitamin D, calcium, and B12 to protect muscle and bone.',
    source: 'NIH NHLBI, "DASH Eating Plan" (nhlbi.nih.gov); USDA & HHS, Dietary Guidelines for Americans (Lifecycle Chapters); National Academies, Dietary Reference Intakes for Water & Electrolytes.',
    steps: [
      {
        type: 'sort',
        prompt: 'Sort each everyday meal choice by whether it aligns with or works against the DASH eating pattern for blood pressure control.',
        buckets: [
          { id: 'dash', label: 'Aligns with DASH' },
          { id: 'against', label: 'Works against DASH' },
        ],
        items: [
          { id: 'd1', text: 'Seasoning roasted vegetables and lentils with garlic, cumin, and lemon instead of salt', bucket: 'dash' },
          { id: 'd2', text: 'Choosing unsalted almonds, berries, and low-fat plain yogurt for an afternoon snack', bucket: 'dash' },
          { id: 'd3', text: 'Swapping white bread for whole-grain oats and adding leafy spinach at lunch', bucket: 'dash' },
          { id: 'a1', text: 'Eating a deli-meat sub with pickles, cheese sauce, and salted chips (1,900 mg sodium)', bucket: 'against' },
          { id: 'a2', text: 'Drinking two 16-oz sugar-sweetened sodas daily alongside fast-food fries', bucket: 'against' },
          { id: 'a3', text: 'Relying on canned cream soups and cured bacon as routine dinner staples', bucket: 'against' },
        ],
        hint: 'DASH emphasizes fruits, vegetables, whole grains, beans, nuts, and low-fat dairy while limiting sodium, cured meats, saturated fat, and sugary drinks.',
        explanation: 'Whole plant foods and unsalted seasonings deliver potassium, magnesium, calcium, and fiber that work together to reduce blood pressure. Processed meats, fast food, and salty canned soups pack heavy sodium loads that raise arterial pressure.',
      },
      {
        type: 'quiz',
        prompt: 'A student moves to Reno (~4,500 ft elevation, low desert humidity) and notices headaches and dark-yellow urine after afternoon walks despite rarely feeling drenched in sweat. What is the best physiological explanation?',
        choices: [
          'High elevation stops sweat glands from functioning altogether',
          'Dry air evaporates sweat almost instantly and increases respiratory water loss, so fluid deficits build quietly before intense thirst kicks in',
          'Drinking plain water at altitude causes rapid dehydration',
          'Dark-yellow urine indicates excess hydration and low sodium intake',
        ],
        answer: 1,
        hint: 'Consider what low humidity and drier inhaled air do to skin evaporation and each exhaled breath.',
        explanation: 'In dry, high-elevation air, sweat evaporates rapidly off the skin without visible dripping, and warming/humidifying dry inhaled air increases respiratory water loss. Steady fluid intake and monitoring pale-straw urine color help prevent mild dehydration.',
      },
      {
        type: 'sim',
        prompt: 'Build a daily DASH-aligned sodium plan under the stricter 1,500 mg/day target. Keep total sodium at or below 1,500 mg (Remaining >= 0) while giving Lunch and Dinner each at least 20% of the budget, Breakfast at least 10%, and Snacks at most 15%.',
        goalText: 'Total sodium <= 1,500 mg (Remaining >= 0); Breakfast >= 10%, Lunch >= 20%, Dinner >= 20%, Snacks <= 15%.',
        formula: 'budget',
        params: {
          totalBudget: 1500,
          unit: 'mg',
          categories: [
            { id: 'breakfast', label: 'Breakfast' },
            { id: 'lunch', label: 'Lunch' },
            { id: 'dinner', label: 'Dinner' },
            { id: 'snacks', label: 'Snacks' },
          ],
        },
        controls: [
          { id: 'breakfast', label: 'Breakfast sodium (mg)', min: 50, max: 600, step: 50, initial: 500 },
          { id: 'lunch', label: 'Lunch sodium (mg)', min: 100, max: 800, step: 50, initial: 700 },
          { id: 'dinner', label: 'Dinner sodium (mg)', min: 100, max: 800, step: 50, initial: 750 },
          { id: 'snacks', label: 'Snacks sodium (mg)', min: 0, max: 500, step: 50, initial: 350 },
        ],
        check: {
          remaining: { min: 0 },
          pct_breakfast: { min: 10 },
          pct_lunch: { min: 20 },
          pct_dinner: { min: 20 },
          pct_snacks: { max: 15 },
        },
        solution: { breakfast: 250, lunch: 450, dinner: 500, snacks: 150 },
        hint: 'The starting day totals 2,300 mg (800 mg over target). Trim salty snacks down to 150–200 mg and shift lunch and dinner to around 400–500 mg each.',
        explanation: 'At 250 mg breakfast, 450 mg lunch, 500 mg dinner, and 150 mg snacks, total sodium is 1,350 mg—safely under the 1,500 mg DASH goal with room to spare. Most dietary sodium comes from restaurant and packaged foods rather than the home salt shaker.',
      },
    ],
  },
]);
