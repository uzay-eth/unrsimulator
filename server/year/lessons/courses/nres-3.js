// Wave 3B CLASS lane — nres-3 "Sierra Field Research Lab" (tier 3, intro-college mini-game lessons).
// Schema, SVG allow-list and SIM_FORMULAS: shared/class-games.js + server/year/lessons/validate.js.
// All synthetic fire-behavior, sampling and seed-bank numbers are labeled illustrative in the lesson text.

export default Object.freeze([
  {
    courseId: "nres-3",
    session: 1,
    title: "Fire Ecology: Surface vs. Crown Fires",
    skill: "Distinguish surface, ground, and crown fires, and explain fuel loads, ladder fuels, and prescribed burns in western forests.",
    brief: "Wildland fire behavior is driven by three legs: fuel (amount, moisture, continuity), weather (wind, humidity, temperature), and topography (slope, aspect). Surface fires burn along the forest floor in litter and shrubs; ground fires smolder in duff and peat; crown fires move through the tree canopy, often spread by wind and ladder fuels that carry flames upward. Decades of fire suppression have increased fuel loads in Sierra Nevada mixed-conifer forests, so managers use prescribed burns — low-intensity, controlled fires — to reduce surface fuels and restore resilient forest structure.",
    source: "National Wildfire Coordinating Group, Glossary of Wildland Fire (nwcg.gov); USDA Forest Service, Fire Effects Information System (fs.usda.gov/database/feis)",
    steps: [
      {
        type: "quiz",
        prompt: "A fire spreads through the needles and shrubs at the forest floor but does not reach the tree crowns. What type of fire is this?",
        choices: [
          "Surface fire",
          "Crown fire",
          "Ground fire",
          "Spot fire"
        ],
        answer: 0,
        hint: "Crown fires move through the canopy and ground fires smolder in the duff — the flame front along the forest floor is the surface fire.",
        explanation: "Surface fires burn along the ground consuming litter and understory plants; crown fires leap into the canopy, and ground fires smolder below the surface in organic soil."
      },
      {
        type: "diagram",
        prompt: "Label the three drivers of wildland fire behavior and what they produce together.",
        hint: "One driver is the air (wind and humidity), one is the land (slope and aspect), one is the fuel — together they drive fire behavior.",
        explanation: "Fuel, weather, and topography form the fire behavior triangle; prescribed burns manage the fuel leg by reducing loads under controlled, low-intensity conditions.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "polygon", points: "180,50 90,170 270,170", fill: "none", stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "line", x1: 180, y1: 50, x2: 180, y2: 130, stroke: "#41546e", strokeWidth: 1 },
            { tag: "line", x1: 90, y1: 170, x2: 180, y2: 130, stroke: "#41546e", strokeWidth: 1 },
            { tag: "line", x1: 270, y1: 170, x2: 180, y2: 130, stroke: "#41546e", strokeWidth: 1 },
            { tag: "circle", cx: 180, cy: 50, r: 10, fill: "#4aa3df" },
            { tag: "circle", cx: 90, cy: 170, r: 10, fill: "#2aa6a0" },
            { tag: "circle", cx: 270, cy: 170, r: 10, fill: "#d9622b" },
            { tag: "circle", cx: 180, cy: 130, r: 8, fill: "#f2c14e" },
            { tag: "text", x: 180, y: 28, text: "Wildland fire drivers", fill: "#c8d6e5", fontSize: 12, textAnchor: "middle" }
          ]
        },
        hotspots: [
          { id: "weather", x: 180, y: 50, label: "Weather (wind, humidity)" },
          { id: "fuel", x: 90, y: 170, label: "Fuel (load, moisture)" },
          { id: "topo", x: 270, y: 170, label: "Topography (slope, aspect)" },
          { id: "behavior", x: 180, y: 130, label: "Fire behavior" }
        ]
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "Plan a prescribed burn (illustrative simplified model): set wind, surface fuel load, slope, and ladder fuels so the rate of spread stays in the 3–8 chains/hr window and the crown-fire index stays below 2.",
        goalText: "Keep the rate of spread between 3 and 8 chains/hr AND the crown-fire index below 2 (illustrative linear model: ROS = 0.4*wind + 1.5*fuel + 0.2*slope; crown index = 0.2*wind + 0.6*ladder + 0.05*slope).",
        hint: "Low wind, moderate surface fuel, and little ladder fuel keep fire on the ground; too much of any driver pushes flames into the crowns.",
        explanation: "A moderate rate of spread carries fire through surface fuels to reduce the load, while a low crown index keeps flames out of the canopy — the goal of a prescribed burn is fuel reduction, not crown fire.",
        params: {
          metrics: [
            { id: "ros", label: "Rate of Spread", unit: "chains/hr", decimals: 1, gaugeMax: 20, bias: 0, weights: { wind: 0.4, fuel: 1.5, slope: 0.2 } },
            { id: "crown", label: "Crown-Fire Index", unit: "", decimals: 1, gaugeMax: 5, bias: 0, weights: { wind: 0.2, ladder: 0.6, slope: 0.05 } }
          ]
        },
        controls: [
          { id: "wind", label: "Wind speed (mph)", min: 0, max: 30, step: 1, initial: 0 },
          { id: "fuel", label: "Surface fuel load (tons/acre)", min: 0, max: 10, step: 0.5, initial: 0 },
          { id: "slope", label: "Slope (%)", min: 0, max: 30, step: 1, initial: 0 },
          { id: "ladder", label: "Ladder fuels (0-5)", min: 0, max: 5, step: 0.5, initial: 0 }
        ],
        check: {
          ros: { min: 3, max: 8 },
          crown: { max: 2 }
        },
        solution: { wind: 5, fuel: 2, slope: 5, ladder: 0 }
      }
    ]
  },
  {
    courseId: "nres-3",
    session: 2,
    title: "Snowpack, Albedo & Mountain Hydrology",
    skill: "Explain snow water equivalent (SWE), albedo, and how Sierra Nevada snowpack feeds seasonal runoff.",
    brief: "The Sierra Nevada snowpack is the region's largest natural water reservoir: winter storms drop snow at high elevation, and the pack stores it until spring melt releases it as streamflow into rivers and reservoirs. Snow water equivalent (SWE) is the depth of liquid water contained in the snowpack — the number hydrologists actually forecast. Fresh snow has a high albedo, reflecting most solar radiation and staying cold; as it ages and darkens, it absorbs more energy and melts faster. Warming winters shift precipitation from snow to rain, shrinking the reservoir and shifting runoff earlier in the year.",
    source: "USGS Water Science School, 'Snowmelt Runoff and the Water Cycle' (usgs.gov); USDA NRCS, SNOTEL snow water equivalent data (nrcs.usda.gov)",
    steps: [
      {
        type: "quiz",
        prompt: "What does snow water equivalent (SWE) measure?",
        choices: [
          "The depth of liquid water contained in a given depth of snowpack",
          "The total snowfall during a single storm",
          "The temperature of the snowpack",
          "The speed of spring snowmelt"
        ],
        answer: 0,
        hint: "SWE is the water content — how much liquid water you would get if the entire snowpack melted at once.",
        explanation: "SWE is the depth of water that would result from melting the snowpack; hydrologists use it to estimate how much runoff a mountain snowpack will produce."
      },
      {
        type: "diagram",
        prompt: "Label the snowpack, the albedo/solar input, the meltwater runoff, and the stream gauge in a Sierra Nevada watershed cross-section.",
        hint: "Snow sits on the peak and reflects sunlight; melting water travels downhill to the stream, where a small gauge house records the flow.",
        explanation: "Snow's high albedo reflects solar energy and keeps the pack cold; in spring the stored SWE melts into the runoff that fills reservoirs — which is why the snowpack is called the region's natural reservoir.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "path", d: "M 40 185 L 140 60 L 240 185 Z", fill: "#22364f", stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "path", d: "M 112 94 L 140 60 L 168 94 Q 140 108 112 94 Z", fill: "#e8f2fb" },
            { tag: "circle", cx: 300, cy: 48, r: 12, fill: "#f2c14e" },
            { tag: "line", x1: 300, y1: 26, x2: 300, y2: 20, stroke: "#f2c14e", strokeWidth: 2 },
            { tag: "line", x1: 322, y1: 48, x2: 328, y2: 48, stroke: "#f2c14e", strokeWidth: 2 },
            { tag: "line", x1: 278, y1: 48, x2: 272, y2: 48, stroke: "#f2c14e", strokeWidth: 2 },
            { tag: "line", x1: 316, y1: 32, x2: 320, y2: 28, stroke: "#f2c14e", strokeWidth: 2 },
            { tag: "line", x1: 150, y1: 110, x2: 122, y2: 188, stroke: "#4aa3df", strokeWidth: 2 },
            { tag: "polygon", points: "122,188 128,180 131,189", fill: "#4aa3df" },
            { tag: "line", x1: 172, y1: 102, x2: 202, y2: 188, stroke: "#4aa3df", strokeWidth: 2 },
            { tag: "polygon", points: "202,188 196,181 208,182", fill: "#4aa3df" },
            { tag: "line", x1: 40, y1: 196, x2: 320, y2: 196, stroke: "#4aa3df", strokeWidth: 3 },
            { tag: "rect", x: 94, y: 178, width: 12, height: 18, fill: "#f2c14e" },
            { tag: "line", x1: 100, y1: 178, x2: 100, y2: 170, stroke: "#f2c14e", strokeWidth: 2 }
          ]
        },
        hotspots: [
          { id: "snow", x: 140, y: 76, label: "Snowpack storing SWE" },
          { id: "sun", x: 300, y: 48, label: "Albedo / solar input" },
          { id: "runoff", x: 185, y: 150, label: "Meltwater runoff" },
          { id: "gauge", x: 100, y: 190, label: "Streamflow gauge" }
        ]
      },
      {
        type: "sim",
        formula: "stats",
        prompt: "You need a 95% confidence estimate of mean snow water equivalent within ±2 inches. The population standard deviation is about 8 inches (illustrative). How many snow pits must you dig?",
        goalText: "Choose the number of snow-pit samples n so the 95% margin of error (z = 1.96, sigma = 8 in, illustrative) is at most 2 inches.",
        hint: "The margin of error shrinks with the square root of n — quadrupling the sample size only halves the error, so count carefully.",
        explanation: "MOE = z*sigma/sqrt(n); with sigma = 8 in and z = 1.96 you need n ≥ (1.96·8/2)² ≈ 61.5, so at least 62 pits (MOE ≈ 1.99 in); 64 pits give exactly 1.96 in.",
        params: { sigma: 8, z: 1.96, mu0: 0, unit: "in" },
        controls: [
          { id: "n", label: "Snow-pit samples (n)", min: 4, max: 200, step: 1, initial: 16 }
        ],
        check: {
          moe: { max: 2 }
        },
        solution: { n: 64 }
      }
    ]
  },
  {
    courseId: "nres-3",
    session: 3,
    title: "Sampling Design: Transects, Quadrats & Bias",
    skill: "Choose transects, quadrats, or stratified random sampling for a field study and recognize sampling bias.",
    brief: "Ecologists almost never count every organism — they sample. Quadrats are fixed-area plots (good for plants and sessile animals), transects are lines walked or laid out (good for gradients and mobile animals), and stratified random sampling divides the study area into habitat zones first, then samples randomly within each, improving precision when the landscape is patchy. The key discipline is random placement: a crew that only surveys within arm's reach of the trail introduces sampling (selection) bias and systematically misses the interior.",
    source: "Elzinga, C. L., Salzer, D. W. & Willoughby, J. W., Measuring and Monitoring Plant Populations, BLM Technical Reference 1730-1, 1998",
    steps: [
      {
        type: "quiz",
        prompt: "A field crew records only the plants within arm's reach of the trail, systematically missing the plot interior. What is this error called?",
        choices: [
          "Sampling (selection) bias from convenience sampling",
          "Random sampling error",
          "Stratification",
          "A quadrat"
        ],
        answer: 0,
        hint: "The crew's method makes some individuals far more likely to be counted than others — that is not random chance.",
        explanation: "Sampling only where it is convenient is selection bias: trailside plants are systematically over-represented. Random (or stratified random) placement of plots is the standard fix."
      },
      {
        type: "sort",
        buckets: [
          { id: "quadrat", label: "Quadrat" },
          { id: "transect", label: "Transect" },
          { id: "stratified", label: "Stratified random" }
        ],
        items: [
          { id: "i1", text: "Counting seedlings in 1 m² frames placed at random points", bucket: "quadrat" },
          { id: "i2", text: "Recording every bird seen along a 500 m line", bucket: "transect" },
          { id: "i3", text: "Splitting a meadow into wet and dry zones, then sampling randomly within each", bucket: "stratified" },
          { id: "i4", text: "Measuring tree cover every 10 m along an elevation gradient", bucket: "transect" },
          { id: "i5", text: "Sampling 20 random plots within each of three habitat types", bucket: "stratified" }
        ],
        prompt: "Sort each field method by the sampling design it uses.",
        hint: "Quadrats are small fixed-area plots, transects are lines you walk, and stratified designs split the area into groups before sampling.",
        explanation: "Match the design to the organism and question: quadrats suit sessile plants, transects suit gradients and mobile species, and stratification improves precision when habitats differ."
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "Design a survey (illustrative scoring): each quadrat adds 5 points to a habitat-coverage index and takes 2 field hours; each transect adds 8 points and takes 3 hours. Reach 80 points within 40 field hours.",
        goalText: "Choose quadrats and transects so the coverage index reaches at least 80 points while field hours stay at or under 40 (illustrative: quadrat = 5 pts for 2 h; transect = 8 pts for 3 h).",
        hint: "Transects buy slightly more coverage per hour (2.7 vs 2.5 points), but a mix of both works — check the total-hours cap before committing.",
        explanation: "For example, 8 quadrats and 5 transects give 80 points in 31 hours. Balancing coverage against field hours is the core of sampling design: enough effort to represent the habitat without blowing the time budget.",
        params: {
          metrics: [
            { id: "coverage", label: "Coverage Index", unit: "pts", decimals: 0, gaugeMax: 100, bias: 0, weights: { quadrats: 5, transects: 8 } },
            { id: "hours", label: "Field Hours", unit: "h", decimals: 0, gaugeMax: 60, bias: 0, weights: { quadrats: 2, transects: 3 } }
          ]
        },
        controls: [
          { id: "quadrats", label: "Quadrats sampled", min: 0, max: 20, step: 1, initial: 4 },
          { id: "transects", label: "Transects walked", min: 0, max: 10, step: 1, initial: 2 }
        ],
        check: {
          coverage: { min: 80 },
          hours: { max: 40 }
        },
        solution: { quadrats: 8, transects: 5 }
      }
    ]
  },
  {
    courseId: "nres-3",
    session: 4,
    title: "Cheatgrass, Fire & Sagebrush Restoration",
    skill: "Explain the cheatgrass-fire cycle in the Great Basin and plan sagebrush steppe restoration over multiple years.",
    brief: "Cheatgrass (Bromus tectorum), an invasive annual grass, has transformed the Great Basin's sagebrush steppe. It germinates in fall, grows fast in spring, and cures to a dry, continuous fuel bed by early summer — so fires start more easily, spread faster, and kill adult sagebrush, which cannot resprout. The burned ground is then recolonized by more cheatgrass: the cheatgrass-fire cycle. Restoration breaks the cycle by reducing the cheatgrass seed bank (herbicide, targeted grazing), preventing new ignitions, and replanting native bunchgrasses and sagebrush — a multi-year commitment because seeds persist in the soil for several years.",
    source: "Chambers, J. C. et al., Science Framework for Conservation and Restoration of the Sagebrush Biome, USDA Forest Service Gen. Tech. Rep. RMRS-GTR-360, 2017",
    steps: [
      {
        type: "quiz",
        prompt: "Why does cheatgrass increase fire frequency in sagebrush steppe?",
        choices: [
          "It dries out early in summer and carries fire across the gaps between shrubs",
          "It shades out native grasses so fires cannot start",
          "It stores water that suppresses flames",
          "It only grows in wet riparian zones away from fires"
        ],
        answer: 0,
        hint: "Think about what cheatgrass looks like by June and how fire moves between widely spaced shrubs.",
        explanation: "Cheatgrass cures early, creating a continuous fine-fuel bed; fires then kill adult sagebrush (which does not resprout) and cheatgrass recolonizes the burn — the cheatgrass-fire cycle."
      },
      {
        type: "sort",
        buckets: [
          { id: "prevent", label: "Prevention / early action" },
          { id: "restore", label: "Restoration after fire" }
        ],
        items: [
          { id: "i1", text: "Seeding native bunchgrasses on a burned site", bucket: "restore" },
          { id: "i2", text: "Treating cheatgrass with herbicide before it sets seed", bucket: "prevent" },
          { id: "i3", text: "Planting sagebrush seedlings in a burned area", bucket: "restore" },
          { id: "i4", text: "Restricting vehicles to reduce new ignitions", bucket: "prevent" },
          { id: "i5", text: "Monitoring and removing new cheatgrass patches", bucket: "prevent" }
        ],
        prompt: "Sort each action by whether it prevents the cheatgrass-fire cycle or restores the site after a fire.",
        hint: "Prevention stops cheatgrass from setting seed or fire from starting; restoration rebuilds native plants on burned ground.",
        explanation: "Breaking the cycle takes both: prevention (herbicide before seed set, ignition reduction, monitoring) and post-fire restoration (sagebrush replanting, native seeding, erosion control)."
      },
      {
        type: "sim",
        formula: "decay",
        prompt: "In an illustrative model, a treated cheatgrass seed bank starts at 1,000 seeds/m² and halves every 2 years with no new seed added. How many years until 50 seeds/m² or fewer remain?",
        goalText: "Choose the years elapsed so the remaining seed bank drops to 50 seeds/m² or fewer (illustrative: initial 1,000 seeds/m², half-life 2 years).",
        hint: "Work in half-lives: every 2 years the bank is cut in half — count the half-lives needed to reach the target.",
        explanation: "1,000 → 500 → 250 → 125 → 62.5 after 4 half-lives (8 years), still above 50; at 9 years (4.5 half-lives) about 44 remain. Any new seed set restarts the clock, which is why restoration is a multi-year commitment.",
        params: {
          initial: 1000,
          halfLife: 2,
          unit: "seeds/m²",
          parentLabel: "Cheatgrass Seeds Remaining",
          daughterLabel: "Seed Bank Decayed"
        },
        controls: [
          { id: "elapsed", label: "Years after treatment", min: 0, max: 10, step: 0.5, initial: 0 }
        ],
        check: {
          remaining: { max: 50 }
        },
        solution: { elapsed: 9 }
      }
    ]
  }
]);
