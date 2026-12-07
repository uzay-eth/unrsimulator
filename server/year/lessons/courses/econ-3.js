// Wave 3B CLASS lane — econ-3 "Regional Markets Studio" (tier 3, intro-college mini-game lessons).
// Schema, SVG allow-list and SIM_FORMULAS: shared/class-games.js + server/year/lessons/validate.js.
// All synthetic market numbers are labeled illustrative in the lesson text.

export default Object.freeze([
  {
    courseId: "econ-3",
    session: 1,
    title: "Market Structures: From Many Sellers to One",
    skill: "Classify real markets as perfect competition, monopolistic competition, oligopoly, or monopoly.",
    brief: "Markets differ mainly in two ways: how many sellers compete, and whether buyers see the products as identical or differentiated. Perfect competition has many small firms selling identical goods with free entry and exit, so each firm is a price taker. Monopolistic competition also has many firms, but products are differentiated, giving each firm some pricing power. An oligopoly has a few interdependent firms whose decisions affect each other, and a monopoly has a single seller protected by barriers to entry. In this session you sort real Reno-area markets and place each structure on the market-power spectrum.",
    source: "OpenStax, Principles of Microeconomics — market structures and barriers to entry (openstax.org)",
    steps: [
      {
        type: "quiz",
        prompt: "A regional grain market has thousands of small farms selling identical wheat, with free entry and exit and no single farm able to influence the price. Which market structure is this?",
        choices: [
          "Perfect competition",
          "Monopoly",
          "Oligopoly",
          "Monopolistic competition"
        ],
        answer: 0,
        hint: "Count the sellers and ask whether the product is identical — thousands of sellers of an identical good means nobody sets the price.",
        explanation: "Perfect competition combines many small sellers, identical products, and free entry and exit; each firm is a price taker, so price equals marginal revenue."
      },
      {
        type: "sort",
        buckets: [
          { id: "many-identical", label: "Many sellers, identical product" },
          { id: "many-differentiated", label: "Many sellers, differentiated product" },
          { id: "few-one", label: "Few or one seller" }
        ],
        items: [
          { id: "i1", text: "A wheat farm selling commodity grain", bucket: "many-identical" },
          { id: "i2", text: "A family-owned restaurant in downtown Reno", bucket: "many-differentiated" },
          { id: "i3", text: "A commercial airline serving Reno-Tahoe Airport", bucket: "few-one" },
          { id: "i4", text: "The local water utility serving a neighborhood", bucket: "few-one" },
          { id: "i5", text: "A small farm selling commodity alfalfa hay", bucket: "many-identical" }
        ],
        prompt: "Sort each market into its structure based on the number of sellers and whether the product is differentiated.",
        hint: "Ask two questions about each item: how many sellers compete, and do buyers see the products as identical or different?",
        explanation: "Many sellers with identical output is perfect competition; many sellers with differentiated output is monopolistic competition; a few interdependent sellers form an oligopoly and a single seller a monopoly."
      },
      {
        type: "diagram",
        prompt: "Place each market structure on the spectrum from many small firms (left) to a single firm (right).",
        hint: "The left end has thousands of price-taking firms and the right end has one price-setting firm; the two middle structures go in between by seller count.",
        explanation: "From left to right: perfect competition, monopolistic competition, oligopoly, monopoly — market power rises as the number of sellers falls.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 40, y1: 110, x2: 320, y2: 110, stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "line", x1: 70, y1: 124, x2: 70, y2: 132, stroke: "#9db8d6", strokeWidth: 1 },
            { tag: "line", x1: 140, y1: 124, x2: 140, y2: 132, stroke: "#9db8d6", strokeWidth: 1 },
            { tag: "line", x1: 220, y1: 124, x2: 220, y2: 132, stroke: "#9db8d6", strokeWidth: 1 },
            { tag: "line", x1: 300, y1: 124, x2: 300, y2: 132, stroke: "#9db8d6", strokeWidth: 1 },
            { tag: "circle", cx: 70, cy: 110, r: 12, fill: "#2f6db5" },
            { tag: "circle", cx: 140, cy: 110, r: 12, fill: "#2aa6a0" },
            { tag: "circle", cx: 220, cy: 110, r: 12, fill: "#d9622b" },
            { tag: "circle", cx: 300, cy: 110, r: 12, fill: "#b53d6b" },
            { tag: "text", x: 70, y: 152, text: "many firms", fill: "#c8d6e5", fontSize: 12, textAnchor: "middle" },
            { tag: "text", x: 300, y: 152, text: "one firm", fill: "#c8d6e5", fontSize: 12, textAnchor: "middle" }
          ]
        },
        hotspots: [
          { id: "h1", x: 70, y: 110, label: "Perfect competition" },
          { id: "h2", x: 140, y: 110, label: "Monopolistic competition" },
          { id: "h3", x: 220, y: 110, label: "Oligopoly" },
          { id: "h4", x: 300, y: 110, label: "Monopoly" }
        ]
      }
    ]
  },
  {
    courseId: "econ-3",
    session: 2,
    title: "Externalities, Public Goods & Pigouvian Taxes",
    skill: "Distinguish private from social costs, classify goods by rivalry and excludability, and size a Pigouvian tax.",
    brief: "Markets sometimes impose costs or benefits on bystanders. A plant discharging warm water into a river, traffic congestion, and power-plant emissions are negative externalities: social cost equals private cost plus the external cost. Positive externalities, like vaccination protecting classmates, make social benefit exceed private benefit. Goods also differ in rivalry and excludability — a public good like a fireworks show is non-rival and non-excludable. A Pigouvian tax set equal to the marginal external cost shifts private supply up to the social cost curve, steering the market to the socially optimal quantity.",
    source: "OpenStax, Principles of Microeconomics — externalities and public goods (openstax.org)",
    steps: [
      {
        type: "quiz",
        prompt: "A plant pollutes a river, imposing cleanup costs on downstream households that are not reflected in the plant's private cost. What is the gap between social cost and private cost called?",
        choices: [
          "A negative externality",
          "A public good",
          "Deadweight loss",
          "Consumer surplus"
        ],
        answer: 0,
        hint: "The uncompensated cost imposed on bystanders is the external part of the social cost.",
        explanation: "Social cost = private cost + external cost. When the external cost is negative (pollution), the free market produces more than the socially optimal quantity."
      },
      {
        type: "sort",
        buckets: [
          { id: "neg", label: "Negative externality" },
          { id: "pos", label: "Positive externality" },
          { id: "public", label: "Public good" }
        ],
        items: [
          { id: "i1", text: "A plant discharging warm water into a river", bucket: "neg" },
          { id: "i2", text: "Vaccination protecting unvaccinated classmates", bucket: "pos" },
          { id: "i3", text: "A city fireworks display visible to everyone downtown", bucket: "public" },
          { id: "i4", text: "Traffic congestion slowing every commuter on I-80", bucket: "neg" },
          { id: "i5", text: "A beekeeper's hives pollinating a nearby orchard", bucket: "pos" }
        ],
        prompt: "Sort each situation as a negative externality, a positive externality, or a public good.",
        hint: "Negative externalities impose uncompensated costs on others, positive externalities confer uncompensated benefits, and public goods are non-rival and non-excludable.",
        explanation: "Pollution and congestion are negative externalities; vaccination and pollination are positive externalities; a fireworks display is a public good because one person watching does not exclude others."
      },
      {
        type: "sim",
        formula: "equilibrium",
        prompt: "This market (illustrative numbers) imposes a $6 per-unit external cost on bystanders. Set the per-unit tax to internalize the externality, then set the market price where quantity supplied equals quantity demanded at the social optimum.",
        goalText: "Set the tax equal to the $6 marginal external cost and find the price where the surplus/shortage gap is within ±0.5 and quantity demanded is 33–35 units — the social optimum (illustrative: Qs = -10 + 2(P - tax), Qd = 90 - 2P).",
        hint: "Set the tax equal to the marginal external cost first, then move the price until the surplus/shortage gap reads about zero.",
        explanation: "A Pigouvian tax equal to the marginal external cost ($6) shifts supply up to the social cost curve. Buyers pay $28, sellers keep $22, and output falls from 40 to the socially optimal 34 units (illustrative market: P = 25 + tax/2).",
        params: {
          supplyIntercept: -10,
          supplySlope: 2,
          demandIntercept: 90,
          demandSlope: 2,
          unit: "units",
          priceUnit: "$",
          maxPrice: 50
        },
        controls: [
          { id: "price", label: "Market price ($)", min: 0, max: 50, step: 1, initial: 5 },
          { id: "tax", label: "Per-unit tax ($)", min: 0, max: 20, step: 1, initial: 0 }
        ],
        check: {
          gap: { min: -0.5, max: 0.5 },
          qd: { min: 33, max: 35 }
        },
        solution: { price: 28, tax: 6 }
      }
    ]
  },
  {
    courseId: "econ-3",
    session: 3,
    title: "Comparative Advantage & Gains from Trade",
    skill: "Compute opportunity costs, identify comparative advantage, and show how specialization raises total output.",
    brief: "Absolute advantage is about who produces more with the same resources; comparative advantage is about who gives up less — the lower opportunity cost. When two regions specialize in the good they produce at lower opportunity cost and trade, total output rises and both can consume beyond their own production possibilities frontiers. That is the gains from trade. Regional specialization works the same way: a tech hub and a farming valley each do what they do relatively best and exchange the rest.",
    source: "OpenStax, Principles of Microeconomics — comparative advantage and gains from trade (openstax.org)",
    steps: [
      {
        type: "quiz",
        prompt: "Region A can produce 40 bushels of wheat or 20 tech goods in 10 labor hours; Region B can produce 30 bushels or 30 tech goods in 10 hours. Which region has the comparative advantage in wheat?",
        choices: [
          "Region A, because its opportunity cost of wheat is lower",
          "Region B, because it has the absolute advantage in tech goods",
          "Region A, because wheat is cheaper to ship there",
          "Neither region has an advantage"
        ],
        answer: 0,
        hint: "Compute the opportunity cost of one bushel of wheat in each region — the tech goods given up per bushel — and compare the two.",
        explanation: "Region A gives up 20/40 = 0.5 tech goods per bushel; Region B gives up 30/30 = 1 tech good per bushel. The lower opportunity cost gives Region A the comparative advantage in wheat (and Region B in tech goods)."
      },
      {
        type: "diagram",
        prompt: "Label the production possibilities frontier, the no-trade (autarky) production point, the world price line, and the consumption point made possible by trade.",
        hint: "The solid frontier shows every maximum output mix; the region specializes at the white point on the X axis and trades along the steeper dashed line to consume beyond the frontier.",
        explanation: "Without trade the region consumes what it produces, on its PPF. Specializing in good X and trading along the world price line lets it consume a bundle outside its own PPF — that distance beyond the frontier is the gain from trade.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 50, y1: 180, x2: 320, y2: 180, stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "line", x1: 50, y1: 180, x2: 50, y2: 40, stroke: "#9db8d6", strokeWidth: 2 },
            { tag: "line", x1: 50, y1: 60, x2: 230, y2: 180, stroke: "#2f6db5", strokeWidth: 3 },
            { tag: "line", x1: 230, y1: 180, x2: 90, y2: 40, stroke: "#d9622b", strokeWidth: 2, strokeDasharray: "6 4" },
            { tag: "circle", cx: 230, cy: 180, r: 5, fill: "#e2e8f0" },
            { tag: "circle", cx: 110, cy: 100, r: 5, fill: "#2aa6a0" },
            { tag: "circle", cx: 170, cy: 120, r: 5, fill: "#f2c14e" },
            { tag: "text", x: 318, y: 196, text: "Good X", fill: "#c8d6e5", fontSize: 11, textAnchor: "end" },
            { tag: "text", x: 58, y: 32, text: "Good Y", fill: "#c8d6e5", fontSize: 11, textAnchor: "start" }
          ]
        },
        hotspots: [
          { id: "ppf", x: 200, y: 160, label: "Production possibilities frontier" },
          { id: "autarky", x: 110, y: 100, label: "Autarky production point" },
          { id: "price", x: 100, y: 50, label: "World price (trade) line" },
          { id: "trade", x: 170, y: 120, label: "Consumption point with trade" }
        ]
      },
      {
        type: "sim",
        formula: "linear",
        prompt: "Two regions each have 10 labor hours (illustrative yields: Region A earns 4 bu wheat or 2 tech units per hour; Region B earns 3 bu wheat or 3 tech units per hour). Allocate each region's hours between wheat and tech goods to specialize by comparative advantage.",
        goalText: "Shift hours so total wheat output is at least 40 bushels AND tech goods output is at least 30 units (illustrative yields; each region has 10 hours total).",
        hint: "Give each region the good in which it has the lower opportunity cost, then check that both output targets are met.",
        explanation: "Only full specialization — Region A all wheat, Region B all tech — yields 40 bushels and 30 tech units, 5 more of each than the even 5/5 split (35 bushels, 25 tech). That extra output is the gain from specialization.",
        params: {
          metrics: [
            { id: "wheat", label: "Wheat Output", unit: "bu", decimals: 0, gaugeMax: 60, bias: 0, weights: { hoursA: 4, hoursB: 3 } },
            { id: "tech", label: "Tech Goods Output", unit: "units", decimals: 0, gaugeMax: 60, bias: 50, weights: { hoursA: -2, hoursB: -3 } }
          ]
        },
        controls: [
          { id: "hoursA", label: "Region A hours on wheat", min: 0, max: 10, step: 1, initial: 5 },
          { id: "hoursB", label: "Region B hours on wheat", min: 0, max: 10, step: 1, initial: 5 }
        ],
        check: {
          wheat: { min: 40 },
          tech: { min: 30 }
        },
        solution: { hoursA: 10, hoursB: 0 }
      }
    ]
  },
  {
    courseId: "econ-3",
    session: 4,
    title: "Labor Markets, Minimum Wages & Housing Costs",
    skill: "Analyze price floors like minimum wages and test housing affordability with the 30% rule and supply elasticity.",
    brief: "Labor markets work like other markets: the wage is the price of labor, with firms demanding and workers supplying. A minimum wage set above the market-clearing wage is a binding price floor — in the standard model it creates a surplus of labor (fewer jobs than job-seekers). Housing is a market too: where buildable land is scarce — the Reno area is ringed by mountains and public land — supply is relatively inelastic, so demand growth pushes rents up sharply. HUD counts households paying over 30% of income for housing as cost-burdened.",
    source: "OpenStax, Principles of Microeconomics — labor markets and price floors (openstax.org); U.S. HUD 30% housing-cost affordability standard (hud.gov)",
    steps: [
      {
        type: "quiz",
        prompt: "A state sets a minimum wage above the market-clearing wage for low-skill labor. In the standard supply-and-demand model, what is the direct effect?",
        choices: [
          "A surplus of labor — fewer jobs offered than workers seeking them",
          "An immediate shortage of workers",
          "Lower wages for all workers",
          "No effect on employment at all"
        ],
        answer: 0,
        hint: "A binding price floor sits above the equilibrium, so the quantity supplied exceeds the quantity demanded.",
        explanation: "When the minimum wage exceeds the equilibrium wage, firms demand less labor while more workers want jobs, creating a surplus (potential unemployment); economists debate how large the effect is in practice."
      },
      {
        type: "sort",
        buckets: [
          { id: "inelastic", label: "Relatively inelastic supply" },
          { id: "elastic", label: "Relatively elastic supply" }
        ],
        items: [
          { id: "i1", text: "Housing in a land-constrained downtown core", bucket: "inelastic" },
          { id: "i2", text: "Rental units in a flat, easily built-out valley", bucket: "elastic" },
          { id: "i3", text: "Specialized nurses in the short run", bucket: "inelastic" },
          { id: "i4", text: "Seasonal hospitality workers", bucket: "elastic" },
          { id: "i5", text: "Unique lakefront property", bucket: "inelastic" }
        ],
        prompt: "Sort each market by how responsive its supply is to a price change.",
        hint: "Ask whether producers can quickly add more units when the price rises — land and training take time; generic labor does not.",
        explanation: "Supply is inelastic when quantity cannot respond quickly (land-constrained housing, specialized skills) and elastic when more can be supplied quickly (generic seasonal labor)."
      },
      {
        type: "sim",
        formula: "budget",
        prompt: "A household takes home $3,000 per month (illustrative). Allocate it so rent stays within the 30%-of-income affordability standard and nothing is overspent.",
        goalText: "Keep rent at or under 30% of the $3,000 monthly income (illustrative) and keep the total allocation within it so the remaining balance is zero or positive.",
        hint: "The 30% rule caps rent at 30% of income; after that, distribute the rest across food, transport, and savings without overspending.",
        explanation: "Holding rent at or below 30% of income ($900 here) leaves room for other needs while keeping the budget balanced — the 30% line HUD uses to flag cost-burdened households.",
        params: {
          totalBudget: 3000,
          unit: "$",
          categories: [
            { id: "rent", label: "Rent" },
            { id: "food", label: "Food" },
            { id: "transport", label: "Transport" },
            { id: "savings", label: "Savings" }
          ]
        },
        controls: [
          { id: "rent", label: "Rent ($)", min: 0, max: 2000, step: 50, initial: 1500 },
          { id: "food", label: "Food ($)", min: 0, max: 1000, step: 50, initial: 400 },
          { id: "transport", label: "Transport ($)", min: 0, max: 600, step: 50, initial: 300 },
          { id: "savings", label: "Savings ($)", min: 0, max: 1000, step: 50, initial: 0 }
        ],
        check: {
          pct_rent: { max: 30 },
          remaining: { min: 0 }
        },
        solution: { rent: 900, food: 600, transport: 300, savings: 200 }
      }
    ]
  }
]);
