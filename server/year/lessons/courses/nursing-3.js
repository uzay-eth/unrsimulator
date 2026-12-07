// Wave 3B CLASS lane — nursing-3 "Community Health Practicum" (tier 3, intro-college mini-game lessons).
// Schema, SVG allow-list and SIM_FORMULAS: shared/class-games.js + server/year/lessons/validate.js.
// All synthetic budgets, scores, volumes and rates are labeled illustrative in the lesson text.

export default Object.freeze([
  {
    courseId: "nursing-3",
    session: 1,
    title: "Levels of Prevention in Public Health",
    skill: "Classify community interventions as primary, secondary, or tertiary prevention.",
    brief: "Public health works at three levels of prevention. Primary prevention stops disease or injury before it occurs — vaccinations, seatbelt laws, clean water, smoking cessation. Secondary prevention catches disease early through screening — mammography, blood-pressure checks, STI testing — when treatment works best. Tertiary prevention manages established disease to reduce complications and restore function — cardiac rehab after a heart attack, diabetes self-management education. Community health nurses plan across all three levels, and many upstream investments, such as childhood vaccination, avert illness at low cost or even save money.",
    source: "Kisling, L. A. & Das, J. M., 'Prevention Strategies', StatPearls, NCBI Bookshelf (ncbi.nlm.nih.gov); CDC, Picture of America: Prevention (cdc.gov)",
    steps: [
      {
        type: "quiz",
        prompt: "A community clinic offers blood-pressure screening to catch hypertension early, before symptoms or organ damage appear. Which level of prevention is this?",
        choices: [
          "Secondary prevention",
          "Primary prevention",
          "Tertiary prevention",
          "Quaternary prevention"
        ],
        answer: 0,
        hint: "The disease may already be present but silent; screening finds it early — that is detection, not prevention of onset or management of complications.",
        explanation: "Secondary prevention detects disease early through screening; primary prevents onset (vaccines, seatbelts); tertiary manages established disease to prevent complications."
      },
      {
        type: "sort",
        buckets: [
          { id: "primary", label: "Primary" },
          { id: "secondary", label: "Secondary" },
          { id: "tertiary", label: "Tertiary" }
        ],
        items: [
          { id: "i1", text: "A community flu-vaccination campaign", bucket: "primary" },
          { id: "i2", text: "Mammography screening for early breast cancer", bucket: "secondary" },
          { id: "i3", text: "Cardiac rehabilitation after a heart attack", bucket: "tertiary" },
          { id: "i4", text: "Seatbelt and helmet laws", bucket: "primary" },
          { id: "i5", text: "Diabetes self-management education for diagnosed patients", bucket: "tertiary" }
        ],
        prompt: "Sort each intervention into primary, secondary, or tertiary prevention.",
        hint: "Primary stops disease before it starts, secondary catches it early through screening, tertiary manages it after diagnosis.",
        explanation: "Primary = prevent onset (vaccines, injury laws); secondary = screen for early disease (mammography, BP checks); tertiary = treat and manage established disease to limit complications."
      },
      {
        type: "sim",
        formula: "budget",
        prompt: "Allocate a $100k community prevention budget (illustrative) so primary prevention meets the program's 40% target and nothing is overspent.",
        goalText: "Give primary prevention at least 40% of the $100k budget (illustrative program target) while keeping the remaining balance at zero or positive across secondary and tertiary.",
        hint: "Move money upstream until the primary share reaches the target, then split the rest between screening and disease management.",
        explanation: "Shifting dollars upstream to primary prevention (here at least $40k) aims to stop illness before it starts, while secondary and tertiary funds still cover people who are already sick. The 40% target is illustrative.",
        params: {
          totalBudget: 100,
          unit: "$k",
          categories: [
            { id: "primary", label: "Primary" },
            { id: "secondary", label: "Secondary" },
            { id: "tertiary", label: "Tertiary" }
          ]
        },
        controls: [
          { id: "primary", label: "$k: Primary prevention", min: 0, max: 100, step: 5, initial: 20 },
          { id: "secondary", label: "$k: Secondary screening", min: 0, max: 100, step: 5, initial: 50 },
          { id: "tertiary", label: "$k: Tertiary management", min: 0, max: 100, step: 5, initial: 30 }
        ],
        check: {
          pct_primary: { min: 40 },
          remaining: { min: 0 }
        },
        solution: { primary: 50, secondary: 30, tertiary: 20 }
      }
    ]
  },
  {
    courseId: "nursing-3",
    session: 2,
    title: "Epidemiology: Incidence, Prevalence & Outbreak Curves",
    skill: "Distinguish incidence from prevalence, interpret epidemic curves, and explain herd immunity.",
    brief: "Epidemiology measures disease in populations. Incidence counts new cases arising in a population at risk over a time period — a rate of flow. Prevalence counts all existing cases at a point in time — a snapshot; roughly, prevalence ≈ incidence × average disease duration, so short illnesses like flu keep prevalence low relative to yearly incidence while chronic diseases accumulate high prevalence. The epidemic curve plots cases by date of onset; its shape hints at incubation period and how the outbreak spreads. Herd immunity occurs when enough people are immune that each case infects less than one other on average, and the outbreak dies out.",
    source: "CDC, Principles of Epidemiology in Public Health Practice, 3rd ed., Lesson 3: Measures of Risk (cdc.gov)",
    steps: [
      {
        type: "quiz",
        prompt: "Disease A lasts about one week; Disease B is chronic and lasts about 20 years. Both have the same incidence (new cases per year) and steady rates. Which has the higher prevalence?",
        choices: [
          "Disease A, because short illnesses spread faster",
          "Disease B, far higher, because cases accumulate over their long duration",
          "Equal, because their incidence is equal",
          "It cannot be estimated without mortality data"
        ],
        answer: 1,
        hint: "Prevalence counts everyone sick right now: prevalence ≈ incidence × average duration.",
        explanation: "Prevalence ≈ incidence × duration (steady state, rare disease). With equal incidence, a 20-year disease has roughly 1,000 times the prevalence of a one-week disease, because each case stays in the count for so long."
      },
      {
        type: "diagram",
        prompt: "Label the index case, the early rise, the peak, and the decline on an epidemic curve.",
        hint: "Each bar counts new cases by onset date; a lone early bar comes first, then the outbreak rises, peaks, and falls as controls and immunity take hold.",
        explanation: "The epidemic curve is a histogram of cases by onset date: a lone early case (here the index case), then the rise, peak, and decline. Its pace shows the effect of interventions, and its shape hints at incubation and mode of spread.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 45, y1: 185, x2: 315, y2: 185, stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "line", x1: 45, y1: 185, x2: 45, y2: 35, stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "rect", x: 52, y: 177, width: 12, height: 8, fill: "#f2c14e" },
            { tag: "rect", x: 80, y: 177, width: 14, height: 8, fill: "#d9622b" },
            { tag: "rect", x: 96, y: 169, width: 14, height: 16, fill: "#d9622b" },
            { tag: "rect", x: 112, y: 155, width: 14, height: 30, fill: "#d9622b" },
            { tag: "rect", x: 128, y: 135, width: 14, height: 50, fill: "#d9622b" },
            { tag: "rect", x: 144, y: 105, width: 14, height: 80, fill: "#d9622b" },
            { tag: "rect", x: 160, y: 75, width: 14, height: 110, fill: "#d9622b" },
            { tag: "rect", x: 176, y: 60, width: 14, height: 125, fill: "#d9622b" },
            { tag: "rect", x: 192, y: 73, width: 14, height: 112, fill: "#d9622b" },
            { tag: "rect", x: 208, y: 95, width: 14, height: 90, fill: "#d9622b" },
            { tag: "rect", x: 224, y: 119, width: 14, height: 66, fill: "#d9622b" },
            { tag: "rect", x: 240, y: 140, width: 14, height: 45, fill: "#d9622b" },
            { tag: "rect", x: 256, y: 157, width: 14, height: 28, fill: "#d9622b" },
            { tag: "rect", x: 272, y: 169, width: 14, height: 16, fill: "#d9622b" },
            { tag: "rect", x: 288, y: 177, width: 14, height: 8, fill: "#d9622b" },
            { tag: "text", x: 50, y: 30, text: "cases", fill: "#c8d6e5", fontSize: 11, textAnchor: "start" },
            { tag: "text", x: 312, y: 203, text: "onset date", fill: "#c8d6e5", fontSize: 11, textAnchor: "end" }
          ]
        },
        hotspots: [
          { id: "index", x: 58, y: 175, label: "Index case" },
          { id: "rise", x: 135, y: 150, label: "Early rise" },
          { id: "peak", x: 183, y: 60, label: "Peak" },
          { id: "decline", x: 247, y: 155, label: "Decline" }
        ]
      },
      {
        type: "sim",
        formula: "stats",
        prompt: "Estimate a community's mean score on a 0-100 health-literacy survey within ±3 points at 95% confidence. Pilot data put the standard deviation at 15 points (illustrative). How many people must you survey?",
        goalText: "Choose the survey sample size n so the 95% margin of error (z = 1.96, sigma = 15 points, illustrative) is at most 3 points.",
        hint: "Margin of error = z × sigma / sqrt(n) — grow n until the margin of error fits inside 3 points.",
        explanation: "n ≥ (1.96 × 15 / 3)² ≈ 96.04, so at least 97 people are needed; n = 100 gives a 95% margin of error of about 2.94 points, just inside the ±3-point target.",
        params: { sigma: 15, z: 1.96, unit: "pts" },
        controls: [
          { id: "n", label: "People surveyed (n)", min: 10, max: 400, step: 1, initial: 25 }
        ],
        check: {
          moe: { max: 3 }
        },
        solution: { n: 100 }
      }
    ]
  },
  {
    courseId: "nursing-3",
    session: 3,
    title: "Social Determinants of Health & Equity Screening",
    skill: "Screen for social determinants of health (SDOH) and connect patients to resources to advance health equity.",
    brief: "Health is shaped long before a patient reaches a clinic. The social determinants of health (SDOH) are the conditions in which people are born, live, learn, work, play, worship, and age; Healthy People 2030 groups them into economic stability, education, health care access, neighborhood and built environment, and social and community context. Two patients with the same diagnosis can have very different outcomes because of these factors. Community health nurses screen for SDOH — housing instability, food insecurity, lack of transport — and connect patients to resources, because health equity often starts outside the exam room.",
    source: "Healthy People 2030, Social Determinants of Health (health.gov); CDC SDOH framework (cdc.gov)",
    steps: [
      {
        type: "quiz",
        prompt: "Which of the following is a social determinant of health (SDOH) rather than a clinical finding?",
        choices: [
          "Access to reliable transportation to medical appointments",
          "A blood type",
          "A family history of heart disease",
          "A fracture seen on X-ray"
        ],
        answer: 0,
        hint: "SDOH are the non-medical conditions of daily life — housing, food, income, education, transportation.",
        explanation: "SDOH — economic stability, education, health care access, neighborhood and built environment (housing, transport), and social context — strongly shape health outcomes; screening for them is standard in community health nursing."
      },
      {
        type: "sort",
        buckets: [
          { id: "domain", label: "SDOH domain" },
          { id: "clinical", label: "Clinical / biological factor" }
        ],
        items: [
          { id: "i1", text: "Housing instability and eviction risk", bucket: "domain" },
          { id: "i2", text: "A blood pressure reading of 160/100", bucket: "clinical" },
          { id: "i3", text: "Food insecurity in the past 12 months", bucket: "domain" },
          { id: "i4", text: "A positive strep test", bucket: "clinical" },
          { id: "i5", text: "No broadband internet for telehealth visits", bucket: "domain" }
        ],
        prompt: "Sort each item as an SDOH domain or a clinical/biological factor.",
        hint: "Ask whether the item is a condition of daily life and environment, or a finding from an exam or lab test.",
        explanation: "SDOH are environmental and social conditions (housing, food, transport, education, income); clinical factors come from exams and labs — both drive outcomes."
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "A patient screens positive for several SDOH risks, giving a composite risk score of 60 (illustrative; higher is worse). Address determinants to bring the score to 25 or below.",
        goalText: "Bring the health risk score to 25 or below (illustrative: score starts at 60; securing stable housing subtracts 15, food access 10, transportation 8, care access 12; each factor is 0, 0.5, or 1).",
        hint: "Securing stable housing lowers the score the most; each determinant you address subtracts its own weight — check the final score before submitting.",
        explanation: "Addressing housing, food, transportation, and care access reduces the composite risk score — health equity work means acting on SDOH, not only treating disease.",
        params: {
          metrics: [
            { id: "risk", label: "Health Risk Score", unit: "pts", decimals: 0, gaugeMax: 100, bias: 60, weights: { housing: -15, food: -10, transport: -8, care: -12 } }
          ]
        },
        controls: [
          { id: "housing", label: "Stable housing secured", min: 0, max: 1, step: 0.5, initial: 0 },
          { id: "food", label: "Food access secured", min: 0, max: 1, step: 0.5, initial: 0 },
          { id: "transport", label: "Transportation secured", min: 0, max: 1, step: 0.5, initial: 0 },
          { id: "care", label: "Care access secured", min: 0, max: 1, step: 0.5, initial: 0 }
        ],
        check: {
          risk: { max: 25 }
        },
        solution: { housing: 1, food: 1, transport: 1, care: 0.5 }
      }
    ]
  },
  {
    courseId: "nursing-3",
    session: 4,
    title: "START Triage & Disaster Preparedness",
    skill: "Apply START triage categories (Immediate, Delayed, Minor, Deceased/Expectant) and basic mass-casualty care in disasters.",
    brief: "In a mass-casualty incident, rescuers cannot treat everyone at once, so they triage — sort patients by survivability with the resources available. START (Simple Triage and Rapid Treatment) takes under a minute per patient: walkers are Minor (green); then check respirations (over 30/min = Immediate), then perfusion (no radial pulse or capillary refill over 2 seconds = Immediate), then mental status (cannot follow commands = Immediate). Those who pass all checks are Delayed (yellow); a patient still not breathing after the airway is opened is Deceased / Expectant (black). Readiness also means programming an IV pump correctly.",
    source: "HHS CHEMM, START Adult Triage Algorithm (chemm.hhs.gov); Benson, M., Koenig, K. L. & Schultz, C. H., 'Disaster triage: START, then SAVE', Prehosp Disaster Med 11(2), 1996",
    steps: [
      {
        type: "quiz",
        prompt: "In START triage, a patient is not breathing. After the airway is opened, the patient still does not breathe. What category is this patient?",
        choices: [
          "Deceased / Expectant (black)",
          "Immediate",
          "Delayed",
          "Minor"
        ],
        answer: 0,
        hint: "START sorts by respirations first: no breathing even after the airway is opened receives the black tag.",
        explanation: "In START, a patient who remains apneic after the airway is opened receives the black tag (Deceased on CHEMM's START card; Expectant in secondary SAVE triage); patients with respirations over 30/min, no radial pulse, or who cannot follow commands are Immediate (red)."
      },
      {
        type: "sort",
        buckets: [
          { id: "immediate", label: "Immediate (red)" },
          { id: "delayed", label: "Delayed (yellow)" },
          { id: "minor", label: "Minor / walking wounded (green)" }
        ],
        items: [
          { id: "i1", text: "Respiratory rate 34/min with no radial pulse", bucket: "immediate" },
          { id: "i2", text: "Able to walk to the treatment area on their own", bucket: "minor" },
          { id: "i3", text: "Cannot walk; breathing 20/min, radial pulse present, obeys commands", bucket: "delayed" },
          { id: "i4", text: "Unconscious, breathing 8/min", bucket: "immediate" },
          { id: "i5", text: "Sprained ankle, walking wounded", bucket: "minor" }
        ],
        prompt: "Sort each patient finding into the START category: Immediate, Delayed, or Minor (walking wounded).",
        hint: "START checks breathing rate, perfusion, and mental status: over 30 breaths/min, no pulse, or cannot follow commands = Immediate; walking wounded = Minor.",
        explanation: "START: Immediate = RR over 30, no radial pulse or capillary refill over 2 s, or cannot follow simple commands; Delayed = cannot walk but passes all three checks; Minor = walking wounded; Expectant = no breathing after airway opening."
      },
      {
        type: "sim",
        formula: "dosage",
        prompt: "In a mass-casualty setting, a patient is ordered 1,000 mL of 0.9% normal saline (illustrative order). Set the pump rate and the infusion duration so the total volume delivered lands between 950 and 1,050 mL.",
        goalText: "Deliver between 950 and 1,050 mL total (illustrative order: 1,000 mL) by choosing pump rate (mL/hr) and duration (hr); total volume = rate × hours.",
        hint: "Total volume equals rate times hours — pick a rate that, multiplied by the duration, lands near 1,000 mL.",
        explanation: "Rate × time must equal the ordered volume: 125 mL/hr over 8 hours gives 1,000 mL. The drug line shows the salt delivered: 0.9% saline holds 9 mg NaCl per mL, so 1,000 mL carries 9 g.",
        params: { mode: "infusion", stockConcMgPerMl: 9 },
        controls: [
          { id: "rateMlHr", label: "Pump rate (mL/hr)", min: 0, max: 250, step: 5, initial: 0 },
          { id: "hours", label: "Infusion time (hr)", min: 1, max: 12, step: 0.5, initial: 8 }
        ],
        check: {
          totalMl: { min: 950, max: 1050 }
        },
        solution: { rateMlHr: 125, hours: 8 }
      }
    ]
  }
]);
