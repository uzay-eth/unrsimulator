// Course cse-1 "Computing Foundations" (Computer Science & Engineering, College of Engineering).
// Four interactive intro-college lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#16324f';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

const bitControls = () => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => ({
  id: `b${i}`,
  label: `Bit ${i} (${2 ** i})`,
  min: 0,
  max: 1,
  step: 1,
  initial: 0,
}));

// Binary-search array drawing: 7 cells, 40 px wide, starting at x = 40.
const ARRAY_VALUES = [3, 8, 15, 21, 34, 42, 57];
const arrayShapes = ARRAY_VALUES.flatMap((v, i) => [
  { tag: 'rect', x: 40 + i * 40, y: 92, width: 40, height: 36, fill: i <= 3 ? '#1e293b' : PANEL, stroke: CYAN, strokeWidth: 1.5 },
  { tag: 'text', x: 60 + i * 40, y: 115, text: String(v), fill: i <= 3 ? MUTED : INK, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
  { tag: 'text', x: 60 + i * 40, y: 143, text: String(i), fill: MUTED, fontSize: 10, textAnchor: 'middle' },
]);

export default Object.freeze([
  {
    courseId: 'cse-1',
    session: 1,
    title: 'Counting in Binary: Bits, Bytes and ASCII',
    skill: 'Convert between binary and decimal using place values, and encode a text character as one 8-bit byte.',
    brief: 'Computers store everything as bits: switches that are either 0 or 1. In binary each place is worth twice the place to its right (1, 2, 4, 8, 16, 32, 64, 128), so you find a number\'s value by adding the places that hold a 1. Eight bits make a byte, which can hold 256 different patterns (0 to 255). Text works the same way: the ASCII standard gives every English letter, digit and punctuation mark a number, and that number is stored as a byte.',
    source: 'Harvard CS50x, Week 0 (binary and ASCII); RFC 20, "ASCII format for Network Interchange" (IETF, 1969).',
    steps: [
      {
        type: 'quiz',
        prompt: 'What is the decimal value of the binary number 1011?',
        choices: ['3', '11', '13', '1,011'],
        answer: 1,
        hint: 'Write the place values under the digits from right to left: 1, 2, 4, 8. Add only the places that hold a 1.',
        explanation: '1011 has 1s in the 8, 2 and 1 places: 8 + 0 + 2 + 1 = 11. Binary digits are not read like decimal digits; each place is a power of two.',
      },
      {
        type: 'sort',
        prompt: 'An unsigned 8-bit byte stores whole numbers from 0 up to a maximum. Sort each value by whether it fits in one byte.',
        buckets: [
          { id: 'fits', label: 'Fits in one byte' },
          { id: 'more', label: 'Needs more than 8 bits' },
        ],
        items: [
          { id: 'v200', text: '200', bucket: 'fits' },
          { id: 'v255', text: '255', bucket: 'fits' },
          { id: 'vA', text: 'The ASCII code for "A" (65)', bucket: 'fits' },
          { id: 'v256', text: '256', bucket: 'more' },
          { id: 'v300', text: '300', bucket: 'more' },
          { id: 'v1000', text: '1,000', bucket: 'more' },
        ],
        hint: 'Turn on all eight bits and add their place values (128 + 64 + ... + 1). Anything above that total cannot fit.',
        explanation: 'Eight bits give 2^8 = 256 patterns, so an unsigned byte holds 0 to 255. 256 needs a ninth bit (the 256 place), and 300 and 1,000 need even more. Every ASCII code (0 to 127) fits.',
      },
      {
        type: 'sim',
        prompt: 'In ASCII, the capital letter "A" is code 65. Flip the eight bit switches so the byte stores the letter A.',
        formula: 'binary',
        params: { bits: 8 },
        goalText: 'Make the byte\'s decimal value exactly 65, the ASCII code for "A".',
        controls: bitControls(),
        check: { decimal: { min: 65, max: 65 } },
        solution: { b7: 0, b6: 1, b5: 0, b4: 0, b3: 0, b2: 0, b1: 0, b0: 1 },
        hint: 'Start with the largest place value that is not bigger than 65, then cover what is left with smaller places.',
        explanation: '65 = 64 + 1, so only bit 6 and bit 0 are on: 01000001 (hex 0x41). Every "A" you type is stored as exactly this byte, and "B" is the next code, 66.',
      },
    ],
  },
  {
    courseId: 'cse-1',
    session: 2,
    title: 'Inside the Machine: CPU, Memory and Storage',
    skill: 'Identify the main parts of a stored-program computer and explain why main memory is volatile while storage is not.',
    brief: 'Nearly every computer, from a laptop to a phone, follows the stored-program (von Neumann) design. A processor (CPU) works through instructions; main memory (RAM) holds the running program and its data; storage such as an SSD keeps files when the power is off; input/output devices connect the machine to people and networks; and a bus carries data between them. The CPU repeats one cycle billions of times a second: fetch an instruction from memory, decode it, execute it.',
    source: 'Patterson & Hennessy, Computer Organization and Design (RISC-V Edition), Ch. 1 "Computer Abstractions and Technology" and Ch. 5 on the memory hierarchy.',
    steps: [
      {
        type: 'diagram',
        prompt: 'Label the numbered parts of this simple computer. Use the clues in the drawing: the arithmetic and control units, the grid of memory cells, the disk-shaped drum and the screen.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // System bus
            { tag: 'line', x1: 30, y1: 118, x2: 330, y2: 118, stroke: AMBER, strokeWidth: 6 },
            // I/O device (monitor) top-left
            { tag: 'rect', x: 28, y: 28, width: 74, height: 48, rx: 4, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'rect', x: 36, y: 35, width: 58, height: 34, fill: '#0f2236', stroke: MINT, strokeWidth: 1 },
            { tag: 'line', x1: 65, y1: 76, x2: 65, y2: 118, stroke: AMBER, strokeWidth: 3 },
            // CPU top-centre
            { tag: 'rect', x: 130, y: 26, width: 100, height: 64, rx: 6, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 140, y: 54, width: 36, height: 26, fill: '#0f2236', stroke: CYAN, strokeWidth: 1 },
            { tag: 'rect', x: 184, y: 54, width: 36, height: 26, fill: '#0f2236', stroke: CYAN, strokeWidth: 1 },
            { tag: 'text', x: 158, y: 72, text: 'ALU', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 202, y: 72, text: 'CU', fill: INK, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 180, y1: 90, x2: 180, y2: 118, stroke: AMBER, strokeWidth: 3 },
            // Storage cylinder bottom-left
            { tag: 'line', x1: 85, y1: 118, x2: 85, y2: 140, stroke: AMBER, strokeWidth: 3 },
            { tag: 'rect', x: 45, y: 148, width: 80, height: 34, fill: PANEL, stroke: 'none' },
            { tag: 'ellipse', cx: 85, cy: 182, rx: 40, ry: 9, fill: PANEL, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 45, y1: 148, x2: 45, y2: 182, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 125, y1: 148, x2: 125, y2: 182, stroke: ROSE, strokeWidth: 2 },
            { tag: 'ellipse', cx: 85, cy: 148, rx: 40, ry: 9, fill: '#1f4468', stroke: ROSE, strokeWidth: 2 },
            // RAM bottom-right: grid of cells
            { tag: 'line', x1: 265, y1: 118, x2: 265, y2: 140, stroke: AMBER, strokeWidth: 3 },
            { tag: 'rect', x: 210, y: 140, width: 110, height: 50, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'line', x1: 237.5, y1: 140, x2: 237.5, y2: 190, stroke: CYAN, strokeWidth: 1 },
            { tag: 'line', x1: 292.5, y1: 140, x2: 292.5, y2: 190, stroke: CYAN, strokeWidth: 1 },
            { tag: 'line', x1: 210, y1: 165, x2: 320, y2: 165, stroke: CYAN, strokeWidth: 1 },
          ],
        },
        hotspots: [
          { id: 'io', x: 65, y: 52, label: 'Input/output device' },
          { id: 'cpu', x: 180, y: 40, label: 'CPU (processor)' },
          { id: 'bus', x: 140, y: 118, label: 'System bus' },
          { id: 'storage', x: 85, y: 168, label: 'Storage (SSD or disk)' },
          { id: 'ram', x: 265, y: 165, label: 'Main memory (RAM)' },
        ],
        distractors: ['Power supply', 'Network router'],
        hint: 'ALU means arithmetic logic unit and CU means control unit; both live inside the processor. The thick shared line touches every part.',
        explanation: 'The CPU (with its ALU and control unit) executes instructions; RAM is a grid of addressable cells holding the running program; the SSD or disk keeps files long term; the monitor is an I/O device; and the system bus carries data, addresses and control signals between them all.',
      },
      {
        type: 'sort',
        prompt: 'Sort each kind of memory by what happens to its contents when the power is switched off.',
        buckets: [
          { id: 'volatile', label: 'Volatile (contents lost)' },
          { id: 'nonvolatile', label: 'Non-volatile (contents kept)' },
        ],
        items: [
          { id: 'reg', text: 'CPU registers', bucket: 'volatile' },
          { id: 'cache', text: 'L1/L2 cache', bucket: 'volatile' },
          { id: 'dram', text: 'Main memory (DRAM)', bucket: 'volatile' },
          { id: 'ssd', text: 'Solid-state drive (SSD)', bucket: 'nonvolatile' },
          { id: 'hdd', text: 'Hard disk drive', bucket: 'nonvolatile' },
          { id: 'usb', text: 'USB flash drive', bucket: 'nonvolatile' },
        ],
        hint: 'Think about why unsaved work disappears when a laptop battery dies, but the saved file is still there after a restart.',
        explanation: 'Registers, cache and DRAM keep data only while powered; they are fast and sit close to the CPU. SSDs, flash drives and hard disks are slower but non-volatile, which is why you must save your work from RAM to storage.',
      },
      {
        type: 'quiz',
        prompt: 'In the stored-program design, where are a running program\'s instructions kept, and what does the CPU do with them?',
        choices: [
          'They are hard-wired into the CPU and can never change.',
          'They wait in the keyboard buffer until the user types them.',
          'They sit in main memory, and the CPU repeatedly fetches, decodes and executes them.',
          'They stay on the SSD, and the CPU runs each one from the drive without loading it.',
        ],
        answer: 2,
        hint: 'The key idea of the stored-program computer is that instructions are treated just like data.',
        explanation: 'Programs are loaded from storage into main memory, where instructions and data share the same memory. The CPU fetches the next instruction, decodes what it means, executes it, and repeats. Changing the program only means changing memory, not rewiring the machine.',
      },
    ],
  },
  {
    courseId: 'cse-1',
    session: 3,
    title: 'Algorithm Speed: Linear vs. Binary Search',
    skill: 'Compare how running time grows with input size using Big-O notation, and trace one step of binary search on a sorted array.',
    brief: 'An algorithm\'s speed is described by how its work grows as the input size n grows, written in Big-O notation. Linear search checks items one by one, so it may need n comparisons: O(n). Binary search only works on sorted data, but each comparison with the middle item throws away half of what is left, so it needs about log2(n) comparisons: O(log n). For large n that difference is enormous.',
    source: 'Cormen, Leiserson, Rivest & Stein, Introduction to Algorithms (CLRS), Ch. 2-3; OpenDSA Data Structures and Algorithms, Searching and Algorithm Analysis modules.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A sorted list holds 1,000,000 student ID numbers. In the worst case, about how many comparisons does binary search need to find one ID (or learn that it is missing)?',
        choices: ['About 20', 'About 1,000', 'About 500,000', 'Exactly 1,000,000'],
        answer: 0,
        hint: 'Each comparison halves the remaining range. How many times can you halve one million before only one item is left? Recall that 2^10 is about 1,000.',
        explanation: 'Binary search needs about log2(n) comparisons. 2^20 = 1,048,576, which is just over one million, so 20 comparisons always suffice. Linear search could need all 1,000,000.',
      },
      {
        type: 'sort',
        prompt: 'Sort each task by how its worst-case running time grows as the number of items n grows.',
        buckets: [
          { id: 'const', label: 'Constant: O(1)' },
          { id: 'log', label: 'Logarithmic: O(log n)' },
          { id: 'lin', label: 'Linear: O(n)' },
        ],
        items: [
          { id: 'index', text: 'Read the element at index 500 of an array', bucket: 'const' },
          { id: 'push', text: 'Push an item onto the top of a stack', bucket: 'const' },
          { id: 'bsearch', text: 'Binary search for a name in a sorted list', bucket: 'log' },
          { id: 'bst', text: 'Look up a key in a balanced binary search tree', bucket: 'log' },
          { id: 'max', text: 'Find the largest number in an unsorted list', bucket: 'lin' },
          { id: 'lsearch', text: 'Linear search for a value in an unsorted list', bucket: 'lin' },
        ],
        hint: 'Ask: does the work stay the same no matter how big n is, does it shrink the problem by half each step, or must it look at every item?',
        explanation: 'Array indexing and a stack push take the same time for any n: O(1). Binary search and balanced-tree lookups halve the search space each step: O(log n). Finding a maximum or searching unsorted data must examine every item: O(n).',
      },
      {
        type: 'diagram',
        prompt: 'Binary search for the target 34 in this sorted array. The first comparison has just been made. Label the numbered pins.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 24, text: 'Target: 34', fill: AMBER, fontSize: 14, fontWeight: 'bold', textAnchor: 'middle' },
            ...arrayShapes,
            // Pointer arrows above cells 0, 3 and 6
            { tag: 'polygon', points: '54,80 66,80 60,89', fill: MINT },
            { tag: 'polygon', points: '174,80 186,80 180,89', fill: AMBER },
            { tag: 'polygon', points: '294,80 306,80 300,89', fill: MINT },
            // Eliminated half bracket under cells 0..3
            { tag: 'rect', x: 40, y: 152, width: 160, height: 14, rx: 3, fill: 'none', stroke: ROSE, strokeWidth: 1.5, strokeDasharray: '5,4' },
            { tag: 'text', x: 120, y: 206, text: '21 < 34', fill: ROSE, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'low', x: 60, y: 66, label: 'low (first index)' },
          { id: 'mid', x: 180, y: 66, label: 'mid = (low + high) / 2' },
          { id: 'high', x: 300, y: 66, label: 'high (last index)' },
          { id: 'gone', x: 120, y: 180, label: 'Half eliminated after one comparison' },
        ],
        distractors: ['Hash table bucket', 'Top of the stack'],
        hint: 'The search starts with pointers at both ends of the array and checks the middle. Compare 21 with the target to decide which side cannot contain 34.',
        explanation: 'With low = 0 and high = 6, mid = (0 + 6) / 2 = 3, which holds 21. Because 21 < 34 and the array is sorted, indices 0 to 3 cannot hold 34, so that half is thrown away and the next step searches indices 4 to 6, finding 34 at index 4.',
      },
    ],
  },
  {
    courseId: 'cse-1',
    session: 4,
    title: 'IPv4 Addresses and Subnet Masks',
    skill: 'Read a CIDR prefix such as /27, build its subnet mask in binary, and count the usable host addresses in that subnet.',
    brief: 'Every device on an IPv4 network has a 32-bit address, written as four 8-bit numbers (octets) like 192.168.1.25. A subnet mask, or CIDR prefix such as /27, says how many leading bits name the network; the remaining bits number the hosts inside it. Some address ranges are reserved for private networks, like a campus Wi-Fi or a home router, and are not routed on the public Internet.',
    source: 'IETF RFC 791 (Internet Protocol), RFC 4632 (Classless Inter-Domain Routing) and RFC 1918 (Address Allocation for Private Internets).',
    steps: [
      {
        type: 'sim',
        prompt: 'A /27 prefix means the mask starts with 27 one-bits. The first three octets are 255.255.255 (24 bits). Set the bits of the fourth octet to finish the mask.',
        formula: 'binary',
        params: { bits: 8 },
        goalText: 'Build the fourth octet of a /27 subnet mask (the 3 remaining network bits, from the left).',
        controls: bitControls(),
        check: { decimal: { min: 224, max: 224 }, ones: { min: 3, max: 3 } },
        solution: { b7: 1, b6: 1, b5: 1, b4: 0, b3: 0, b2: 0, b1: 0, b0: 0 },
        hint: '27 - 24 = 3 more network bits are needed. Mask bits are always filled from the left, starting with the highest place value.',
        explanation: 'The fourth octet is 11100000 = 128 + 64 + 32 = 224, so a /27 mask is 255.255.255.224. The five 0-bits that remain are the host part of the address.',
      },
      {
        type: 'quiz',
        prompt: 'How many usable host addresses does a single /27 IPv4 subnet provide?',
        choices: ['27', '32', '30', '224'],
        answer: 2,
        hint: 'Count the host bits (32 minus the prefix length), work out how many addresses they make, then remember that two addresses in every subnet are reserved.',
        explanation: '32 - 27 = 5 host bits, giving 2^5 = 32 addresses. The all-zeros address names the network and the all-ones address is the broadcast address, leaving 30 usable host addresses.',
      },
      {
        type: 'sort',
        prompt: 'RFC 1918 reserves three IPv4 blocks for private networks: 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16. Sort each address.',
        buckets: [
          { id: 'private', label: 'Private (RFC 1918)' },
          { id: 'public', label: 'Public (Internet-routable)' },
        ],
        items: [
          { id: 'a10', text: '10.20.30.40', bucket: 'private' },
          { id: 'a192', text: '192.168.1.25', bucket: 'private' },
          { id: 'a172in', text: '172.20.8.1', bucket: 'private' },
          { id: 'a172out', text: '172.40.1.1', bucket: 'public' },
          { id: 'a8', text: '8.8.8.8', bucket: 'public' },
          { id: 'a1', text: '1.1.1.1', bucket: 'public' },
        ],
        hint: 'A /12 block fixes the first 12 bits, which covers several second-octet values. Work out which second octets 172.16.0.0/12 includes.',
        explanation: '172.16.0.0/12 spans 172.16.0.0 to 172.31.255.255, so 172.20.8.1 is private but 172.40.1.1 is public. Every 10.x.x.x and 192.168.x.x address is private, while 8.8.8.8 and 1.1.1.1 are well-known public DNS servers.',
      },
    ],
  },
]);
