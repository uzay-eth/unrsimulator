// Course cse-5 "CS 202 · Object-Oriented Design & Data Structures" (Computer Science & Engineering).
// Four interactive lessons. Schema and safety rules: server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#16324f';
const DARK = '#0f2236';
const CYAN = '#4fc3f7';
const AMBER = '#f5b942';
const MINT = '#6ee7b7';
const ROSE = '#fb7185';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

const pin = (x, y) => ({ tag: 'circle', cx: x, cy: y, r: 9, fill: PANEL, stroke: AMBER, strokeWidth: 2 });

export default Object.freeze([
  {
    courseId: 'cse-5',
    session: 1,
    title: 'Encapsulation, Inheritance & Polymorphism',
    skill: 'Protect class invariants with encapsulation, choose composition over inheritance when appropriate, and trace dynamic dispatch.',
    brief: 'Object-oriented design organizes code around types that protect their own state. Encapsulation hides internal fields behind public methods so callers cannot violate a class invariant, such as a non-negative balance or a valid size count. Composition builds complex objects out of smaller helper objects ("has-a"), while inheritance shares an interface across subtypes ("is-a"). Polymorphism lets caller code invoke a shared interface method while the runtime selects the concrete subtype implementation via dynamic dispatch.',
    source: 'OpenDSA Data Structures & Algorithms, Object-Oriented Design modules; Eck, Introduction to Programming Using Java (open text), Ch. 5.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A BoundedStack class enforces the invariant 0 <= count <= capacity. Why should count and the backing array be private instead of public?',
        choices: [
          'Private fields always execute faster than public fields on modern CPUs',
          'External callers could mutate count directly without pushing or popping, breaking the invariant',
          'Public fields cannot store integer values or array references',
          'Private fields automatically make every method thread-safe without locks',
        ],
        answer: 1,
        hint: 'Think about what happens if outside code sets count = -5 or count = capacity + 10 directly.',
        explanation: 'Encapsulation funnels all state updates through checked methods like push() and pop(). Making internal fields private prevents outside code from putting the object into an inconsistent state that breaks the class invariant.',
      },
      {
        type: 'sort',
        prompt: 'Classify each design relationship by whether composition ("has-a") or subtype inheritance / interface implementation ("is-a") fits best.',
        buckets: [
          { id: 'comp', label: 'Favor composition (has-a)' },
          { id: 'inh', label: 'Use inheritance / interface (is-a)' },
        ],
        items: [
          { id: 'car_eng', text: 'A Car delegates propulsion to an Engine object', bucket: 'comp' },
          { id: 'stk_arr', text: 'A Stack internally holds a DynamicArray to store elements', bucket: 'comp' },
          { id: 'srv_log', text: 'A WebServer keeps a Logger field that can be swapped at runtime', bucket: 'comp' },
          { id: 'cir_shp', text: 'Circle implements the Drawable interface with its own draw() method', bucket: 'inh' },
          { id: 'sav_acc', text: 'SavingsAccount extends Account and obeys every Account contract', bucket: 'inh' },
          { id: 'cmp_int', text: 'StudentRecord implements Comparable so generic sorters can order it', bucket: 'inh' },
        ],
        hint: 'Ask if the subclass can safely replace the parent everywhere (Liskov substitution). If you only want to reuse storage or helper logic, hold it as a private field.',
        explanation: 'Composition avoids leaking unwanted parent methods (a Stack should not expose arbitrary array indexing) and lets helpers be swapped flexibly. Inheritance and interfaces shine when subtypes truly satisfy the parent contract so polymorphic callers can treat them uniformly.',
      },
      {
        type: 'diagram',
        prompt: 'This class hierarchy shows polymorphic dispatch through a shared interface. Match each numbered pin to its object-oriented role.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Caller box top-left
            { tag: 'rect', x: 16, y: 18, width: 88, height: 48, rx: 6, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 60, y: 38, text: 'Caller', fill: AMBER, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 60, y: 54, text: 's.area()', fill: INK, fontSize: 10, textAnchor: 'middle' },
            // Dashed dispatch arrow from caller to interface
            { tag: 'line', x1: 104, y1: 42, x2: 140, y2: 42, stroke: AMBER, strokeWidth: 2, strokeDasharray: '4,3' },
            { tag: 'polygon', points: '140,37 148,42 140,47', fill: AMBER },
            // Interface box top-center-right
            { tag: 'rect', x: 148, y: 18, width: 152, height: 48, rx: 6, fill: DARK, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 224, y: 38, text: '<<interface>> Shape', fill: CYAN, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 224, y: 54, text: '+ area(): double', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'line', x1: 300, y1: 42, x2: 319, y2: 42, stroke: CYAN, strokeWidth: 1.5, strokeDasharray: '3,2' },
            // Inheritance arrows up to Shape
            { tag: 'line', x1: 112, y1: 132, x2: 196, y2: 72, stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '197,66 190,74 199,78', fill: MINT },
            { tag: 'line', x1: 248, y1: 132, x2: 236, y2: 72, stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '235,66 231,76 241,74', fill: MINT },
            // Concrete class Circle bottom-left
            { tag: 'rect', x: 54, y: 132, width: 120, height: 74, rx: 6, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 114, y: 150, text: 'Circle', fill: MINT, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 54, y1: 158, x2: 174, y2: 158, stroke: MINT, strokeWidth: 1 },
            { tag: 'text', x: 114, y: 174, text: '- radius', fill: ROSE, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 114, y: 194, text: '+ area() { pi*r^2 }', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'line', x1: 41, y1: 174, x2: 54, y2: 174, stroke: ROSE, strokeWidth: 1.5, strokeDasharray: '3,2' },
            // Concrete class Rect bottom-right
            { tag: 'rect', x: 186, y: 132, width: 120, height: 74, rx: 6, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 246, y: 150, text: 'Rectangle', fill: MINT, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 186, y1: 158, x2: 306, y2: 158, stroke: MINT, strokeWidth: 1 },
            { tag: 'text', x: 246, y: 174, text: '- width, height', fill: ROSE, fontSize: 10, textAnchor: 'middle' },
            { tag: 'text', x: 246, y: 194, text: '+ area() { w*h }', fill: INK, fontSize: 10, textAnchor: 'middle' },
            { tag: 'line', x1: 306, y1: 190, x2: 319, y2: 190, stroke: MINT, strokeWidth: 1.5, strokeDasharray: '3,2' },
            pin(328, 42),
            pin(132, 92),
            pin(32, 174),
            pin(328, 190),
          ],
        },
        hotspots: [
          { id: 'iface', x: 328, y: 42, label: 'Shared interface contract' },
          { id: 'disp', x: 132, y: 92, label: 'Dynamic dispatch link to subtype' },
          { id: 'encap', x: 32, y: 174, label: 'Encapsulated private field' },
          { id: 'impl', x: 328, y: 190, label: 'Concrete overridden method' },
        ],
        distractors: ['Global mutable variable', 'Static compile-time macro'],
        hint: 'Look at the top-right contract box, the line linking subtypes to it, the minus-sign private field in Circle, and the plus-sign method body in Rectangle.',
        explanation: 'Shape defines the shared contract; Circle and Rectangle hide their state in private fields (encapsulation) and provide concrete area() overrides. When Caller runs s.area(), dynamic dispatch routes the call to whichever concrete subtype s points to at runtime.',
      },
    ],
  },
  {
    courseId: 'cse-5',
    session: 2,
    title: 'Linked Lists, Stacks & Queues',
    skill: 'Trace pointer updates in a linked list, distinguish LIFO stacks from FIFO queues, and compare O(1) head updates against O(n) traversal.',
    brief: 'A singly linked list stores items in nodes scattered across memory; each node holds a value and a next pointer to the following node, ending in null. Inserting or removing at the head rewires one pointer in O(1) time, whereas reaching index k requires walking k links in O(n) time. Stacks restrict updates to one end for Last-In, First-Out (LIFO) order, while queues enqueue at the tail and dequeue from the head for First-In, First-Out (FIFO) order.',
    source: 'OpenDSA Data Structures & Algorithms, Lists, Stacks & Queues chapters; Morin, Open Data Structures (Ch. 3, Linked Lists).',
    steps: [
      {
        type: 'diagram',
        prompt: 'Inspect this singly linked list of three nodes. Label the numbered pins showing its pointer structure.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 24, text: 'Singly Linked List (3 Nodes)', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Head pointer box
            { tag: 'rect', x: 16, y: 84, width: 42, height: 28, rx: 4, fill: DARK, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 37, y: 102, text: 'head', fill: AMBER, fontSize: 10, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 58, y1: 98, x2: 78, y2: 98, stroke: AMBER, strokeWidth: 2 },
            { tag: 'polygon', points: '78,93 86,98 78,103', fill: AMBER },
            // Node 1: 12 | next
            { tag: 'rect', x: 86, y: 78, width: 44, height: 40, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 130, y: 78, width: 22, height: 40, fill: DARK, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 108, y: 103, text: '12', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 141, y1: 98, x2: 170, y2: 98, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '170,93 178,98 170,103', fill: CYAN },
            // Node 2: 27 | next
            { tag: 'rect', x: 178, y: 78, width: 44, height: 40, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 222, y: 78, width: 22, height: 40, fill: DARK, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 200, y: 103, text: '27', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 233, y1: 98, x2: 262, y2: 98, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '262,93 270,98 262,103', fill: CYAN },
            // Node 3: 41 | null
            { tag: 'rect', x: 270, y: 78, width: 44, height: 40, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'rect', x: 314, y: 78, width: 24, height: 40, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 292, y: 103, text: '41', fill: INK, fontSize: 13, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'line', x1: 316, y1: 80, x2: 336, y2: 116, stroke: ROSE, strokeWidth: 2 },
            // O(1) prepend arrow
            { tag: 'path', d: 'M 40 166 Q 64 146 96 126', fill: 'none', stroke: MINT, strokeWidth: 2, strokeDasharray: '4,3' },
            { tag: 'polygon', points: '92,123 101,122 98,131', fill: MINT },
            pin(37, 56),
            pin(160, 74),
            pin(326, 146),
            pin(60, 174),
          ],
        },
        hotspots: [
          { id: 'head', x: 37, y: 56, label: 'Head reference to first node' },
          { id: 'link', x: 160, y: 74, label: 'Next pointer linking consecutive nodes' },
          { id: 'nullp', x: 326, y: 146, label: 'Null terminator marking end of list' },
          { id: 'prepend', x: 60, y: 174, label: 'O(1) head insertion site' },
        ],
        distractors: ['Contiguous index offset', 'Hash bucket overflow chain'],
        hint: 'Follow the list from left to right: entry reference, connecting pointer arrow, slashed terminator cell at the tail, and the dashed shortcut at the front.',
        explanation: 'A singly linked list is anchored by head; each node stores data plus a next pointer to its successor, and the tail stores null. Prepending a new node only updates two pointers at head, taking O(1) time regardless of list length.',
      },
      {
        type: 'sort',
        prompt: 'Sort each software feature or algorithm by whether it naturally uses a LIFO Stack or a FIFO Queue.',
        buckets: [
          { id: 'stack', label: 'Stack (LIFO)' },
          { id: 'queue', label: 'Queue (FIFO)' },
        ],
        items: [
          { id: 'undo', text: 'Text editor Undo history reversing the latest edit first', bucket: 'stack' },
          { id: 'calls', text: 'Function call frames returning to the most recent caller', bucket: 'stack' },
          { id: 'parens', text: 'Matching nested parentheses and brackets in a parser', bucket: 'stack' },
          { id: 'print', text: 'Shared lab printer serving jobs in arrival order', bucket: 'queue' },
          { id: 'pkt', text: 'Network router packet buffer awaiting transmission', bucket: 'queue' },
          { id: 'bfs_q', text: 'Breadth-first search frontier exploring nodes level by level', bucket: 'queue' },
        ],
        hint: 'Ask which item must come out next: the most recently added item (LIFO stack) or the item waiting longest (FIFO queue)?',
        explanation: 'Undo stacks, call stacks, and nested-bracket matchers always resolve the newest open item first (LIFO). Print spoolers, packet buffers, and BFS frontiers process work in fair arrival order (FIFO).',
      },
      {
        type: 'quiz',
        prompt: 'Why does reading element k of an array take O(1) time while reading the k-th node of a singly linked list takes O(k) (worst-case O(n)) time?',
        choices: [
          'Linked lists cannot store numeric keys',
          'Array elements sit contiguously so base + k * size jumps directly, while linked nodes require following k next pointers',
          'Arrays automatically keep elements sorted at all times',
          'Linked lists reallocate the entire list on every read',
        ],
        answer: 1,
        hint: 'Compare how memory addresses are calculated in a contiguous block versus pointer-chasing from head.',
        explanation: 'An array lays out elements back-to-back in memory, so any index address is computed in one arithmetic step: O(1). A linked list scatters nodes across the heap, forcing traversal from head through k sequential pointer hops.',
      },
    ],
  },
  {
    courseId: 'cse-5',
    session: 3,
    title: 'Binary Search Trees & Tree Traversals',
    skill: 'Verify the BST ordering invariant, select the right tree traversal order, and apply structural binary tree node-count theorems.',
    brief: 'A Binary Search Tree (BST) enforces an ordering invariant at every node: every key in its left subtree is strictly smaller than the node key, and every key in its right subtree is strictly larger. An inorder traversal (Left, Node, Right) visits BST keys in sorted order, while preorder and postorder suit copying and bottom-up cleanup. When balanced, BST height stays O(log n); inserting already-sorted keys into an unbalanced BST creates a degenerate chain of height O(n).',
    source: 'OpenDSA Data Structures & Algorithms, Binary Trees & Binary Search Trees; Morin, Open Data Structures (Ch. 6).',
    steps: [
      {
        type: 'diagram',
        prompt: 'Examine this Binary Search Tree storing six integer keys. Label the four marked parts.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Left subtree highlight box
            { tag: 'rect', x: 32, y: 74, width: 152, height: 118, rx: 8, fill: DARK, stroke: CYAN, strokeWidth: 1.5, strokeDasharray: '5,4' },
            // Edges
            { tag: 'line', x1: 180, y1: 42, x2: 108, y2: 102, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 180, y1: 42, x2: 260, y2: 102, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 108, y1: 102, x2: 64, y2: 162, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 108, y1: 102, x2: 152, y2: 162, stroke: INK, strokeWidth: 2 },
            { tag: 'line', x1: 260, y1: 102, x2: 304, y2: 162, stroke: INK, strokeWidth: 2 },
            // Nodes
            { tag: 'circle', cx: 180, cy: 42, r: 16, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 180, y: 47, text: '50', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'circle', cx: 108, cy: 102, r: 16, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 108, y: 107, text: '30', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'circle', cx: 260, cy: 102, r: 16, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 260, y: 107, text: '70', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'circle', cx: 64, cy: 162, r: 16, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 64, y: 167, text: '20', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'circle', cx: 152, cy: 162, r: 16, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 152, y: 167, text: '40', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'circle', cx: 304, cy: 162, r: 16, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 304, y: 167, text: '85', fill: INK, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            pin(218, 38),
            pin(48, 96),
            pin(304, 190),
            pin(288, 74),
          ],
        },
        hotspots: [
          { id: 'root', x: 218, y: 38, label: 'Root node (depth 0)' },
          { id: 'lsub', x: 48, y: 96, label: 'Left subtree (all keys < 50)' },
          { id: 'leaf', x: 304, y: 190, label: 'Leaf node (maximum key 85)' },
          { id: 'rbranch', x: 288, y: 74, label: 'Right branch (all keys > 50)' },
        ],
        distractors: ['Cycle back-edge', 'Minimum heap root'],
        hint: 'Node 50 sits at the very top; the dashed box encloses keys 20, 30 and 40; node 85 has no children; and the right side holds keys larger than 50.',
        explanation: 'Every BST comparison starts at the root (50). Because all keys in the dashed left subtree are smaller than 50 and all keys in the right subtree exceed 50, searching for 85 discards the entire left subtree in one step and finishes at the rightmost leaf.',
      },
      {
        type: 'quiz',
        prompt: 'In what order does an inorder traversal (Left, Node, Right) visit the keys of the BST containing root 50, left child 30 (children 20, 40), and right child 70 (right child 85)?',
        choices: [
          '50, 30, 20, 40, 70, 85',
          '20, 40, 30, 85, 70, 50',
          '20, 30, 40, 50, 70, 85',
          '85, 70, 50, 40, 30, 20',
        ],
        answer: 2,
        hint: 'Visit the entire left subtree of 50 first, then print 50, then visit the right subtree of 50.',
        explanation: 'Inorder traversal explores the left subtree (20, 30, 40), visits the root (50), and then explores the right subtree (70, 85), producing the keys in strictly ascending sorted order. Preorder gives 50, 30, 20, 40, 70, 85 and postorder gives 20, 40, 30, 85, 70, 50.',
      },
      {
        type: 'sim',
        prompt: 'By the Full Binary Tree Theorem, a non-empty binary tree where every internal node has 2 children satisfies Leaves = Internal + 1, and every N-node binary tree has N + 1 null pointers. Configure a valid full binary tree with exactly 15 total nodes.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'totalNodes', label: 'Total Nodes (I + L)', bias: 0, weights: { internal: 1, leaves: 1 }, decimals: 0, gaugeMax: 20 },
            { id: 'leafExcess', label: 'Full-Tree Check (L - I, must be 1)', bias: 0, weights: { leaves: 1, internal: -1 }, decimals: 0 },
            { id: 'nullPtrs', label: 'Null Child Pointers (N + 1)', bias: 1, weights: { internal: 1, leaves: 1 }, decimals: 0, gaugeMax: 22 },
          ],
        },
        goalText: 'Set Internal Nodes and Leaf Nodes so Total Nodes = 15 and L - I = 1.',
        controls: [
          { id: 'internal', label: 'Internal Nodes (I)', min: 1, max: 12, step: 1, initial: 4 },
          { id: 'leaves', label: 'Leaf Nodes (L)', min: 1, max: 12, step: 1, initial: 4 },
        ],
        check: { totalNodes: { min: 15, max: 15 }, leafExcess: { min: 1, max: 1 } },
        solution: { internal: 7, leaves: 8 },
        hint: 'Solve the two equations I + L = 15 and L - I = 1 simultaneously.',
        explanation: 'With I = 7 internal nodes and L = 8 leaves, Total Nodes = 15, L - I = 1 satisfies the Full Binary Tree Theorem, and the tree holds 2(15) = 30 child pointer slots split into 14 edges and 16 null pointers.',
      },
    ],
  },
  {
    courseId: 'cse-5',
    session: 4,
    title: 'Graphs, Adjacency Lists & BFS vs DFS',
    skill: 'Choose between adjacency lists and matrices, select BFS or DFS for a graph problem, and apply the Handshaking Lemma and tree edge counts.',
    brief: 'A graph G = (V, E) models pairwise relationships between vertices using directed or undirected, weighted or unweighted edges. Adjacency lists store only existing neighbors in O(V + E) memory, beating an O(V^2) adjacency matrix on sparse graphs. Breadth-First Search (BFS) expands vertices outward using a FIFO queue to guarantee shortest paths in unweighted graphs, whereas Depth-First Search (DFS) plunges down each branch via a stack or recursion to detect cycles and compute topological orderings.',
    source: 'OpenDSA Data Structures & Algorithms, Graphs & Graph Traversals; Erickson, Algorithms (open text), Ch. 5-6.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why does Breadth-First Search (BFS) guarantee finding a shortest path (fewest edges) from start vertex s to target vertex t in an unweighted graph?',
        choices: [
          'BFS sorts all edge weights before starting traversal',
          'Using a FIFO queue, BFS visits every vertex at distance d before exploring any vertex at distance d + 1',
          'BFS always traverses the entire graph twice to verify distances',
          'BFS avoids using a visited set so it tries every possible cycle',
        ],
        answer: 1,
        hint: 'Think about the order in which vertices enter and leave the BFS queue relative to their hop count from s.',
        explanation: 'BFS enqueues all neighbors at distance 1, then all newly discovered neighbors at distance 2, and so on. Because the FIFO queue preserves discovery layers, the very first time target t is reached must be along a minimum-hop path.',
      },
      {
        type: 'sort',
        prompt: 'Sort each property or application into Breadth-First Search (BFS) or Depth-First Search (DFS).',
        buckets: [
          { id: 'bfs', label: 'Breadth-First Search (BFS)' },
          { id: 'dfs', label: 'Depth-First Search (DFS)' },
        ],
        items: [
          { id: 'q_front', text: 'Maintains its frontier in a FIFO queue', bucket: 'bfs' },
          { id: 'min_hop', text: 'Finds the fewest-hop route in an unweighted campus map', bucket: 'bfs' },
          { id: 'layers', text: 'Discovers vertices strictly in non-decreasing distance layers', bucket: 'bfs' },
          { id: 's_front', text: 'Uses a LIFO stack or recursive call frames', bucket: 'dfs' },
          { id: 'topo', text: 'Produces a topological ordering of course prerequisites (DAG)', bucket: 'dfs' },
          { id: 'backedge', text: 'Identifies directed cycles via back-edges to active ancestors', bucket: 'dfs' },
        ],
        hint: 'BFS spreads outward in waves via a queue; DFS follows one path deeply via recursion or a stack before backtracking.',
        explanation: 'BFS pairs a FIFO queue with layer-by-layer expansion for unweighted shortest paths. DFS relies on recursion or a stack, making finish times and active-ancestor tracking ideal for topological sort and cycle detection.',
      },
      {
        type: 'sim',
        prompt: 'In any undirected graph, the Handshaking Lemma states that the sum of all vertex degrees equals 2E, and a connected graph is a tree (acyclic) precisely when E - V + 1 = 0. Choose V and E to design a connected tree whose vertex degrees sum to 14.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'sumDeg', label: 'Sum of Vertex Degrees (2E)', bias: 0, weights: { edges: 2 }, decimals: 0, gaugeMax: 24 },
            { id: 'cycleExcess', label: 'Cycle Rank (E - V + 1)', bias: 1, weights: { edges: 1, vertices: -1 }, decimals: 0 },
            { id: 'adjEntries', label: 'Adjacency List Cells (V + 2E)', bias: 0, weights: { vertices: 1, edges: 2 }, decimals: 0, gaugeMax: 36 },
          ],
        },
        goalText: 'Make Sum of Vertex Degrees = 14 and Cycle Rank (E - V + 1) = 0.',
        controls: [
          { id: 'vertices', label: 'Vertices (V)', min: 2, max: 12, step: 1, initial: 5 },
          { id: 'edges', label: 'Undirected Edges (E)', min: 1, max: 12, step: 1, initial: 6 },
        ],
        check: { sumDeg: { min: 14, max: 14 }, cycleExcess: { min: 0, max: 0 } },
        solution: { vertices: 8, edges: 7 },
        hint: 'First divide the target degree sum by 2 to find E, then set V so that E = V - 1.',
        explanation: 'A degree sum of 14 requires E = 7 undirected edges (each edge contributes 2 to the degree sum). A connected acyclic tree with 7 edges must have V = E + 1 = 8 vertices, storing V + 2E = 22 entries across its adjacency list.',
      },
    ],
  },
]);
