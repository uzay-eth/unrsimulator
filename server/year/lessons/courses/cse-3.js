// cse-3 — "Engineering Systems Lab" (tier 3): 4 Reno-day interactive mini-game sessions.
export default Object.freeze([
  {
    courseId: "cse-3",
    session: 1,
    title: "Memory Hierarchy & Cache Locality",
    skill: "Explain the memory hierarchy via spatial/temporal locality and tune a cache hit rate to an average-latency target.",
    brief: "Computers juggle several storage layers that trade speed against capacity, and programs run fast when the data they need is already close to the CPU. You will explain why caches work, rank storage layers from registers to archive, and tune a cache hit rate in a simulation until the average access time hits its target.",
    source: "Patterson, D. A. & Hennessy, J. L., Computer Organization and Design, 5th ed., Morgan Kaufmann, 2013, ch. 5 (memory hierarchy & cache)",
    steps: [
      {
        type: "quiz",
        prompt: "Why does a tiny CPU cache make programs faster?",
        choices: [
          "It stores the entire program permanently",
          "Programs reuse recently used data (temporal locality) and nearby data (spatial locality), so most accesses hit fast cache memory",
          "It replaces the hard drive",
          "It overclocks the CPU"
        ],
        answer: 1,
        hint: "Think about loops reusing the same variables and arrays stored next to each other in memory.",
        explanation: "Locality of reference means accesses cluster in time (temporal) and space (spatial); a small, fast cache holding those hot addresses serves most requests in nanoseconds instead of waiting for DRAM."
      },
      {
        type: "sort",
        prompt: "Sort each storage technology into its level of the memory hierarchy.",
        buckets: [
          { id: "cpu", label: "Registers & cache (fastest, smallest)" },
          { id: "ram", label: "Main memory (DRAM)" },
          { id: "disk", label: "Disk & archive (largest, slowest)" }
        ],
        items: [
          { id: "m1", text: "CPU registers", bucket: "cpu" },
          { id: "m2", text: "L1/L2 cache (SRAM)", bucket: "cpu" },
          { id: "m3", text: "Main memory (DRAM)", bucket: "ram" },
          { id: "m4", text: "SSD (flash storage)", bucket: "disk" },
          { id: "m5", text: "Hard disk drive (HDD)", bucket: "disk" },
          { id: "m6", text: "Tape / cloud archive", bucket: "disk" }
        ],
        hint: "Speed and cost per byte run opposite to capacity: the closer to the CPU, the faster and smaller.",
        explanation: "The hierarchy runs registers, then L1/L2 cache, then DRAM, then SSD/HDD, then archive — latency rises from under a nanosecond to milliseconds (seconds or more for archives) while capacity grows in the same direction."
      },
      {
        type: "sim",
        prompt: "In this illustrative model a cache hit takes 4 ns and a miss that goes to DRAM takes 80 ns in total, so the average access time is hitRate·4 + (1−hitRate)·80. Raise the hit rate until the average is at most 20 ns.",
        formula: "linear",
        goalText: "Set the cache hit rate so the average memory access time (AMAT) is at most 20 ns.",
        params: {
          metrics: [
            { id: "amat", label: "Average memory access time", unit: "ns", decimals: 2, gaugeMax: 100, bias: 80, weights: { hitRate: -76 } }
          ]
        },
        controls: [
          { id: "hitRate", label: "Cache hit rate", min: 0, max: 1, step: 0.05, initial: 0 }
        ],
        check: { amat: { max: 20 } },
        solution: { hitRate: 0.8 },
        hint: "AMAT = 80 − 76·hitRate; solve for the hit rate that reaches 20 ns, then round to the slider grid.",
        explanation: "The hit rate must reach 60/76 ≈ 0.79, so 0.8 on this grid: AMAT = 0.8·4 + 0.2·80 = 19.2 ns. Locality is what makes high hit rates achievable in real programs, which is why cache-friendly data layout matters."
      }
    ]
  },
  {
    courseId: "cse-3",
    session: 2,
    title: "Concurrency, Mutexes & Deadlock",
    skill: "Define race conditions and mutexes, list the four Coffman deadlock conditions, and read a lock bitmask.",
    brief: "When threads share memory, the order in which they run can change the result — that is a race condition. Locks (mutexes) prevent it, but if all four Coffman conditions hold at once, a system can deadlock. You will define the race, sort the Coffman conditions, and set a thread's lock bitmask in a simulation.",
    source: "Coffman, E. G., Elphick, M. J., & Shoshani, A., 'System Deadlocks', ACM Computing Surveys 3(2), 1971; Silberschatz, Operating System Concepts, 10th ed., Wiley, 2018",
    steps: [
      {
        type: "quiz",
        prompt: "Two threads each run 'balance = balance + 1' on a shared variable at the same time and one update is lost. This is...",
        choices: [
          "A race condition",
          "A cache miss",
          "A page fault",
          "Normal, harmless behavior"
        ],
        answer: 0,
        hint: "The final value depends on the unlucky interleaving of the two threads' read-modify-write steps.",
        explanation: "A race condition occurs when correctness depends on the relative timing of concurrent operations; a mutex serializes the critical section so the updates cannot interleave."
      },
      {
        type: "sort",
        prompt: "Sort each item into one of the four Coffman deadlock conditions or not.",
        buckets: [
          { id: "coffman", label: "Coffman deadlock condition" },
          { id: "not", label: "Not a Coffman condition" }
        ],
        items: [
          { id: "d1", text: "Mutual exclusion — a resource can be held by only one process", bucket: "coffman" },
          { id: "d2", text: "Hold and wait — holding one resource while requesting another", bucket: "coffman" },
          { id: "d3", text: "No preemption — resources cannot be forcibly taken away", bucket: "coffman" },
          { id: "d4", text: "Circular wait — each process waits on the next in a cycle", bucket: "coffman" },
          { id: "d5", text: "Priority inversion — a low-priority task blocks a high-priority one", bucket: "not" },
          { id: "d6", text: "Starvation — a process never gets scheduled", bucket: "not" }
        ],
        hint: "Coffman's four are mutual exclusion, hold-and-wait, no preemption, and circular wait; breaking any one prevents deadlock.",
        explanation: "Deadlock requires all four Coffman conditions simultaneously: mutual exclusion, hold and wait, no preemption, and circular wait. Eliminating any single condition makes deadlock impossible."
      },
      {
        type: "sim",
        prompt: "A thread's lock-word has one bit per mutex (1 = held). It still holds mutexes 1 and 7 from an earlier step (lock-word 130). To update the account table it must hold exactly mutexes 0, 2 and 5. Set the bits.",
        formula: "binary",
        goalText: "Release mutexes 1 and 7 and hold exactly mutexes 0, 2 and 5, so the decimal lock-word equals the matching bitmask.",
        params: { bits: 8 },
        controls: [
          { id: "b0", label: "Mutex 0 (LSB)", min: 0, max: 1, step: 1, initial: 0 },
          { id: "b1", label: "Mutex 1", min: 0, max: 1, step: 1, initial: 1 },
          { id: "b2", label: "Mutex 2", min: 0, max: 1, step: 1, initial: 0 },
          { id: "b3", label: "Mutex 3", min: 0, max: 1, step: 1, initial: 0 },
          { id: "b4", label: "Mutex 4", min: 0, max: 1, step: 1, initial: 0 },
          { id: "b5", label: "Mutex 5", min: 0, max: 1, step: 1, initial: 0 },
          { id: "b6", label: "Mutex 6", min: 0, max: 1, step: 1, initial: 0 },
          { id: "b7", label: "Mutex 7 (MSB)", min: 0, max: 1, step: 1, initial: 1 }
        ],
        check: { decimal: { min: 37, max: 37 } },
        solution: { b0: 1, b1: 0, b2: 1, b3: 0, b4: 0, b5: 1, b6: 0, b7: 0 },
        hint: "Each bit is one mutex; the decimal value is the sum of 2^i over every bit still set — work out 2^0 + 2^2 + 2^5.",
        explanation: "Holding mutexes 0, 2 and 5 gives the bitmask 0b00100101 = 1 + 4 + 32 = 37. Holding only the locks you need, and always acquiring them in one fixed global order, breaks the circular-wait condition and prevents deadlock."
      }
    ]
  },
  {
    courseId: "cse-3",
    session: 3,
    title: "HTTP, Status Codes & TLS",
    skill: "Trace the HTTP request/response lifecycle and the TLS handshake, and classify status codes by family.",
    brief: "Every web page load is a structured conversation: the browser sends an HTTP request, the server answers with a status code, and TLS wraps the exchange in encryption. You will explain what TLS adds, sort status codes into their families, and label each step of the TLS handshake.",
    source: "IETF RFC 9110 'HTTP Semantics' (2022) and RFC 8446 'The TLS Protocol Version 1.3' (2018), rfc-editor.org",
    steps: [
      {
        type: "quiz",
        prompt: "In HTTPS, what does TLS add compared with plain HTTP?",
        choices: [
          "Faster DNS lookup",
          "Encryption of the traffic plus server authentication via a certificate, with integrity checks",
          "A larger set of status codes",
          "Nothing — HTTPS is just a different port number"
        ],
        answer: 1,
        hint: "Think about eavesdroppers on the network and how the browser knows it is talking to the real server.",
        explanation: "TLS (RFC 8446) encrypts the connection, authenticates the server with a digital certificate, and provides integrity, so requests, cookies, and responses cannot be read or altered in transit."
      },
      {
        type: "sort",
        prompt: "Sort each HTTP status code into its family.",
        buckets: [
          { id: "ok", label: "2xx/3xx — success or redirect" },
          { id: "client", label: "4xx — client error" },
          { id: "server", label: "5xx — server error" }
        ],
        items: [
          { id: "h1", text: "200 OK", bucket: "ok" },
          { id: "h2", text: "301 Moved Permanently", bucket: "ok" },
          { id: "h3", text: "404 Not Found", bucket: "client" },
          { id: "h4", text: "401 Unauthorized", bucket: "client" },
          { id: "h5", text: "500 Internal Server Error", bucket: "server" },
          { id: "h6", text: "503 Service Unavailable", bucket: "server" }
        ],
        hint: "The first digit tells the family: 2xx success, 3xx redirect, 4xx the client's mistake, 5xx the server's.",
        explanation: "Status codes are grouped by first digit — 2xx success, 3xx redirection, 4xx client errors such as 404 and 401, and 5xx server errors such as 500 and 503."
      },
      {
        type: "diagram",
        prompt: "Label each message arrow in this TLS/HTTPS handshake between client and server.",
        hint: "The client speaks first and already sends its key share; the server answers with its own key share and certificate; the client confirms with Finished; then all data flows encrypted.",
        explanation: "In TLS 1.3 the ClientHello carries the client's key share; the server replies with ServerHello (its key share), then its certificate, CertificateVerify and Finished; the client checks them and sends Finished, and HTTP flows encrypted.",
        svg: {
          viewBox: "0 0 360 220",
          shapes: [
            { tag: "rect", x: 0, y: 0, width: 360, height: 220, fill: "#0b1829" },
            { tag: "rect", x: 50, y: 70, width: 60, height: 120, fill: "#12233a", stroke: "#38bdf8", strokeWidth: 2 },
            { tag: "text", x: 80, y: 135, text: "A", fill: "#e2e8f0", fontSize: 14, textAnchor: "middle" },
            { tag: "rect", x: 250, y: 70, width: 60, height: 120, fill: "#12233a", stroke: "#34d399", strokeWidth: 2 },
            { tag: "text", x: 280, y: 135, text: "B", fill: "#e2e8f0", fontSize: 14, textAnchor: "middle" },
            { tag: "line", x1: 110, y1: 90, x2: 250, y2: 90, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "250,90 242,85 242,95", fill: "#64748b" },
            { tag: "line", x1: 250, y1: 120, x2: 110, y2: 120, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "110,120 118,115 118,125", fill: "#64748b" },
            { tag: "line", x1: 110, y1: 150, x2: 250, y2: 150, stroke: "#64748b", strokeWidth: 2 },
            { tag: "polygon", points: "250,150 242,145 242,155", fill: "#64748b" },
            { tag: "line", x1: 110, y1: 180, x2: 250, y2: 180, stroke: "#fbbf24", strokeWidth: 2, strokeDasharray: "6 4" },
            { tag: "polygon", points: "130,180 138,175 138,185", fill: "#fbbf24" },
            { tag: "polygon", points: "230,180 222,175 222,185", fill: "#fbbf24" }
          ]
        },
        hotspots: [
          { id: "t1", label: "ClientHello — versions, ciphers & key share", x: 160, y: 90 },
          { id: "t2", label: "ServerHello + key share, then certificate", x: 200, y: 120 },
          { id: "t3", label: "Client Finished — handshake confirmed", x: 160, y: 150 },
          { id: "t4", label: "Encrypted application data (HTTPS)", x: 200, y: 180 }
        ]
      }
    ]
  },
  {
    courseId: "cse-3",
    session: 4,
    title: "Keys, Normalization & ACID",
    skill: "Apply primary-key and normalization rules and guarantee transactions with the ACID properties.",
    brief: "Relational databases organize data into tables linked by keys, normalize it to remove duplication, and keep transactions ACID so records stay consistent even when systems crash. You will identify primary-key rules, sort the ACID properties, and tune an illustrative query-cost model with an index in a simulation.",
    source: "Codd, E. F., 'A Relational Model of Data for Large Shared Data Banks', CACM 13(6), 1970; Härder, T. & Reuter, A., 'Principles of Transaction-Oriented Database Recovery', ACM Computing Surveys 15(4), 1983",
    steps: [
      {
        type: "quiz",
        prompt: "Which property must a primary key satisfy?",
        choices: [
          "It must be a person's full name",
          "It uniquely identifies each row and cannot be NULL",
          "It must be sorted alphabetically",
          "It may repeat as long as the table is small"
        ],
        answer: 1,
        hint: "A key's job is to point at exactly one row — always.",
        explanation: "A primary key uniquely identifies every row and is never NULL; foreign keys reference it to link tables, and normalization (1NF-3NF) removes duplicated data so each fact is stored once."
      },
      {
        type: "sort",
        prompt: "Sort each term into an ACID transaction property or not.",
        buckets: [
          { id: "acid", label: "ACID property" },
          { id: "notacid", label: "Not an ACID property" }
        ],
        items: [
          { id: "t1", text: "Atomicity — a transaction is all-or-nothing", bucket: "acid" },
          { id: "t2", text: "Consistency — the transaction preserves database rules", bucket: "acid" },
          { id: "t3", text: "Isolation — concurrent transactions do not interfere", bucket: "acid" },
          { id: "t4", text: "Durability — committed data survives a crash", bucket: "acid" },
          { id: "t5", text: "Availability — the database always answers queries", bucket: "notacid" },
          { id: "t6", text: "Scalability — the database grows with demand", bucket: "notacid" }
        ],
        hint: "ACID stands for Atomicity, Consistency, Isolation, Durability; availability and scalability are system qualities, not part of ACID.",
        explanation: "ACID guarantees transactions are atomic (all or nothing), consistent (rules hold before and after), isolated (no interference between concurrent transactions), and durable (committed changes survive crashes)."
      },
      {
        type: "sim",
        prompt: "In this illustrative cost model, a full scan of 10,000 rows costs about 110 ms: cost = 10 + 0.01·rows − 9·index. Add the index and cut the scanned rows so the estimated cost is at most 20 ms.",
        formula: "linear",
        goalText: "Set rows scanned and index usage so the estimated query cost is at most 20 ms (illustrative model: cost = 10 + 0.01·rows − 9·idx).",
        params: {
          metrics: [
            { id: "costMs", label: "Estimated query cost", unit: "ms", decimals: 1, gaugeMax: 200, bias: 10, weights: { rows: 0.01, idx: -9 } }
          ]
        },
        controls: [
          { id: "rows", label: "Rows scanned", min: 0, max: 10000, step: 100, initial: 10000 },
          { id: "idx", label: "Index used (0/1)", min: 0, max: 1, step: 1, initial: 0 }
        ],
        check: { costMs: { max: 20 } },
        solution: { rows: 1000, idx: 1 },
        hint: "The index flag subtracts a fixed 9 ms; cutting rows from 10,000 to about 1,000 does the rest.",
        explanation: "Indexes built on keys let a query seek only matching rows instead of scanning the whole table, which is why queries on indexed columns can run orders of magnitude faster on large tables (numbers here are illustrative)."
      }
    ]
  }
]);
