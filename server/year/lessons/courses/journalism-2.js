// journalism-2 — "Reporting & Media Methods" (tier 2): 4 Reno-day interactive mini-game sessions.
export default Object.freeze([
  {
    courseId: "journalism-2",
    session: 1,
    title: "Public Records, FOIA & Verification",
    skill: "File and use public-records requests (FOIA/state laws) and verify documents before publishing.",
    brief: "Reporters routinely build stories on documents: meeting minutes, budgets, incident reports, and records obtained through public-records laws such as the federal FOIA. You will sort what is requestable, define the verification steps for a sensitive document, and label a document-verification flow diagram.",
    source: "U.S. Dept. of Justice, 'What is FOIA?' (foia.gov) and 5 U.S.C. §552; Reporters Committee for Freedom of the Press, Open Government Guide (rcfp.org)",
    steps: [
      {
        type: "quiz",
        prompt: "Under the federal Freedom of Information Act, a records request is generally filed with...",
        choices: [
          "Any private company that receives federal funds",
          "Federal executive-branch agencies (not Congress or the courts)",
          "The White House press office only",
          "State legislatures"
        ],
        answer: 1,
        hint: "FOIA covers agencies like the EPA or DOJ — it does not reach Congress, the courts, or private parties.",
        explanation: "FOIA (5 U.S.C. §552) gives the public the right to request records from federal executive-branch agencies; exemptions (privacy, national security, law enforcement) can redact material, and each state has its own public-records law."
      },
      {
        type: "sort",
        prompt: "Sort each item into generally requestable public record or exempt/private material.",
        buckets: [
          { id: "public", label: "Public record (generally requestable)" },
          { id: "exempt", label: "Not a public record (exempt/private)" }
        ],
        items: [
          { id: "p1", text: "City council meeting minutes", bucket: "public" },
          { id: "p2", text: "Basic police incident reports (time, place, charge)", bucket: "public" },
          { id: "p3", text: "A judge's personal emails", bucket: "exempt" },
          { id: "p4", text: "County property tax rolls", bucket: "public" },
          { id: "p5", text: "Social Security numbers in a city employee's personnel file", bucket: "exempt" },
          { id: "p6", text: "Jail booking logs with required redactions", bucket: "public" }
        ],
        hint: "Ask whether a government agency holds the record and whether an exemption like personal privacy applies.",
        explanation: "Agencies must release non-exempt records such as minutes, budgets, tax rolls, and many reports; privacy, law-enforcement, and national-security exemptions protect material like Social Security numbers or personal correspondence. Exact rules differ by state law."
      },
      {
        type: "diagram",
        prompt: "Label each part of this document-verification flow before a sensitive document can be published.",
        hint: "The document sits in the middle; the magnifier checks its details, the linked file is an independent second source, and the calendar pins down when, by whom, and why.",
        explanation: "Verification means establishing provenance (who made the document and why), corroborating key claims with a second independent source, checking numbers and quotes, and confirming date, author, and context.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "rect", x: 140, y: 50, width: 80, height: 100, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "line", x1: 150, y1: 70, x2: 210, y2: 70, stroke: "#64748b", strokeWidth: 2 },
            { tag: "line", x1: 150, y1: 90, x2: 210, y2: 90, stroke: "#64748b", strokeWidth: 2 },
            { tag: "line", x1: 150, y1: 110, x2: 195, y2: 110, stroke: "#64748b", strokeWidth: 2 },
            { tag: "circle", cx: 230, cy: 140, r: 18, fill: "none", stroke: "#fbbf24", strokeWidth: 3 },
            { tag: "line", x1: 243, y1: 153, x2: 262, y2: 172, stroke: "#fbbf24", strokeWidth: 3 },
            { tag: "rect", x: 60, y: 140, width: 70, height: 40, fill: "#12233a", stroke: "#34d399", strokeWidth: 2 },
            { tag: "line", x1: 130, y1: 160, x2: 140, y2: 140, stroke: "#34d399", strokeWidth: 2, strokeDasharray: "4 3" },
            { tag: "rect", x: 75, y: 42, width: 40, height: 36, fill: "none", stroke: "#f472b6", strokeWidth: 2 },
            { tag: "line", x1: 75, y1: 52, x2: 115, y2: 52, stroke: "#f472b6", strokeWidth: 2 },
            { tag: "line", x1: 85, y1: 38, x2: 85, y2: 46, stroke: "#f472b6", strokeWidth: 2 },
            { tag: "line", x1: 105, y1: 38, x2: 105, y2: 46, stroke: "#f472b6", strokeWidth: 2 },
            { tag: "circle", cx: 88, cy: 64, r: 3, fill: "#f472b6" },
            { tag: "circle", cx: 102, cy: 64, r: 3, fill: "#f472b6" }
          ]
        },
        hotspots: [
          { id: "v1", label: "Original document & provenance", x: 180, y: 100 },
          { id: "v2", label: "Cross-check numbers & quotes", x: 230, y: 140 },
          { id: "v3", label: "Second independent source", x: 95, y: 160 },
          { id: "v4", label: "Date, author & context", x: 95, y: 60 }
        ]
      }
    ]
  },
  {
    courseId: "journalism-2",
    session: 2,
    title: "Per-Capita Rates & Margin of Error",
    skill: "Compare populations with per-capita rates and interpret a poll's margin of error instead of overclaiming.",
    brief: "Numbers make or break a story: raw counts mislead when populations differ, and every poll carries a margin of error. You will choose per-capita comparisons over raw counts, shrink a poll's margin of error by raising the sample size in a simulation, and sort poll claims into supported versus overclaimed.",
    source: "Mercer, A., '5 key things to know about the margin of error in election polls', Pew Research Center, 2016 (pewresearch.org); AAPOR, margin of sampling error (aapor.org)",
    steps: [
      {
        type: "quiz",
        prompt: "Two counties each recorded 50 burglaries last year. County A has 10,000 residents and County B has 100,000. Which comparison is fairer for a news story?",
        choices: [
          "Raw counts — 50 is 50",
          "Per-capita rates — burglaries per 1,000 residents",
          "Total police spending in dollars",
          "Whichever figure makes the more dramatic headline"
        ],
        answer: 1,
        hint: "Divide the count by the population so unlike-sized places can be compared on the same scale.",
        explanation: "Per-capita (per-person) rates normalize for population size, so a small county with 50 burglaries can be far more burglary-prone per resident than a large county with the same raw count."
      },
      {
        type: "sim",
        prompt: "A county survey asks residents to rate the mayor on a 0-100 scale; past surveys show a standard deviation of 15 points (illustrative). At 95% confidence (z = 1.96), raise the sample size n until the margin of error is at most 4 points.",
        formula: "stats",
        goalText: "Choose sample size n so the 95% margin of error MOE = z·σ/√n is at most 4 points, with σ = 15 and z = 1.96.",
        params: { sigma: 15, z: 1.96, unit: "pts" },
        controls: [
          { id: "n", label: "Sample size n", min: 10, max: 400, step: 10, initial: 10 }
        ],
        check: { moe: { max: 4 } },
        solution: { n: 60 },
        hint: "MOE shrinks like 1/√n: quadrupling the sample size only halves the error, so n has to grow well past 10.",
        explanation: "Margin of error = z·σ/√n. With σ = 15 and z = 1.96, n must be at least 55; n = 60 gives MOE ≈ 3.8 points while n = 10 gives ≈ 9.3. Bigger samples cost money, which is why journalists report the MOE instead of hiding it."
      },
      {
        type: "sort",
        prompt: "Sort each statement about a poll showing 52% support with a ±3-point margin of error.",
        buckets: [
          { id: "supported", label: "Supported by the poll" },
          { id: "overclaim", label: "Overclaiming the poll" }
        ],
        items: [
          { id: "c1", text: "'At 95% confidence the true support is likely between 49% and 55%'", bucket: "supported" },
          { id: "c2", text: "'The 3-point margin of error proves the candidate will win'", bucket: "overclaim" },
          { id: "c3", text: "'A 4-point lead with a ±3-point MOE on each share is too close to call'", bucket: "supported" },
          { id: "c4", text: "'95% of all voters support the measure'", bucket: "overclaim" },
          { id: "c5", text: "'Because the lead is smaller than the MOE, the poll cannot reliably rank them'", bucket: "supported" },
          { id: "c6", text: "'The poll proves voters have made up their minds'", bucket: "overclaim" }
        ],
        hint: "The MOE quantifies sampling uncertainty — it is not a probability that a specific outcome will happen.",
        explanation: "A ±3-point MOE at 95% confidence means the true value likely lies within 3 points of the estimate. It says nothing about who will win, and because the MOE on a lead is roughly double the MOE on each share, a modest lead may not be a real one."
      }
    ]
  },
  {
    courseId: "journalism-2",
    session: 3,
    title: "Sourcing & Attribution Conventions",
    skill: "Apply on-the-record, on-background, and off-the-record attribution rules and rank sources by reliability.",
    brief: "Everything a reporter publishes rests on sources, and the ground rules — on the record, on background, off the record — must be agreed before the interview. You will define the terms, sort quotes into the right convention, and label a sourcing-reliability ladder from strongest to weakest.",
    source: "Associated Press, News Values and Principles: anonymous sources and ground rules (ap.org); Society of Professional Journalists, SPJ Code of Ethics (spj.org)",
    steps: [
      {
        type: "quiz",
        prompt: "A source tells you something 'off the record.' What may the reporter do?",
        choices: [
          "Publish it with the source's name",
          "Publish it attributed to 'a source'",
          "Use it only as a lead to find confirmable, publishable information — not publish it directly",
          "Quote it anonymously with a job description"
        ],
        answer: 2,
        hint: "Off the record means the information itself cannot be published or attributed; it can only guide further reporting.",
        explanation: "Off the record: the information cannot be used or attributed. On background: usable with a generic description ('a senior official'). On the record: fully quotable and named. Agree on terms before the interview starts."
      },
      {
        type: "sort",
        prompt: "Sort each quote or use of information into the correct attribution convention.",
        buckets: [
          { id: "record", label: "On the record" },
          { id: "background", label: "On background" },
          { id: "off", label: "Off the record" }
        ],
        items: [
          { id: "q1", text: "'The bridge needs repairs,' said city engineer Maria Lopez", bucket: "record" },
          { id: "q2", text: "'According to a senior official familiar with the talks'", bucket: "background" },
          { id: "q3", text: "Information the source said cannot be published or attributed in any form", bucket: "off" },
          { id: "q4", text: "A quote attributed by full name and job title", bucket: "record" },
          { id: "q5", text: "'Sources familiar with the investigation say...'", bucket: "background" },
          { id: "q6", text: "A hint the reporter may use only to pursue other, publishable sources", bucket: "off" }
        ],
        hint: "On the record is fully quotable and named; background allows a vague attribution; off the record allows no publication at all.",
        explanation: "Attribution conventions protect sources and readers: on-record quotes are named, background quotes get a generic label, and off-record material can only steer further reporting."
      },
      {
        type: "diagram",
        prompt: "Label each rung of this sourcing-reliability ladder, strongest at the top.",
        hint: "Documents you can inspect yourself outrank secondhand accounts; anonymous tips sit at the bottom and must be confirmed.",
        explanation: "Primary documents and named firsthand sources are strongest; unnamed officials on background are usable with care and editor approval; anonymous tips are leads only — always corroborate before publishing.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "line", x1: 100, y1: 45, x2: 100, y2: 200, stroke: "#64748b", strokeWidth: 3 },
            { tag: "line", x1: 260, y1: 45, x2: 260, y2: 200, stroke: "#64748b", strokeWidth: 3 },
            { tag: "line", x1: 100, y1: 55, x2: 260, y2: 55, stroke: "#38bdf8", strokeWidth: 3 },
            { tag: "line", x1: 100, y1: 100, x2: 260, y2: 100, stroke: "#38bdf8", strokeWidth: 3 },
            { tag: "line", x1: 100, y1: 145, x2: 260, y2: 145, stroke: "#38bdf8", strokeWidth: 3 },
            { tag: "line", x1: 100, y1: 190, x2: 260, y2: 190, stroke: "#38bdf8", strokeWidth: 3 },
            { tag: "text", x: 272, y: 59, text: "Strongest", fill: "#94a3b8", fontSize: 11 },
            { tag: "text", x: 272, y: 194, text: "Weakest", fill: "#94a3b8", fontSize: 11 }
          ]
        },
        hotspots: [
          { id: "r1", label: "Primary document or firsthand record", x: 180, y: 55 },
          { id: "r2", label: "Named eyewitness or participant", x: 180, y: 100 },
          { id: "r3", label: "Unnamed official speaking on background", x: 180, y: 145 },
          { id: "r4", label: "Anonymous tip — corroborate before any use", x: 180, y: 190 }
        ]
      }
    ]
  },
  {
    courseId: "journalism-2",
    session: 4,
    title: "Libel, Actual Malice & Fair Use",
    skill: "Recognize defamation risk under NYT v. Sullivan's actual-malice standard and the fair-use limits of copyright.",
    brief: "Publishing carries legal risk: defamation law, shaped by New York Times v. Sullivan's actual-malice standard for public officials, and copyright's fair-use doctrine. You will define actual malice, sort publishing practices by libel or copyright risk, and label the chain a public-official libel plaintiff must prove.",
    source: "New York Times Co. v. Sullivan, 376 U.S. 254 (1964), via Oyez, oyez.org; U.S. Copyright Office, 'Fair Use' FAQ, copyright.gov/fair-use",
    steps: [
      {
        type: "quiz",
        prompt: "Under New York Times v. Sullivan (1964), a public official suing for libel must prove the false statement was published with 'actual malice,' meaning...",
        choices: [
          "With spite or ill will toward the official",
          "With knowledge that it was false, or reckless disregard for whether it was false",
          "With a deadline-driven mistake",
          "Without giving the official a chance to respond"
        ],
        answer: 1,
        hint: "Actual malice is a legal term of art — it concerns the publisher's knowledge, not hatred.",
        explanation: "Actual malice means publishing a falsehood knowing it was false or with reckless disregard for the truth. The standard protects robust reporting about public officials; private figures generally face a lower negligence standard."
      },
      {
        type: "sort",
        prompt: "Sort each publishing practice by whether it carries higher or lower legal risk (libel or copyright).",
        buckets: [
          { id: "high", label: "Higher legal risk" },
          { id: "low", label: "Lower legal risk (with care)" }
        ],
        items: [
          { id: "l1", text: "Accusing a named private person of a crime with no evidence", bucket: "high" },
          { id: "l2", text: "Clearly labeled opinion: 'In my column, this plan will fail'", bucket: "low" },
          { id: "l3", text: "Accurately quoting a public court record", bucket: "low" },
          { id: "l4", text: "Repeating another outlet's defamatory claim without checking it", bucket: "high" },
          { id: "l5", text: "Quoting a few lines of a new book in a review of it", bucket: "low" },
          { id: "l6", text: "Running a freelancer's entire photo without a license or permission", bucket: "high" }
        ],
        hint: "Truth is a defense and accurate reporting of public records is safer; republishing someone else's claim can still create liability, and fair use covers brief quotation, not whole works.",
        explanation: "Accurate reports of public records and labeled opinion carry less libel risk; unproven accusations and republished defamation carry more. Fair use (17 U.S.C. §107) weighs purpose, nature, amount, and market effect: brief review quotes fit, whole photos do not."
      },
      {
        type: "diagram",
        prompt: "Label each link in the chain a public-official libel plaintiff must prove under NYT v. Sullivan.",
        hint: "The chain runs from who the plaintiff is, to what was said, to the publisher's state of mind, to how strong the proof must be.",
        explanation: "A public-official plaintiff must prove a false, defamatory statement about an identifiable person, published with actual malice (knowledge of falsity or reckless disregard), and Sullivan requires that proof with convincing clarity. Truth is a defense.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "rect", x: 130, y: 34, width: 100, height: 32, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 116, y: 55, text: "A", fill: "#94a3b8", fontSize: 13, textAnchor: "end" },
            { tag: "line", x1: 180, y1: 66, x2: 180, y2: 77, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "180,79 175,71 185,71", fill: "#64748b" },
            { tag: "rect", x: 130, y: 79, width: 100, height: 32, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 116, y: 100, text: "B", fill: "#94a3b8", fontSize: 13, textAnchor: "end" },
            { tag: "line", x1: 180, y1: 111, x2: 180, y2: 122, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "180,124 175,116 185,116", fill: "#64748b" },
            { tag: "rect", x: 130, y: 124, width: 100, height: 32, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 116, y: 145, text: "C", fill: "#94a3b8", fontSize: 13, textAnchor: "end" },
            { tag: "line", x1: 180, y1: 156, x2: 180, y2: 167, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "180,169 175,161 185,161", fill: "#64748b" },
            { tag: "rect", x: 130, y: 169, width: 100, height: 32, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 116, y: 190, text: "D", fill: "#94a3b8", fontSize: 13, textAnchor: "end" }
          ]
        },
        hotspots: [
          { id: "k1", label: "Public-official plaintiff — actual malice applies", x: 180, y: 50 },
          { id: "k2", label: "False, defamatory statement about an identifiable person", x: 180, y: 95 },
          { id: "k3", label: "Published with knowledge of falsity or reckless disregard", x: 180, y: 140 },
          { id: "k4", label: "Proved by the plaintiff with convincing clarity", x: 180, y: 185 }
        ],
        distractors: ["Actual malice means personal hatred"]
      }
    ]
  }
]);
