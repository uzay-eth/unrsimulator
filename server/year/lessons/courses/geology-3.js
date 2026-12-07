// geology-3 — "Nevada Basin Field Lab" (tier 3): 4 Reno-day interactive mini-game sessions.
export default Object.freeze([
  {
    courseId: "geology-3",
    session: 1,
    title: "P-Waves, S-Waves & Epicenters",
    skill: "Contrast P- and S-waves and locate an epicenter from three stations' S-minus-P arrival gaps.",
    brief: "Earthquakes send out body waves that seismographs record, and locating an epicenter takes at least three stations. You will contrast P- and S-waves, sort their properties, and label a map where three stations' distance circles meet at the epicenter.",
    source: "USGS Earthquake Hazards Program, 'The Science of Earthquakes' (earthquake.usgs.gov); Lay, T. & Wallace, T. C., Modern Global Seismology, Academic Press, 1995",
    steps: [
      {
        type: "quiz",
        prompt: "Compared with S-waves, P-waves are...",
        choices: [
          "Slower and unable to pass through liquid",
          "Faster, compressional (push-pull), and able to travel through both solids and liquids",
          "Only produced by the largest earthquakes",
          "Surface waves that cause most of the damage"
        ],
        answer: 1,
        hint: "P stands for primary — they arrive first because they are faster, and they squeeze and stretch rock along their direction of travel.",
        explanation: "P-waves are compressional and travel through solids and liquids at roughly 5-7 km/s in crust; S-waves are shear, slower at 3-4 km/s, and cannot pass through the liquid outer core — their shadow zone revealed that core. The S-minus-P arrival gap grows with distance from the quake."
      },
      {
        type: "sort",
        prompt: "Sort each property into P-wave (primary) or S-wave (secondary).",
        buckets: [
          { id: "pwave", label: "P-wave (primary)" },
          { id: "swave", label: "S-wave (secondary)" }
        ],
        items: [
          { id: "w1", text: "Arrives first at a seismic station", bucket: "pwave" },
          { id: "w2", text: "Shakes rock perpendicular to its direction of travel", bucket: "swave" },
          { id: "w3", text: "Compressional push-pull motion", bucket: "pwave" },
          { id: "w4", text: "Cannot travel through Earth's liquid outer core", bucket: "swave" },
          { id: "w5", text: "Travels through both solids and liquids", bucket: "pwave" },
          { id: "w6", text: "Travels roughly 3-4 km/s through crustal rock", bucket: "swave" }
        ],
        hint: "P = primary, compressional, fastest; S = secondary, shear, blocked by liquid.",
        explanation: "P-waves compress and dilate material along the direction of travel and pass through any medium; S-waves shear material sideways, are slower, and are blocked by liquids — the S-wave shadow zone is key evidence for the liquid outer core."
      },
      {
        type: "diagram",
        prompt: "Three stations recorded the quake; each dashed circle's radius is that station's distance to the quake. Label each station by distance and the point where the circles meet.",
        hint: "A bigger circle means a longer S-minus-P gap and a more distant station; the epicenter is the one point all three circles share.",
        explanation: "Because S-waves lag P-waves more with every kilometer, the S-minus-P gap gives each station's distance; circles of those radii around three stations share one point, the epicenter (often called triangulation, strictly trilateration).",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "polygon", points: "30,40 200,30 330,60 320,150 250,200 120,195 40,150", fill: "none", stroke: "#64748b", strokeWidth: 2 },
            { tag: "circle", cx: 80, cy: 70, r: 101, fill: "none", stroke: "#38bdf8", strokeWidth: 1, strokeDasharray: "6 5" },
            { tag: "circle", cx: 290, cy: 60, r: 132, fill: "none", stroke: "#34d399", strokeWidth: 1, strokeDasharray: "6 5" },
            { tag: "circle", cx: 150, cy: 175, r: 63, fill: "none", stroke: "#fbbf24", strokeWidth: 1, strokeDasharray: "6 5" },
            { tag: "circle", cx: 80, cy: 70, r: 4, fill: "#38bdf8" },
            { tag: "circle", cx: 290, cy: 60, r: 4, fill: "#34d399" },
            { tag: "circle", cx: 150, cy: 175, r: 4, fill: "#fbbf24" },
            { tag: "polygon", points: "170,105 173,112 180,112 175,117 177,124 170,120 163,124 165,117 160,112 167,112", fill: "#f87171" }
          ]
        },
        hotspots: [
          { id: "s1", label: "Middle-distance station", x: 80, y: 70 },
          { id: "s2", label: "Farthest station (longest S-P gap)", x: 290, y: 60 },
          { id: "s3", label: "Nearest station (shortest S-P gap)", x: 150, y: 175 },
          { id: "epi", label: "Epicenter — where all three circles meet", x: 170, y: 115 }
        ]
      }
    ]
  },
  {
    courseId: "geology-3",
    session: 2,
    title: "Porosity, Permeability & Aquifers",
    skill: "Distinguish porosity from permeability, classify aquifer materials, and apply Darcy's law to groundwater flow.",
    brief: "Groundwater hides in the pore spaces of rock, and whether it can flow depends on permeability, not just porosity. You will separate the two concepts, sort aquifer materials by connectedness of pores, and run a Darcy's-law simulation to reach a target discharge.",
    source: "USGS Water Science School, 'Aquifers and Groundwater' (usgs.gov); Freeze, R. A. & Cherry, J. A., Groundwater, Prentice-Hall, 1979, ch. 2 (Darcy's law)",
    steps: [
      {
        type: "quiz",
        prompt: "Porosity measures... whereas permeability measures...",
        choices: [
          "How fast water flows vs. how much water a rock can hold",
          "The volume of open pore space vs. how well connected those pores are, letting water flow through",
          "The depth of the water table vs. the age of the aquifer",
          "The weight of the rock vs. its temperature"
        ],
        answer: 1,
        hint: "A rock can be full of holes yet waterproof if the holes are not connected — think clay versus gravel.",
        explanation: "Porosity is the fraction of a rock's volume that is open space; permeability is how well those pores connect so water can move. Gravel is both porous and permeable; clay is porous but nearly impermeable. An unconfined aquifer has an open water table; a confined aquifer is trapped beneath an impermeable layer under pressure."
      },
      {
        type: "sort",
        prompt: "Sort each material into a good aquifer material or a porous-but-poorly-permeable one.",
        buckets: [
          { id: "both", label: "Porous AND permeable (good aquifer)" },
          { id: "poor", label: "Porous but poorly permeable" }
        ],
        items: [
          { id: "a1", text: "Well-sorted gravel", bucket: "both" },
          { id: "a2", text: "Sand", bucket: "both" },
          { id: "a3", text: "Clay", bucket: "poor" },
          { id: "a4", text: "Pumice whose vesicles are sealed off from each other", bucket: "poor" },
          { id: "a5", text: "Sandstone with open, connected pores", bucket: "both" },
          { id: "a6", text: "Shale", bucket: "poor" }
        ],
        hint: "Connected, roomy pores let water through; isolated or tiny pores trap it.",
        explanation: "Aquifers need both porosity (storage) and permeability (flow): gravel and sand qualify; clay, shale, and pumice with sealed vesicles store water but barely let it move."
      },
      {
        type: "sim",
        prompt: "Darcy's law: discharge Q = K·i·A with hydraulic conductivity K = 10 m/day and cross-sectional area A = 50 m² (illustrative values). Raise the hydraulic gradient i until Q reaches at least 25 m³/day.",
        formula: "linear",
        goalText: "Set the hydraulic gradient i so Q = K·i·A is at least 25 m³/day (K = 10 m/day, A = 50 m²).",
        params: {
          metrics: [
            { id: "darcyQ", label: "Discharge Q = K·i·A", unit: "m³/day", decimals: 2, gaugeMax: 40, bias: 0, weights: { grad: 500 } },
            { id: "darcyV", label: "Darcy velocity v = K·i", unit: "m/day", decimals: 2, gaugeMax: 2, bias: 0, weights: { grad: 10 } }
          ]
        },
        controls: [
          { id: "grad", label: "Hydraulic gradient i (m/m)", min: 0, max: 0.2, step: 0.005, initial: 0 }
        ],
        check: { darcyQ: { min: 25 } },
        solution: { grad: 0.05 },
        hint: "With K = 10 and A = 50, Q = 500·i here; divide the target discharge by 500 to find the smallest gradient that works.",
        explanation: "Darcy's law Q = K·i·A: flow is proportional to hydraulic conductivity, to the head gradient i = Δh/L, and to area. i = 0.05 gives Q = 25 m³/day and Darcy flux v = 0.5 m/day; water in the pores actually moves faster, about v divided by porosity."
      }
    ]
  },
  {
    courseId: "geology-3",
    session: 3,
    title: "Basin & Range Geothermal & Hazards",
    skill: "Explain Nevada's geothermal systems (heat, reservoir, cap rock, recharge) and classify volcanic hazards.",
    brief: "Nevada's Basin and Range hosts geothermal power mostly without young magma: crustal stretching raised heat flow, and rain and snowmelt circulate kilometers deep along faults, heat up, and rise. Volcanoes elsewhere in the West bring hazards ranging from lava to ash. You will identify the geothermal heat source, sort volcanic hazards by their behavior, and label a geothermal-system cross-section.",
    source: "Nevada Bureau of Mines and Geology, geothermal resources of Nevada (nbmg.unr.edu); USGS Volcano Hazards Program, volcanic hazards (usgs.gov/programs/VHP)",
    steps: [
      {
        type: "quiz",
        prompt: "Nevada's geothermal power plants in the Basin and Range get their heat from...",
        choices: [
          "Sunlight heating the desert floor",
          "Groundwater circulating deep along faults through hot rock in thin, stretched crust",
          "Burning coal seams underground",
          "Ocean tides under the continent"
        ],
        answer: 1,
        hint: "The Basin and Range's thin crust and active faults let heat and water rise close enough to the surface to be tapped.",
        explanation: "A geothermal system needs heat, water, and permeable rock. Most Nevada systems are amagmatic: extension thinned the crust and raised heat flow, and faults carry deep-heated groundwater up to plants such as Steamboat near Reno, Dixie Valley, and Beowawe."
      },
      {
        type: "sort",
        prompt: "Sort each volcanic hazard into pyroclastic flow/surge, lava flow, or ash fall.",
        buckets: [
          { id: "pyro", label: "Pyroclastic flow / surge" },
          { id: "lava", label: "Lava flow" },
          { id: "ash", label: "Ash fall (tephra)" }
        ],
        items: [
          { id: "h1", text: "Travels at over 100 km/h and destroys nearly everything in its path", bucket: "pyro" },
          { id: "h2", text: "A nuée ardente (glowing avalanche) down a volcano's flank", bucket: "pyro" },
          { id: "h3", text: "Moves at meters per hour to a few km/h, burying the ground in rock", bucket: "lava" },
          { id: "h4", text: "Ropy pāhoehoe texture on a cooled flow", bucket: "lava" },
          { id: "h5", text: "Fine particles that can shut down jet engines hundreds of km away", bucket: "ash" },
          { id: "h6", text: "Tephra layers found in lake beds and ice cores", bucket: "ash" }
        ],
        hint: "Pyroclastic flows are fast gas-and-rock avalanches; lava is slow molten rock; ash fall is airborne and widespread.",
        explanation: "Pyroclastic flows are the deadliest volcanic hazard; lava flows are slow but destructive; ash fall disrupts aviation, agriculture, and climate. Lahars — mudflows of water and loose ash — are another major hazard."
      },
      {
        type: "diagram",
        prompt: "Label each part of this geothermal-system cross-section, from the surface down to the heat source.",
        hint: "Follow the water: precipitation soaks in as recharge, is heated from below in the reservoir, is held down by the impermeable cap, and escapes along the fault at surface vents.",
        explanation: "A hydrothermal system has a heat source (in Nevada, usually hot deep crust rather than magma), a permeable reservoir, an impermeable cap rock, a fault or vent where fluid reaches hot springs and fumaroles, and meteoric recharge.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 20, y1: 60, x2: 340, y2: 60, stroke: "#a3a3a3", strokeWidth: 2 },
            { tag: "rect", x: 20, y: 60, width: 320, height: 30, fill: "#3a2f1f" },
            { tag: "rect", x: 20, y: 90, width: 320, height: 60, fill: "#14324a", stroke: "#38bdf8", strokeWidth: 1 },
            { tag: "polygon", points: "20,210 20,185 60,192 110,180 160,190 210,178 260,188 310,182 340,190 340,210", fill: "#7f1d1d" },
            { tag: "line", x1: 60, y1: 60, x2: 95, y2: 185, stroke: "#e2e8f0", strokeWidth: 2, strokeDasharray: "6 4" },
            { tag: "path", d: "M 55 60 Q 60 46 65 60", fill: "none", stroke: "#7dd3fc", strokeWidth: 2 },
            { tag: "line", x1: 300, y1: 38, x2: 300, y2: 56, stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "polygon", points: "300,60 295,50 305,50", fill: "#38bdf8" }
          ]
        },
        hotspots: [
          { id: "g1", label: "Hot spring / fumarole at the surface", x: 60, y: 50 },
          { id: "g2", label: "Impermeable cap rock trapping heat", x: 180, y: 75 },
          { id: "g3", label: "Permeable hot reservoir rock", x: 180, y: 120 },
          { id: "g4", label: "Hot deep crust — the heat source", x: 180, y: 195 },
          { id: "g5", label: "Meteoric recharge water (rain/snow)", x: 300, y: 48 }
        ]
      }
    ]
  },
  {
    courseId: "geology-3",
    session: 4,
    title: "Stratigraphy & Relative Dating",
    skill: "Apply superposition, cross-cutting relations, and unconformities to order rock units in a cross-section.",
    brief: "Sedimentary rocks are pages of Earth history: superposition, cross-cutting relations, and unconformities let geologists order events without knowing their exact ages. You will state the law of superposition, sort dating moves by principle, and label the layers, fault, intrusion, and unconformity in a cross-section.",
    source: "USGS, Geologic Time (General Interest Publication), pubs.usgs.gov/gip/geotime; Steno, N., Prodromus, 1669 (superposition); Compton, R. R., Geology in the Field, Wiley, 1985",
    steps: [
      {
        type: "quiz",
        prompt: "The law of superposition says that in an undisturbed stack of sedimentary layers...",
        choices: [
          "Each layer is younger than the one above it",
          "The oldest layer is at the bottom and the youngest at the top",
          "All layers were deposited at the same time",
          "Layers are always tilted"
        ],
        answer: 1,
        hint: "New sediment settles on top of whatever is already there.",
        explanation: "In undisturbed strata, each layer is younger than the one below it — the foundation of relative dating, together with cross-cutting relations and unconformities."
      },
      {
        type: "sort",
        prompt: "Sort each dating statement into the relative-dating principle it uses.",
        buckets: [
          { id: "super", label: "Superposition" },
          { id: "cross", label: "Cross-cutting relations" },
          { id: "uncon", label: "Unconformity (time gap)" }
        ],
        items: [
          { id: "d1", text: "The bottom layer of a stack is the oldest", bucket: "super" },
          { id: "d2", text: "Younger layers are deposited on top of older ones", bucket: "super" },
          { id: "d3", text: "A fault is younger than the rock layers it cuts", bucket: "cross" },
          { id: "d4", text: "A dike intrusion is younger than the rocks it intrudes", bucket: "cross" },
          { id: "d5", text: "An erosional surface marks missing time in the record", bucket: "uncon" },
          { id: "d6", text: "Tilted layers cut off beneath flat-lying layers above them", bucket: "uncon" }
        ],
        hint: "Superposition orders layers by position; cross-cutting says the cutter is younger than the cut; an unconformity is an eroded surface representing lost time.",
        explanation: "Superposition (oldest at the bottom), cross-cutting relations (the fault or intrusion is younger than what it cuts), and unconformities (angular unconformities, disconformities, nonconformities) together build a relative time scale."
      },
      {
        type: "diagram",
        prompt: "Label each marked feature in this rock cross-section using the relative-dating principles.",
        hint: "Position gives superposition, the diagonal features are cross-cutting, and the wavy line is the buried erosion surface.",
        explanation: "The lowest layer is oldest and the top layer youngest (superposition); the fault and intrusion cut across layers, so they are younger (cross-cutting); the wavy surface is an unconformity — a gap where the rock record was eroded away.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "rect", x: 40, y: 140, width: 280, height: 30, fill: "#6b4f2a" },
            { tag: "rect", x: 40, y: 110, width: 280, height: 30, fill: "#7a5c36" },
            { tag: "rect", x: 40, y: 80, width: 280, height: 30, fill: "#8a6a40" },
            { tag: "rect", x: 40, y: 50, width: 280, height: 30, fill: "#9a7a4c" },
            { tag: "path", d: "M 40 80 Q 60 74 80 80 T 120 80 T 160 80 T 200 80 T 240 80 T 280 80 T 320 80", fill: "none", stroke: "#f87171", strokeWidth: 2 },
            { tag: "line", x1: 100, y1: 50, x2: 130, y2: 170, stroke: "#e2e8f0", strokeWidth: 2, strokeDasharray: "8 4" },
            { tag: "polygon", points: "220,170 260,50 275,50 240,170", fill: "#b91c1c" }
          ]
        },
        hotspots: [
          { id: "x1", label: "Oldest sedimentary layer", x: 180, y: 155 },
          { id: "x2", label: "Youngest sedimentary layer", x: 60, y: 62 },
          { id: "x3", label: "Fault — younger than the layers it cuts", x: 115, y: 110 },
          { id: "x4", label: "Intrusion — younger than surrounding rock", x: 240, y: 130 },
          { id: "x5", label: "Unconformity — the erosion surface / time gap", x: 200, y: 80 }
        ]
      }
    ]
  }
]);
