// Course cse-4 "Computing Senior Capstone" (Computer Science & Engineering, College of Engineering).
// Four capstone-level interactive lessons. Schema and safety rules: server/year/lessons/validate.js.
// Simulation numbers (request counts, SLO budgets) are illustrative teaching values, not real service data.

const BG = '#0b1829';
const PANEL = '#16324f';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

// Circle markers drawn at each hotspot (the client draws its own numbered pin on top).
const marker = (x, y) => [
  { tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
];

export default Object.freeze([
  {
    courseId: 'cse-4',
    session: 1,
    title: 'Distributed Trade-offs: CAP, Replication and Sharding',
    skill: 'Explain the CAP theorem trade-off during a network partition, and contrast replication and sharding as scaling strategies.',
    brief: 'Spreading data and work across many machines buys scale and fault tolerance but adds failure modes. The CAP theorem says that while a network partition lasts, a system cannot be both consistent (every read sees the latest write) and available (every request to a live node gets a response); since real networks do partition, the choice is C or A during one. Replication copies data to several nodes (a primary plus read replicas), improving read scale and availability. Sharding splits data by key range or hash, improving write scale. Neither removes the CAP trade-off; they change where the cost of that choice lands.',
    source: 'Gilbert & Lynch, "Brewer\'s Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services" (2002); Brewer, "CAP Twelve Years Later" (2012); Kleppmann, Designing Data-Intensive Applications.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A network partition splits your system into two halves that cannot talk. According to the CAP theorem, what must the system give up?',
        choices: [
          'Nothing; partition tolerance handles it automatically',
          'It can keep any two of consistency, availability and partition tolerance, so during a partition it must sacrifice either consistency or availability',
          'It must always sacrifice partition tolerance',
          'It must always sacrifice availability and shut down',
        ],
        answer: 1,
        hint: 'CAP says a system can guarantee only two of the three properties at once. Partition tolerance is not optional in a real network, so the choice is between the other two.',
        explanation: 'During a partition you cannot both answer every request (availability) and guarantee every answer reflects the latest write (consistency), because the halves cannot coordinate. CP systems refuse some requests; AP systems answer, possibly with stale data.',
      },
      {
        type: 'sort',
        prompt: 'Sort each scaling move by whether it scales up (one bigger machine) or scales out (more machines).',
        buckets: [
          { id: 'up', label: 'Scale up (vertical)' },
          { id: 'out', label: 'Scale out (horizontal)' },
        ],
        items: [
          { id: 'bigbox', text: 'Buying the largest single server the cloud offers', bucket: 'up' },
          { id: 'cpu', text: 'Upgrading the CPU and RAM of the one app server', bucket: 'up' },
          { id: 'replicas', text: 'Adding read replicas behind a load balancer', bucket: 'out' },
          { id: 'shard', text: 'Sharding the database across machines by key range', bucket: 'out' },
          { id: 'regions', text: 'Splitting traffic by user ID across regions', bucket: 'out' },
          { id: 'cache', text: 'Adding a node to a distributed cache cluster', bucket: 'out' },
        ],
        hint: 'Ask whether the work is concentrated on one bigger box, or spread across several independent machines.',
        explanation: 'Scale up means a single more powerful machine, which is simple but has a ceiling. Scale out means adding machines: read replicas spread reads, sharding spreads data and writes by key, and regional splits spread traffic. Horizontal scaling is what makes large systems possible, at the cost of distributed complexity.',
      },
      {
        type: 'diagram',
        prompt: 'This deployment sketch shows a client, an app server, a primary database, a replica, and a network partition cutting the links. Label the marked parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 22, text: 'Partitioned deployment, sketch', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Nodes
            { tag: 'rect', x: 30, y: 40, width: 50, height: 30, rx: 5, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'rect', x: 150, y: 40, width: 60, height: 30, rx: 5, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 280, y: 40, width: 50, height: 30, rx: 5, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'rect', x: 150, y: 160, width: 60, height: 30, rx: 5, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            // Links
            { tag: 'line', x1: 80, y1: 55, x2: 150, y2: 55, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 210, y1: 55, x2: 280, y2: 55, stroke: INK, strokeWidth: 2, strokeDasharray: '6,4' },
            { tag: 'line', x1: 180, y1: 70, x2: 180, y2: 160, stroke: INK, strokeWidth: 2 },
            // The partition itself
            { tag: 'line', x1: 245, y1: 30, x2: 245, y2: 200, stroke: ROSE, strokeWidth: 3, strokeDasharray: '9,5' },
            ...marker(55, 55),
            ...marker(180, 55),
            ...marker(245, 115),
            ...marker(305, 55),
            ...marker(180, 175),
          ],
        },
        hotspots: [
          { id: 'client', x: 55, y: 55, label: 'Client' },
          { id: 'app', x: 180, y: 55, label: 'Application server' },
          { id: 'part', x: 245, y: 115, label: 'Network partition (links severed)' },
          { id: 'db', x: 305, y: 55, label: 'Primary database' },
          { id: 'replica', x: 180, y: 175, label: 'Read replica' },
        ],
        distractors: ['Load balancer', 'CDN edge cache'],
        hint: 'The red dashed line is where the network fails. The app can still reach the replica but the dashed link to the primary is cut, which is exactly when CAP forces a choice.',
        explanation: 'The client talks to the app server; the app sends writes to the primary database, which copies them to the read replica that serves reads. The red dashed line is the partition severing the app-to-primary link: now the system must choose between refusing writes (consistency) or accepting them without the primary (availability).',
      },
    ],
  },
  {
    courseId: 'cse-4',
    session: 2,
    title: 'Application Security: Threat Modeling, Injection, XSS, Hashing vs Encryption',
    skill: 'Run a basic STRIDE-style threat model on a data flow, and distinguish SQL injection and XSS from hashing and encryption uses.',
    brief: 'Application security starts with a threat model: draw the system as data flows between processes and data stores, mark a trust boundary around what you control, and ask what an attacker could do at each crossing, using STRIDE (spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege). The most common web bugs are injection flaws: SQL injection when user input is concatenated into a query, and XSS when unescaped input is rendered as HTML. Hashing is one-way, for passwords and integrity; encryption is two-way with a key, for data at rest and in transit.',
    source: 'OWASP Top 10 (owasp.org) and OWASP SQL Injection Prevention / XSS Prevention cheat sheets; Microsoft SDL STRIDE threat modeling; NIST SP 800-63B Digital Identity Guidelines (password verifiers must use salted hashes).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A login handler builds its query by string concatenation: "SELECT * FROM users WHERE name = \'" + input + "\'". The attacker enters \' OR \'1\'=\'1 as the name. What happens?',
        choices: [
          'The database rejects the malformed quote and nothing runs',
          'The WHERE clause becomes always true, so the query returns every row and can bypass authentication',
          'The input is hashed first, so it is safe',
          'The browser blocks the request before it reaches the server',
        ],
        answer: 1,
        hint: 'Substitute the input into the string and read the resulting SQL literally: what does the WHERE clause compare?',
        explanation: 'The input closes the quote and adds OR \'1\'=\'1, making the predicate always true, so the query returns all users. The fix is parameterized queries (prepared statements), which keep code and data separate; escaping alone is fragile.',
      },
      {
        type: 'sort',
        prompt: 'Sort each use by whether it calls for a one-way hash or for reversible encryption.',
        buckets: [
          { id: 'hash', label: 'Hash (one-way)' },
          { id: 'enc', label: 'Encrypt (two-way, keyed)' },
        ],
        items: [
          { id: 'pw', text: 'Storing user passwords with bcrypt or Argon2', bucket: 'hash' },
          { id: 'sum', text: 'Verifying a downloaded file against a published SHA-256 checksum', bucket: 'hash' },
          { id: 'dedupe', text: 'Detecting duplicate uploads by comparing SHA-256 digests', bucket: 'hash' },
          { id: 'disk', text: 'Full-disk encryption on a laptop (FileVault, BitLocker)', bucket: 'enc' },
          { id: 'tls', text: 'TLS protecting traffic in transit', bucket: 'enc' },
          { id: 'col', text: 'Reversible encryption of PII columns the app must read back', bucket: 'enc' },
        ],
        hint: 'Ask: does anyone ever need to recover the original value? If no, hash it. If yes, encrypt it with a managed key.',
        explanation: 'Passwords are checked by recomputing a slow, salted password hash (bcrypt, Argon2, scrypt), and files by recomputing a digest such as SHA-256; neither is ever reversed. Data that must be read back, at rest or in transit, needs reversible encryption (for example AES inside TLS or disk encryption) with keys managed properly.',
      },
      {
        type: 'diagram',
        prompt: 'This data-flow diagram shows an external user, a web app and a database inside a dashed trust boundary. Label the marked parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 22, text: 'Data-flow diagram, sketch', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Trust boundary around app + db
            { tag: 'rect', x: 120, y: 40, width: 210, height: 155, rx: 8, fill: 'none', stroke: ROSE, strokeWidth: 2, strokeDasharray: '8,5' },
            // External user
            { tag: 'circle', cx: 60, cy: 110, r: 13, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            // Data flow user -> app
            { tag: 'line', x1: 74, y1: 104, x2: 138, y2: 80, stroke: AMBER, strokeWidth: 2.5 },
            { tag: 'polygon', points: '146,77 132,76 139,88', fill: AMBER },
            // App process
            { tag: 'rect', x: 140, y: 55, width: 60, height: 30, rx: 5, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            // Data flow app -> db
            { tag: 'line', x1: 170, y1: 85, x2: 170, y2: 152, stroke: AMBER, strokeWidth: 2.5 },
            { tag: 'polygon', points: '170,160 163,148 177,148', fill: AMBER },
            // Data store
            { tag: 'rect', x: 140, y: 155, width: 60, height: 30, rx: 5, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            ...marker(60, 110),
            ...marker(110, 95),
            ...marker(170, 70),
            ...marker(170, 170),
            ...marker(300, 40),
          ],
        },
        hotspots: [
          { id: 'user', x: 60, y: 110, label: 'External user (untrusted input)' },
          { id: 'flow', x: 110, y: 95, label: 'Data flow crossing into the system' },
          { id: 'app', x: 170, y: 70, label: 'Application process' },
          { id: 'db', x: 170, y: 170, label: 'Data store' },
          { id: 'bound', x: 300, y: 40, label: 'Trust boundary' },
        ],
        distractors: ['Firewall rule', 'CDN cache'],
        hint: 'The dashed red rectangle is the line between what the team controls and what it does not. Everything outside it is untrusted; validate every flow that crosses it.',
        explanation: 'The external user is untrusted; their input crosses the trust boundary (red dashed line) into the app process, which then reads and writes the data store. Threat modeling asks what an attacker could do at each element and each crossing: inject, spoof, tamper, read, or flood.',
      },
    ],
  },
  {
    courseId: 'cse-4',
    session: 3,
    title: 'The Testing Pyramid: Unit, Integration, E2E, Property Tests and CI',
    skill: 'Classify tests into unit, integration, end-to-end and property-based levels, and explain how a CI pipeline gates each level.',
    brief: 'Automated tests form a pyramid. Unit tests are many, fast and isolated: one function or class with its dependencies mocked. Integration tests are fewer: real modules or services wired together, like an API against a test database. End-to-end tests are the fewest and slowest: a scripted user journey through the whole system, often in a browser. Property-based tests sit alongside: instead of fixed examples, a framework generates random inputs and checks invariants, such as "the output of sort is always ordered and contains the same elements". A CI pipeline runs these levels on every commit, fast levels first, so breakage is caught in minutes.',
    source: 'Vocke, "The Practical Test Pyramid" (martinfowler.com, 2018); Google Testing Blog, "Just Say No to More End-to-End Tests"; Hypothesis (Python) and fast-check (JS) property-based testing documentation.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which of these is a property-based test for a sorting function?',
        choices: [
          'Check that sort([3, 1, 2]) returns [1, 2, 3]',
          'For many randomly generated arrays, assert the output is sorted and is a permutation of the input',
          'Click the sort button in the UI and wait for the page to reload',
          'Time the sort of one million elements on the CI machine',
        ],
        answer: 1,
        hint: 'Property-based testing replaces hand-picked examples with a general claim ("for all inputs...") that a generator tries to falsify.',
        explanation: 'A property test states an invariant, here "output is ordered and contains exactly the input elements", and the framework generates hundreds of random inputs to find counterexamples. Fixed-input assertions are example-based unit tests; the UI click is an E2E test.',
      },
      {
        type: 'sort',
        prompt: 'Sort each test activity by its level in the testing pyramid.',
        buckets: [
          { id: 'unit', label: 'Unit (isolated, mocked)' },
          { id: 'int', label: 'Integration (real wiring)' },
          { id: 'e2e', label: 'End-to-end (full journey)' },
        ],
        items: [
          { id: 'fn', text: 'Testing one pure function with no dependencies', bucket: 'unit' },
          { id: 'stub', text: 'Testing a class with its direct dependencies stubbed', bucket: 'unit' },
          { id: 'api', text: 'Testing an API endpoint against a real test database', bucket: 'int' },
          { id: 'http', text: 'Testing two services talking to each other over HTTP', bucket: 'int' },
          { id: 'browser', text: 'Driving a browser through a full checkout flow', bucket: 'e2e' },
          { id: 'journey', text: 'A scripted user journey from login to purchase confirmation', bucket: 'e2e' },
        ],
        hint: 'How much of the real system is involved, and how fast does it run? More real wiring and slower runs mean a higher level.',
        explanation: 'Unit tests mock dependencies and run in milliseconds. Integration tests wire real components together, like an app and a database or two services. E2E tests drive the entire system through a user journey; they are the most realistic and the most brittle, so you keep few of them.',
      },
      {
        type: 'diagram',
        prompt: 'This sketch shows a testing pyramid with a CI gate beside it. Label the marked parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 22, text: 'Test levels and CI', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Pyramid: wide base, narrow top
            { tag: 'polygon', points: '60,190 300,190 260,150 100,150', fill: '#1e3a5f', stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '100,150 260,150 220,110 140,110', fill: '#274b73', stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '140,110 220,110 200,70 160,70', fill: '#31608c', stroke: CYAN, strokeWidth: 2 },
            // CI gate box at the upper right, feeding the pyramid
            { tag: 'rect', x: 270, y: 50, width: 60, height: 40, rx: 6, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'line', x1: 270, y1: 70, x2: 228, y2: 70, stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '218,70 228,64 228,76', fill: MINT },
            ...marker(110, 170),
            ...marker(180, 130),
            ...marker(180, 86),
            ...marker(300, 70),
          ],
        },
        hotspots: [
          { id: 'unit', x: 110, y: 170, label: 'Unit tests: many, fast, isolated' },
          { id: 'int', x: 180, y: 130, label: 'Integration tests: fewer, real dependencies' },
          { id: 'e2e', x: 180, y: 86, label: 'End-to-end tests: fewest, slowest' },
          { id: 'ci', x: 300, y: 70, label: 'CI pipeline gating each commit' },
        ],
        distractors: ['Load testing rig', 'Manual QA checklist'],
        hint: 'The base of a pyramid is the biggest layer: the cheapest tests are the most numerous. The box at the upper right is the automation that runs the tests on every commit.',
        explanation: 'Most tests should be fast unit tests at the base, a thinner band of integration tests in the middle, and only a handful of slow E2E tests at the top. The CI pipeline runs the levels automatically, fastest first, so regressions surface in minutes, not days.',
      },
    ],
  },
  {
    courseId: 'cse-4',
    session: 4,
    title: 'Observability: Latency Percentiles, SLOs and Error Budgets',
    skill: 'Interpret p50/p95/p99 latency percentiles, distinguish SLIs, SLOs and SLAs, and compute an error budget from an availability SLO.',
    brief: 'You cannot operate a service you cannot see. Observability rests on logs, metrics and traces. Latency is summarized with percentiles: p50 is the median, p95 and p99 describe the slow tail, and averages hide exactly the tail that users feel. A service-level indicator (SLI) is the measured quantity, such as the share of requests under 300 ms. A service-level objective (SLO) is the target, such as 99.9% under 300 ms. A service-level agreement (SLA) is the contractual promise with penalties. The error budget is what the SLO leaves you: at 99.9% availability you may fail 0.1% of requests, which is what you spend on risky releases.',
    source: 'Beyer, Jones, Petoff & Murphy, Site Reliability Engineering (O\'Reilly, 2016), ch. 3-4 on SLIs/SLOs and error budgets; Gregg, Systems Performance (2nd ed.), on percentiles; Google SRE Workbook ch. 2-3.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Your API reports p50 latency of 80 ms and p99 latency of 400 ms. What does the p99 reading mean?',
        choices: [
          'The average request takes 400 ms',
          '1% of requests are slower than 400 ms; the slow tail is much worse than the median suggests',
          'The server is down 1% of the time',
          '400 ms is the maximum possible latency',
        ],
        answer: 1,
        hint: 'A percentile splits requests into 100 equal slices: p99 is the boundary above which the slowest 1% sit.',
        explanation: 'p99 = 400 ms means only 1 in 100 requests exceeds 400 ms, while half finish within 80 ms. Reporting only the median or the average would hide that tail, which is where frustrated users live, so SLOs are usually written on p95 or p99.',
      },
      {
        type: 'sort',
        prompt: 'Sort each item into service-level indicator (SLI), objective (SLO) or agreement (SLA).',
        buckets: [
          { id: 'sli', label: 'SLI (measured indicator)' },
          { id: 'slo', label: 'SLO (target)' },
          { id: 'sla', label: 'SLA (contract with penalties)' },
        ],
        items: [
          { id: 'm1', text: 'Percentage of requests served under 300 ms, as measured', bucket: 'sli' },
          { id: 'm2', text: 'Error rate of the checkout API', bucket: 'sli' },
          { id: 't1', text: 'Target: 99.9% of requests under 300 ms', bucket: 'slo' },
          { id: 't2', text: 'Goal: error rate below 0.1%', bucket: 'slo' },
          { id: 'c1', text: 'Public contract promising credits if 99% is missed', bucket: 'sla' },
          { id: 'c2', text: 'Terms-of-service promise of 99.9% uptime with refunds', bucket: 'sla' },
        ],
        hint: 'Measured quantities are indicators; internal targets are objectives; promises with consequences in a contract are agreements.',
        explanation: 'SLIs are the raw measurements (latency share, error rate). SLOs set the internal targets on those measurements. SLAs are the externally published promises, usually looser than the SLO, with penalties attached.',
      },
      {
        type: 'sim',
        prompt: 'The service handles a fixed 100,000 requests per month (illustrative). Set the monthly availability SLO so the allowed failure count lands exactly on 100 requests, i.e. a 99.9% SLO error budget.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'allowed', label: 'Allowed failed requests (of 100,000)', bias: 100000, weights: { slo: -1000 }, unit: 'requests', decimals: 0, gaugeMax: 1000 },
            { id: 'budgetPct', label: 'Error budget as share of requests', bias: 100, weights: { slo: -1 }, unit: '%', decimals: 2, gaugeMax: 1 },
          ],
        },
        goalText: 'Allowed failed requests between 99 and 101 (the 99.9% error budget of 100 failures out of 100,000).',
        controls: [
          { id: 'slo', label: 'Monthly availability SLO', min: 99, max: 100, step: 0.1, initial: 100, unit: '%' },
        ],
        check: { allowed: { min: 99, max: 101 } },
        solution: { slo: 99.9 },
        hint: 'allowed failures = 100,000 x (100 - SLO) / 100. Which SLO makes that product exactly 100?',
        explanation: '100,000 x (100 - 99.9)/100 = 100 allowed failures, a 0.1% error budget. The team may spend those 100 failures on risky deploys; when the budget is spent, freeze changes and invest in reliability until it recovers.',
      },
    ],
  },
]);
