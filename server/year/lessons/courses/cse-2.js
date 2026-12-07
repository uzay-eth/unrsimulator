// Course pack: cse-2 Systems & Algorithms (Computer Science & Engineering, College of Engineering).
// Four Reno-day sessions, three interactive mini-game steps each; all four game types appear across the course.
// Builds on cse-1 (binary, CPU/memory, linear vs. binary search, IPv4) without repeating it.

const BG = '#0b1829';
const PANEL = '#16324f';
const CYAN = '#3fa7ff';
const AMBER = '#ffd166';
const MINT = '#6bcf7f';
const ROSE = '#ff6b6b';
const ORANGE = '#ff9f6b';
const INK = '#e2e8f0';
const MUTED = '#8fb3d9';

// Hash table drawing: 7 buckets (0..6) stacked at x = 210, 22 px tall, starting at y = 37.
const slotY = (i) => 37 + i * 22;
const slotShapes = [0, 1, 2, 3, 4, 5, 6].flatMap((i) => [
  { tag: 'rect', x: 210, y: slotY(i), width: 30, height: 22, fill: PANEL, stroke: CYAN, strokeWidth: 1.5 },
  { tag: 'text', x: 225, y: slotY(i) + 15, text: String(i), fill: MUTED, fontSize: 10, textAnchor: 'middle' },
]);
const chainNode = (slot, x, key) => [
  { tag: 'rect', x, y: slotY(slot) + 2, width: 30, height: 18, rx: 3, fill: '#1d4a73', stroke: MINT, strokeWidth: 1.5 },
  { tag: 'text', x: x + 15, y: slotY(slot) + 15, text: key, fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
];
const chainLink = (slot, x1, x2) => ({ tag: 'line', x1, y1: slotY(slot) + 11, x2, y2: slotY(slot) + 11, stroke: MUTED, strokeWidth: 1.5 });

// Merge sort drawing: one array per box; rows at y = 36, 71, 106, 141, 176 (22 px tall).
const box = (cx, y, w, text, stroke) => [
  { tag: 'rect', x: cx - w / 2, y, width: w, height: 22, rx: 3, fill: PANEL, stroke, strokeWidth: 1.5 },
  { tag: 'text', x: cx, y: y + 15, text, fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
];
const link = (x1, y1, x2, y2, stroke) => ({ tag: 'line', x1, y1, x2, y2, stroke, strokeWidth: 1.5 });

export default Object.freeze([
  {
    courseId: 'cse-2',
    session: 1,
    title: 'Big-O: How Algorithms Scale',
    skill: 'Rank growth rates and match Big-O classes to their curves',
    brief: 'Big-O notation describes how an algorithm\'s running time grows with the input size n, ignoring constant factors. Beyond the O(1), O(log n) and O(n) classes, real programs often run in O(n log n), like good sorting algorithms, or O(n^2), like comparing every pair of items. This session ranks growth rates, sorts tasks by whether they scale, and matches curves on a growth chart.',
    source: 'Cormen, Leiserson, Rivest & Stein, Introduction to Algorithms (CLRS), 3rd ed., Ch. 3 "Growth of Functions".',
    steps: [
      {
        type: 'quiz',
        prompt: 'Which running time grows fastest as the input size n gets large?',
        choices: ['O(n^2)', 'O(n log n)', 'O(n)', 'O(log n)'],
        answer: 0,
        hint: 'Order from slowest to fastest growth: log n < n < n log n < n^2.',
        explanation: 'For large n, n^2 dominates: a million inputs means about 10^12 steps for O(n^2), about 2 x 10^7 for O(n log n), and about 10^6 for O(n).',
      },
      {
        type: 'sort',
        prompt: 'Sort each algorithm or task by whether it scales acceptably to very large inputs (millions of items).',
        buckets: [
          { id: 'ok', label: 'Scales acceptably' },
          { id: 'bad', label: 'Scales poorly' },
        ],
        items: [
          { id: 'i1', text: 'Binary search on a sorted list (O(log n))', bucket: 'ok' },
          { id: 'i2', text: 'Linear scan of a list (O(n))', bucket: 'ok' },
          { id: 'i3', text: 'Bubble sort (O(n^2))', bucket: 'bad' },
          { id: 'i4', text: 'Checking every pair of users (O(n^2))', bucket: 'bad' },
          { id: 'i5', text: 'Average hash table lookup (O(1))', bucket: 'ok' },
          { id: 'i6', text: 'Merge sort (O(n log n))', bucket: 'ok' },
        ],
        hint: 'O(1), O(log n), O(n) and O(n log n) handle large inputs fine; O(n^2) and worse blow up quickly.',
        explanation: 'Constant, logarithmic, linear and linearithmic running times scale acceptably; quadratic ones like bubble sort and all-pairs checks become impractical as n grows.',
      },
      {
        type: 'diagram',
        prompt: 'Three growth curves are plotted against n. Label the quadratic curve, the linear curve, and the logarithmic curve.',
        hint: 'The quadratic curve starts flat and then shoots up; the linear curve is a straight ramp; the logarithmic curve rises quickly at first and then flattens.',
        explanation: 'O(log n) flattens early, O(n) is a straight line, and O(n^2) bends upward ever more steeply. Constants can put a slow-growing curve above a fast one for small n, but the fastest-growing curve always wins eventually.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'line', x1: 50, y1: 190, x2: 310, y2: 190, stroke: '#3a5a80', strokeWidth: 2 },
            { tag: 'line', x1: 50, y1: 40, x2: 50, y2: 190, stroke: '#3a5a80', strokeWidth: 2 },
            { tag: 'polyline', points: '50,190 76,169.2 102,157.1 128,148.4 154,141.7 180,136.2 206,131.6 232,127.6 258,124 284,120.7 310,118.1', fill: 'none', stroke: CYAN, strokeWidth: 3 },
            { tag: 'polyline', points: '50,190 76,185 102,180 128,175 154,170 180,165 206,160 232,155 258,150 284,145 310,140', fill: 'none', stroke: AMBER, strokeWidth: 3 },
            { tag: 'polyline', points: '50,190 102,185.6 154,172.4 206,150.4 258,119.6 310,80', fill: 'none', stroke: ROSE, strokeWidth: 3 },
            { tag: 'circle', cx: 128, cy: 148, r: 4, fill: CYAN },
            { tag: 'circle', cx: 300, cy: 142, r: 4, fill: AMBER },
            { tag: 'circle', cx: 290, cy: 95, r: 4, fill: ROSE },
            { tag: 'text', x: 302, y: 205, fill: MUTED, fontSize: 12, textAnchor: 'end', text: 'n' },
            { tag: 'text', x: 58, y: 48, fill: MUTED, fontSize: 12, text: 'time' },
          ],
        },
        hotspots: [
          { id: 'h1', label: 'Quadratic O(n^2)', x: 290, y: 95 },
          { id: 'h2', label: 'Linear O(n)', x: 300, y: 142 },
          { id: 'h3', label: 'Logarithmic O(log n)', x: 128, y: 148 },
        ],
        distractors: ['Constant O(1)'],
      },
    ],
  },
  {
    courseId: 'cse-2',
    session: 2,
    title: 'Hash Tables, Collisions and Load Factor',
    skill: 'Place keys with a hash function, predict collisions, and keep a table\'s load factor under its resize threshold.',
    brief: 'A hash table stores each key in the bucket chosen by a hash function, such as h(k) = k mod m for m buckets, so a lookup jumps straight to one bucket instead of scanning a list. Two keys that land in the same bucket collide; chaining keeps a small linked list in each bucket. If the load factor (keys / buckets) stays bounded, chains stay short and the average lookup is O(1). Java\'s HashMap starts with 16 buckets and doubles once the load factor would pass 0.75.',
    source: 'CLRS, Introduction to Algorithms, 3rd ed., Ch. 11 "Hash Tables" (11.2 chaining, load factor); Oracle Java SE API docs, java.util.HashMap (capacity 16, load factor 0.75).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This table has 7 buckets, uses h(k) = k mod 7, and resolves collisions by chaining. Key 42 is about to be inserted. Label the incoming key, the hash function, an empty bucket, and a node sitting in a collision chain.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'circle', cx: 70, cy: 110, r: 22, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 70, y: 115, text: '42', fill: INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 92, y1: 110, x2: 114, y2: 110, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '114,105 122,110 114,115', fill: MUTED },
            { tag: 'rect', x: 122, y: 90, width: 58, height: 40, rx: 6, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 151, y: 114, text: 'k mod 7', fill: INK, fontSize: 11, textAnchor: 'middle' },
            { tag: 'line', x1: 180, y1: 104, x2: 204.4, y2: 55.2, stroke: MUTED, strokeWidth: 2 },
            { tag: 'polygon', points: '208,48 208,57 200.8,53.4', fill: MUTED },
            ...slotShapes,
            chainLink(1, 240, 262), ...chainNode(1, 262, '15'),
            chainLink(2, 240, 262), ...chainNode(2, 262, '23'),
            chainLink(2, 292, 300), ...chainNode(2, 300, '9'),
            chainLink(4, 240, 262), ...chainNode(4, 262, '18'),
            chainLink(6, 240, 262), ...chainNode(6, 262, '20'),
          ],
        },
        hotspots: [
          { id: 'key', label: 'Incoming key', x: 70, y: 158 },
          { id: 'hash', label: 'Hash function', x: 151, y: 66 },
          { id: 'empty', label: 'Empty bucket', x: 196, y: 114 },
          { id: 'chain', label: 'Node in a collision chain', x: 315, y: 130 },
        ],
        distractors: ['Pivot element'],
        hint: 'Data flows left to right: a key goes into the function, the function picks a bucket, and keys that share a bucket are linked one after another.',
        explanation: '42 mod 7 = 0, so key 42 goes to bucket 0. Keys 23 and 9 both give remainder 2, so they collided and 9 is chained after 23 in bucket 2. Buckets 0, 3 and 5 are still empty.',
      },
      {
        type: 'sort',
        prompt: 'A table with 8 buckets uses h(k) = k mod 8. Key 19 already sits in bucket 3. Sort each new key by whether it would collide with 19.',
        buckets: [
          { id: 'same', label: 'Collides (bucket 3)' },
          { id: 'other', label: 'Different bucket' },
        ],
        items: [
          { id: 'k27', text: '27', bucket: 'same' },
          { id: 'k35', text: '35', bucket: 'same' },
          { id: 'k11', text: '11', bucket: 'same' },
          { id: 'k20', text: '20', bucket: 'other' },
          { id: 'k24', text: '24', bucket: 'other' },
          { id: 'k30', text: '30', bucket: 'other' },
        ],
        hint: 'k mod 8 is the remainder after dividing by 8. 19 = 2 x 8 + 3, so look for keys that also leave remainder 3.',
        explanation: '27, 35 and 11 all leave remainder 3 (27 = 3 x 8 + 3), so they join 19\'s chain. 20 mod 8 = 4, 24 mod 8 = 0 and 30 mod 8 = 6 land elsewhere. Keys that differ by a multiple of m always collide under k mod m.',
      },
      {
        type: 'sim',
        prompt: 'A Java HashMap starts with 16 buckets and a load-factor threshold of 0.75. Insert keys until the table is filled exactly to that threshold, so the next insertion would trigger a resize.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'loadFactor', label: 'Load Factor (keys / 16 buckets)', bias: 0, weights: { keys: 0.0625 }, decimals: 2, gaugeMax: 1.5 },
          ],
        },
        goalText: 'Make the load factor of the 16-bucket table exactly 0.75, the default resize threshold.',
        controls: [
          { id: 'keys', label: 'Keys stored', min: 0, max: 24, step: 1, initial: 0 },
        ],
        check: { loadFactor: { min: 0.75, max: 0.75 } },
        solution: { keys: 12 },
        hint: 'Load factor = keys / buckets. Solve keys / 16 = 0.75.',
        explanation: '12 / 16 = 0.75. Adding a 13th key pushes the size past the threshold, so HashMap doubles to 32 buckets and rehashes every key. Keeping the load factor bounded keeps chains short and lookups O(1) on average.',
      },
    ],
  },
  {
    courseId: 'cse-2',
    session: 3,
    title: 'Sorting: Merge Sort, Quicksort and Stability',
    skill: 'Trace merge sort\'s divide-and-merge steps, explain quicksort\'s worst case, and identify stable sorting algorithms.',
    brief: 'Merge sort splits a list in half until each piece has one element, then merges sorted pieces back together, so it always runs in O(n log n). Quicksort partitions around a pivot and averages O(n log n), but a pivot that is always the smallest or largest value makes it O(n^2). A sort is stable if items with equal keys keep their original order, which matters when you sort by one field after another.',
    source: 'CLRS, Introduction to Algorithms, 3rd ed., 2.3 (merge sort), Ch. 7 (quicksort) and Ch. 8 (stability); Sedgewick & Wayne, Algorithms, 4th ed., Sec. 2.5.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This drawing traces merge sort on [38, 27, 43, 3]: blue lines split, green lines merge. Label the unsorted input, a divide step, a base case, a merge step, and the sorted output.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            ...box(180, 36, 104, '38  27  43  3', CYAN),
            link(160, 58, 96, 71, CYAN), link(200, 58, 264, 71, CYAN),
            ...box(96, 71, 56, '38  27', CYAN),
            ...box(264, 71, 56, '43  3', CYAN),
            link(96, 93, 60, 106, CYAN), link(96, 93, 132, 106, CYAN),
            link(264, 93, 228, 106, CYAN), link(264, 93, 300, 106, CYAN),
            ...box(60, 106, 28, '38', AMBER),
            ...box(132, 106, 28, '27', AMBER),
            ...box(228, 106, 28, '43', AMBER),
            ...box(300, 106, 28, '3', AMBER),
            link(60, 128, 96, 141, MINT), link(132, 128, 96, 141, MINT),
            link(228, 128, 264, 141, MINT), link(300, 128, 264, 141, MINT),
            ...box(96, 141, 56, '27  38', MINT),
            ...box(264, 141, 56, '3  43', MINT),
            link(96, 163, 160, 176, MINT), link(264, 163, 200, 176, MINT),
            ...box(180, 176, 104, '3  27  38  43', MINT),
          ],
        },
        hotspots: [
          { id: 'input', label: 'Unsorted input', x: 40, y: 47 },
          { id: 'divide', label: 'Divide: split in half', x: 44, y: 82 },
          { id: 'base', label: 'Base case: one element', x: 266, y: 117 },
          { id: 'merge', label: 'Merge two sorted halves', x: 40, y: 158 },
          { id: 'output', label: 'Sorted output', x: 254, y: 194 },
        ],
        distractors: ['Pivot partition'],
        hint: 'Read top to bottom: the list is split until pieces cannot be split further, and then neighbours are merged in order on the way back down.',
        explanation: 'Halving 4 items takes log2(4) = 2 levels of splits down to single elements, which are already sorted. Each merge walks two sorted lists and repeatedly takes the smaller front item: [27] and [38] become [27, 38]. Each level does O(n) work over O(log n) levels: O(n log n).',
      },
      {
        type: 'quiz',
        prompt: 'A simple quicksort always picks the first element as its pivot. On which input does it hit its O(n^2) worst case?',
        choices: [
          'An array that is already sorted',
          'An array of random distinct numbers',
          'An array whose length is a power of two',
          'An array small enough to fit in the CPU cache',
        ],
        answer: 0,
        hint: 'Quicksort is fast when the pivot splits the array into two similar halves. What does a first-element pivot split off when the data is already in order?',
        explanation: 'On sorted input the first element is the smallest, so every partition peels off just one item and leaves n - 1: n + (n - 1) + ... + 1 comparisons, which is O(n^2). Random or median-of-three pivots make this case very unlikely.',
      },
      {
        type: 'sort',
        prompt: 'Sort each algorithm, in its standard textbook array version, by whether it is stable (equal keys keep their original relative order).',
        buckets: [
          { id: 'stable', label: 'Stable' },
          { id: 'unstable', label: 'Not stable' },
        ],
        items: [
          { id: 'merge', text: 'Merge sort', bucket: 'stable' },
          { id: 'insertion', text: 'Insertion sort', bucket: 'stable' },
          { id: 'bubble', text: 'Bubble sort', bucket: 'stable' },
          { id: 'quick', text: 'In-place quicksort', bucket: 'unstable' },
          { id: 'heap', text: 'Heapsort', bucket: 'unstable' },
          { id: 'selection', text: 'Selection sort (swap version)', bucket: 'unstable' },
        ],
        hint: 'Algorithms that only move an item past strictly greater neighbours, or merge by taking from the left list on ties, are stable. Long-distance swaps can jump one equal key over another.',
        explanation: 'Merge, insertion and bubble sort never reorder equal keys. Quicksort\'s partition swaps, heapsort\'s heap moves and selection sort\'s long swaps can carry an item past an equal one, so they are not stable.',
      },
    ],
  },
  {
    courseId: 'cse-2',
    session: 4,
    title: 'Memory Layout: Stack, Heap and Array Addresses',
    skill: 'Distinguish code, static data, heap and stack regions and compute the address of an array element.',
    brief: 'A running program\'s address space is split into regions: machine code and global or static data at low addresses, the heap (memory from malloc or new) growing upward, and the stack, which holds each function call\'s local variables, growing downward from high addresses. An array is one contiguous block, so element i lives at base address + i x element size, which is why indexing is O(1).',
    source: 'Bryant & O\'Hallaron, CS:APP 3e, Sec. 3.7 (run-time stack), 3.8 (array access) and 9.9 (dynamic allocation); Arpaci-Dusseau, OSTEP, Ch. 13 "Address Spaces".',
    steps: [
      {
        type: 'quiz',
        prompt: 'In a running C program, where are the local variables of a function typically stored?',
        choices: ['The stack', 'The heap', 'The disk', 'The code segment'],
        answer: 0,
        hint: 'Each function call gets its own frame, which is pushed when the function starts and popped when it returns.',
        explanation: 'Locals live in the function\'s stack frame, created on call and discarded on return (compilers also keep some in registers). The heap holds memory you request explicitly, such as with malloc, until you free it.',
      },
      {
        type: 'diagram',
        prompt: 'The diagram shows the regions of a process\'s address space, from address 0x0000 on the left to the highest address on the right. Label the code, the global and static data, the heap, and the stack.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'rect', x: 43, y: 82, width: 44, height: 56, rx: 6, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 103, y: 82, width: 44, height: 56, rx: 6, fill: PANEL, stroke: MUTED, strokeWidth: 2 },
            { tag: 'rect', x: 163, y: 82, width: 44, height: 56, rx: 6, fill: '#1d4a73', stroke: AMBER, strokeWidth: 2 },
            { tag: 'rect', x: 211, y: 82, width: 48, height: 56, fill: 'none', stroke: '#3a5a80', strokeWidth: 1, strokeDasharray: '4 3' },
            { tag: 'rect', x: 263, y: 82, width: 44, height: 56, rx: 6, fill: PANEL, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 209, y1: 100, x2: 224, y2: 100, stroke: AMBER, strokeWidth: 2 },
            { tag: 'polygon', points: '224,95 232,100 224,105', fill: AMBER },
            { tag: 'line', x1: 261, y1: 120, x2: 246, y2: 120, stroke: ROSE, strokeWidth: 2 },
            { tag: 'polygon', points: '246,115 238,120 246,125', fill: ROSE },
            { tag: 'line', x1: 43, y1: 165, x2: 312, y2: 165, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'polygon', points: '312,160 320,165 312,170', fill: MUTED },
            { tag: 'text', x: 43, y: 185, text: '0x0000', fill: MUTED, fontSize: 10 },
            { tag: 'text', x: 320, y: 185, text: '0xFFFF...', fill: MUTED, fontSize: 10, textAnchor: 'end' },
          ],
        },
        hotspots: [
          { id: 'code', label: 'Code (text segment)', x: 65, y: 110 },
          { id: 'data', label: 'Global and static data', x: 125, y: 110 },
          { id: 'heap', label: 'Heap (grows upward)', x: 185, y: 110 },
          { id: 'stack', label: 'Stack (grows downward)', x: 285, y: 110 },
        ],
        distractors: ['CPU register file'],
        hint: 'Code and globals have fixed sizes and sit lowest. The two regions that change size face each other across the free space, each arrow showing which way it grows.',
        explanation: 'Code sits lowest, then globals and statics. The heap grows toward higher addresses as malloc hands out memory, while the stack grows toward lower addresses as calls push frames; the dashed gap between them is unused address space.',
      },
      {
        type: 'sim',
        prompt: 'The C array int a[64] begins at byte address 2048, and each int takes 4 bytes. Set the index i so that element a[i] starts at byte address 2100.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'address', label: 'Address of a[i]', bias: 2048, weights: { index: 4 }, decimals: 0, gaugeMax: 2304 },
          ],
        },
        goalText: 'Make the address of a[i], computed as 2048 + 4 x i, exactly 2100.',
        controls: [
          { id: 'index', label: 'Index i', min: 0, max: 63, step: 1, initial: 0 },
        ],
        check: { address: { min: 2100, max: 2100 } },
        solution: { index: 13 },
        hint: 'C arrays start at index 0, so a[0] is at 2048. How many 4-byte steps does it take to cover the remaining 2100 - 2048 bytes?',
        explanation: '(2100 - 2048) / 4 = 13, so a[13] starts at 2048 + 4 x 13 = 2100. The hardware needs only one multiply and one add for any i, which is why array indexing is O(1).',
      },
    ],
  },
]);
