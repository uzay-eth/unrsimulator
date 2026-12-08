// Course cse-6 "CS 446 · Operating Systems & Virtual Memory" (Computer Science & Engineering).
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
    courseId: 'cse-6',
    session: 1,
    title: 'Processes, Threads & CPU Scheduling',
    skill: 'Distinguish per-thread from per-process OS state, trace process lifecycle transitions, and compute SJF and FIFO scheduling waiting times.',
    brief: 'An operating system virtualizes the CPU by switching rapidly among processes, saving each process register set and metadata in its Process Control Block (PCB). Threads inside one process share virtual memory and open files but keep private stacks and registers. Schedulers trade turnaround time against responsiveness: FIFO risks the convoy effect when a long job blocks short ones, Shortest Job First (SJF) minimizes average waiting time for known bursts, and Round Robin shares the CPU in fixed time quanta.',
    source: 'Arpaci-Dusseau & Arpaci-Dusseau, Operating Systems: Three Easy Pieces (OSTEP, open text), Ch. 4, 7-8, 26.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Three CPU-bound jobs arrive together at t = 0 with burst times of 9 ms, 3 ms, and 6 ms. Under non-preemptive Shortest Job First (SJF), what is their average waiting time?',
        choices: ['3 ms', '4 ms', '7 ms', '10 ms'],
        answer: 1,
        hint: 'Run the bursts from shortest to longest (3, then 6, then 9), record how long each job waits before starting, and divide the sum by 3.',
        explanation: 'SJF schedules the 3 ms job at t = 0 (waits 0 ms), the 6 ms job at t = 3 (waits 3 ms), and the 9 ms job at t = 9 (waits 9 ms). The average waiting time is (0 + 3 + 9) / 3 = 4 ms, beating FIFO order (9, 3, 6), whose average wait is 7 ms.',
      },
      {
        type: 'sort',
        prompt: 'Sort each piece of runtime state by whether it is private to an individual thread or shared by all threads inside the same process.',
        buckets: [
          { id: 'thread', label: 'Private to each thread' },
          { id: 'proc', label: 'Shared across the process' },
        ],
        items: [
          { id: 'stack', text: 'Call stack and local function variables', bucket: 'thread' },
          { id: 'regs', text: 'CPU registers and program counter (PC)', bucket: 'thread' },
          { id: 'tid', text: 'Thread ID and per-thread scheduling state', bucket: 'thread' },
          { id: 'heap', text: 'Virtual address space and dynamically allocated heap', bucket: 'proc' },
          { id: 'fds', text: 'Open file descriptor table', bucket: 'proc' },
          { id: 'globals', text: 'Global and static program variables', bucket: 'proc' },
        ],
        hint: 'Threads run independent execution paths in the same program, so each needs its own stack and register context while sharing memory and OS resources.',
        explanation: 'Each thread must maintain its own program counter, registers, and stack so it can execute functions independently. All threads in the process share the virtual address space (code, globals, heap) and open file descriptors.',
      },
      {
        type: 'diagram',
        prompt: 'This OS scheduler state machine tracks a process through its lifecycle. Label the four marked elements.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 20, text: 'Process State Transitions', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Ready box left
            { tag: 'rect', x: 24, y: 74, width: 84, height: 42, rx: 6, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 66, y: 99, text: 'READY', fill: CYAN, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Running box right
            { tag: 'rect', x: 252, y: 74, width: 84, height: 42, rx: 6, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 294, y: 99, text: 'RUNNING', fill: MINT, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Blocked box bottom center
            { tag: 'rect', x: 132, y: 158, width: 96, height: 42, rx: 6, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 180, y: 183, text: 'BLOCKED', fill: ROSE, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Dispatch arrow Ready -> Running (top)
            { tag: 'path', d: 'M 108 82 Q 180 54 246 82', fill: 'none', stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '245,76 252,84 242,86', fill: MINT },
            // Preempt arrow Running -> Ready (middle)
            { tag: 'path', d: 'M 252 106 Q 180 124 114 106', fill: 'none', stroke: AMBER, strokeWidth: 2, strokeDasharray: '4,3' },
            { tag: 'polygon', points: '115,101 108,105 114,111', fill: AMBER },
            // Running -> Blocked (I/O wait)
            { tag: 'line', x1: 282, y1: 116, x2: 234, y2: 164, stroke: ROSE, strokeWidth: 2 },
            { tag: 'polygon', points: '231,159 229,169 239,166', fill: ROSE },
            // Blocked -> Ready (I/O done)
            { tag: 'line', x1: 132, y1: 166, x2: 78, y2: 122, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '74,126 73,117 82,119', fill: CYAN },
            pin(66, 52),
            pin(180, 62),
            pin(180, 120),
            pin(276, 166),
          ],
        },
        hotspots: [
          { id: 'ready', x: 66, y: 52, label: 'Ready queue waiting for a CPU core' },
          { id: 'dispatch', x: 180, y: 62, label: 'Scheduler dispatch (context switch in)' },
          { id: 'preempt', x: 180, y: 120, label: 'Timer preemption (quantum expired)' },
          { id: 'iowait', x: 276, y: 166, label: 'Blocking for disk or network I/O' },
        ],
        distractors: ['Permanent kernel panic', 'Compile-time linking step'],
        hint: 'Track the arrows: top arc sends a Ready process onto the CPU, dashed return arc forces it off when its time slice expires, and the lower-right arrow yields for I/O.',
        explanation: 'A runnable process waits in Ready until the scheduler dispatches it to Running. If its Round Robin time quantum expires, a timer interrupt preempts it back to Ready; if it requests slow I/O, it enters Blocked until the device finishes.',
      },
    ],
  },
  {
    courseId: 'cse-6',
    session: 2,
    title: 'Virtual Memory, Paging & the TLB',
    skill: 'Trace virtual-to-physical address translation through the TLB and page table, compute Effective Access Time, and explain page-fault handling.',
    brief: 'Paging divides each process virtual address space into fixed-size pages and physical RAM into matching frames. Every virtual address splits into a Virtual Page Number (VPN) and an intra-page Offset; the Memory Management Unit (MMU) maps VPN to a Physical Frame Number (PFN) while copying the offset unchanged. Because walking page tables in RAM is slow, CPUs cache recent translations in the Translation Lookaside Buffer (TLB). When a page is not in RAM, the hardware raises a page fault so the OS can load it from storage.',
    source: 'Arpaci-Dusseau & Arpaci-Dusseau, Operating Systems: Three Easy Pieces (OSTEP), Ch. 18-21 (Paging, TLBs & Demand Paging).',
    steps: [
      {
        type: 'diagram',
        prompt: 'Trace how the MMU translates a virtual address into a physical RAM address. Label the four numbered pins.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            // Virtual address top
            { tag: 'rect', x: 32, y: 24, width: 112, height: 34, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 144, y: 24, width: 100, height: 34, fill: DARK, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 88, y: 46, text: 'VPN', fill: CYAN, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 194, y: 46, text: 'Offset', fill: MINT, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // TLB box middle-left
            { tag: 'rect', x: 32, y: 92, width: 112, height: 42, rx: 6, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 88, y: 118, text: 'TLB Cache', fill: AMBER, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Page table fallback middle-right
            { tag: 'rect', x: 256, y: 92, width: 88, height: 42, rx: 4, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 300, y: 118, text: 'Page Table', fill: ROSE, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // Physical address bottom
            { tag: 'rect', x: 32, y: 168, width: 112, height: 34, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'rect', x: 144, y: 168, width: 100, height: 34, fill: DARK, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 88, y: 190, text: 'PFN', fill: CYAN, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            { tag: 'text', x: 194, y: 190, text: 'Offset', fill: MINT, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Arrows
            { tag: 'line', x1: 88, y1: 58, x2: 88, y2: 86, stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '83,86 88,92 93,86', fill: CYAN },
            { tag: 'line', x1: 144, y1: 113, x2: 250, y2: 113, stroke: ROSE, strokeWidth: 2, strokeDasharray: '4,3' },
            { tag: 'polygon', points: '250,108 256,113 250,118', fill: ROSE },
            { tag: 'line', x1: 88, y1: 134, x2: 88, y2: 162, stroke: AMBER, strokeWidth: 2 },
            { tag: 'polygon', points: '83,162 88,168 93,162', fill: AMBER },
            { tag: 'line', x1: 194, y1: 58, x2: 194, y2: 162, stroke: MINT, strokeWidth: 2 },
            { tag: 'polygon', points: '189,162 194,168 199,162', fill: MINT },
            pin(48, 72),
            pin(194, 84),
            pin(300, 62),
            pin(48, 152),
          ],
        },
        hotspots: [
          { id: 'vpn_lk', x: 48, y: 72, label: 'VPN lookup sent to the TLB' },
          { id: 'offset', x: 194, y: 84, label: 'Byte offset copied unchanged' },
          { id: 'ptwalk', x: 300, y: 62, label: 'RAM page table checked on TLB miss' },
          { id: 'pfn_out', x: 48, y: 152, label: 'Translated Physical Frame Number' },
        ],
        distractors: ['Disk sector checksum', 'Ethernet MAC header'],
        hint: 'Follow the left column from VPN through the TLB to PFN, notice the straight vertical pass-through on the right half of the address, and spot the fallback table on the far right.',
        explanation: 'Only the high-order VPN bits are translated (via the fast TLB cache, or the RAM page table on a miss) into a Physical Frame Number. The low-order page offset passes straight through unchanged because virtual pages and physical frames have identical size.',
      },
      {
        type: 'sim',
        prompt: 'Physical RAM access takes 100 ns. A TLB hit takes (TLB latency + 100) ns, while a TLB miss reads the page table in RAM first and takes (TLB latency + 200) ns, so EAT = 200 + TLB latency - Hit Rate (%). Tune the TLB to achieve an Effective Access Time of 106 ns or faster.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'eat', label: 'Effective Access Time (EAT)', bias: 200, weights: { tlbNs: 1, hitPct: -1 }, unit: 'ns', decimals: 0, gaugeMax: 210 },
            { id: 'missPct', label: 'TLB Miss Rate', bias: 100, weights: { hitPct: -1 }, unit: '%', decimals: 0, gaugeMax: 50 },
          ],
        },
        goalText: 'Bring Effective Access Time down to 106 ns or less.',
        controls: [
          { id: 'hitPct', label: 'TLB Hit Rate (%)', min: 50, max: 98, step: 1, initial: 70 },
          { id: 'tlbNs', label: 'TLB Lookup Latency (ns)', min: 2, max: 10, step: 1, initial: 8 },
        ],
        check: { eat: { max: 106 } },
        solution: { hitPct: 96, tlbNs: 2 },
        hint: 'Each 1% rise in hit rate saves 1 ns of extra page-table walk, and cutting TLB lookup latency saves time on every access.',
        explanation: 'At a 96% hit rate and 2 ns TLB latency, 96% of accesses take 102 ns and 4% take 202 ns, giving EAT = 0.96(102) + 0.04(202) = 106 ns. Virtual memory stays near raw RAM speed only when locality keeps TLB hit rates very high.',
      },
      {
        type: 'quiz',
        prompt: 'A process accesses a valid virtual page whose Present bit in the page table is 0 because the page was swapped out to disk. What happens next?',
        choices: [
          'The CPU silently returns zero bytes and moves to the next instruction',
          'The MMU raises a page fault trap; the OS allocates a frame, loads the page from disk, updates the PTE, and retries the instruction',
          'The hardware reads the SSD directly without involving the operating system',
          'The process is immediately terminated with a segmentation fault',
        ],
        answer: 1,
        hint: 'Valid-but-not-present pages are handled cooperatively by the hardware trap mechanism and the OS memory manager.',
        explanation: 'A cleared Present bit on a valid mapping triggers a page fault trap into the OS kernel. The kernel finds a free physical frame (evicting another page if needed), reads the missing page from disk, marks the PTE present, and restarts the faulting instruction.',
      },
    ],
  },
  {
    courseId: 'cse-6',
    session: 3,
    title: 'File Systems, Inodes & Crash Recovery',
    skill: 'Identify the regions of an on-disk Unix file system, distinguish inodes from directory entries, and explain why write-ahead journaling speeds crash recovery.',
    brief: 'A Unix-style file system organizes a storage partition into a superblock (overall geometry), free-space bitmaps, an inode table, and data blocks. Each inode stores a file metadata record (size, permissions, timestamps) and pointers to its data blocks, whereas directories simply map human-readable filenames to inode numbers. To survive sudden power loss without scanning the entire disk with fsck, modern file systems write pending metadata updates to a write-ahead journal first and replay committed records on reboot.',
    source: 'Arpaci-Dusseau & Arpaci-Dusseau, Operating Systems: Three Easy Pieces (OSTEP), Ch. 39-42 (Files, VSFS & Crash Consistency).',
    steps: [
      {
        type: 'diagram',
        prompt: 'This partition map shows a simplified Unix file system (VSFS) with an inode pointing to a file data block. Label the four marked regions.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 24, text: 'On-Disk File System Layout', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Superblock
            { tag: 'rect', x: 16, y: 74, width: 52, height: 52, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 42, y: 104, text: 'SB', fill: AMBER, fontSize: 12, fontWeight: 'bold', textAnchor: 'middle' },
            // Bitmaps
            { tag: 'rect', x: 68, y: 74, width: 64, height: 52, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 100, y: 104, text: 'i / d', fill: ROSE, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // Inode table
            { tag: 'rect', x: 132, y: 74, width: 88, height: 52, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'line', x1: 161, y1: 74, x2: 161, y2: 126, stroke: CYAN, strokeWidth: 1 },
            { tag: 'line', x1: 190, y1: 74, x2: 190, y2: 126, stroke: CYAN, strokeWidth: 1 },
            { tag: 'text', x: 176, y: 104, text: 'Inodes', fill: CYAN, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // Data blocks
            { tag: 'rect', x: 220, y: 74, width: 124, height: 52, fill: DARK, stroke: MINT, strokeWidth: 2 },
            { tag: 'line', x1: 251, y1: 74, x2: 251, y2: 126, stroke: MINT, strokeWidth: 1 },
            { tag: 'line', x1: 282, y1: 74, x2: 282, y2: 126, stroke: MINT, strokeWidth: 1 },
            { tag: 'line', x1: 313, y1: 74, x2: 313, y2: 126, stroke: MINT, strokeWidth: 1 },
            { tag: 'text', x: 282, y: 104, text: 'Data Blocks', fill: MINT, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // Pointer arc from inode to data block
            { tag: 'path', d: 'M 176 126 Q 236 172 296 132', fill: 'none', stroke: CYAN, strokeWidth: 2 },
            { tag: 'polygon', points: '292,130 300,127 299,136', fill: CYAN },
            pin(42, 50),
            pin(100, 152),
            pin(176, 50),
            pin(282, 166),
          ],
        },
        hotspots: [
          { id: 'sb', x: 42, y: 50, label: 'Superblock (file system geometry)' },
          { id: 'bmap', x: 100, y: 152, label: 'Inode and data allocation bitmaps' },
          { id: 'itable', x: 176, y: 50, label: 'Inode table (metadata & pointers)' },
          { id: 'dblocks', x: 282, y: 166, label: 'Data blocks storing file contents' },
        ],
        distractors: ['CPU register file', 'Swap partition page table'],
        hint: 'Read the partition left to right: SB holds global layout parameters, i/d tracks free slots, Inodes hold file attributes and pointers, and the rightmost region holds file bytes.',
        explanation: 'At mount time the OS reads the superblock to locate the bitmaps (tracking allocated inodes and blocks), the inode table (each entry holds permissions, size, and block pointers), and the data region where actual file bytes live.',
      },
      {
        type: 'sort',
        prompt: 'Sort each file-system structure or behavior into Inode Metadata, Directory Entry, or Write-Ahead Journal.',
        buckets: [
          { id: 'inode', label: 'Inode metadata' },
          { id: 'dir', label: 'Directory entry' },
          { id: 'journal', label: 'Write-ahead journal' },
        ],
        items: [
          { id: 'ptrs', text: 'Direct and indirect pointers to a file data blocks', bucket: 'inode' },
          { id: 'perms', text: 'File size, owner ID, timestamps and permission bits', bucket: 'inode' },
          { id: 'fname', text: 'Pairs a human-readable filename with an inode number', bucket: 'dir' },
          { id: 'hlink', text: 'Lets two hard-link paths reference the exact same inode', bucket: 'dir' },
          { id: 'wal', text: 'Logs committed metadata updates before in-place checkpointing', bucket: 'journal' },
          { id: 'replay', text: 'Replays recent transactions on reboot to avoid full-disk scans', bucket: 'journal' },
        ],
        hint: 'Filenames live in directories rather than inodes; block pointers and attributes live in inodes; crash-recovery transactions live in the journal.',
        explanation: 'Separating directory entries (name -> inode number) from inodes (permissions, size, block pointers) enables hard links and fast renames. Write-ahead journaling records metadata transactions sequentially so crash recovery replays only recent updates.',
      },
      {
        type: 'quiz',
        prompt: 'Why does a journaling file system (such as ext4) recover much faster after an unexpected power loss than running fsck on a non-journaled disk?',
        choices: [
          'Journaling keeps a full duplicate copy of every file in RAM across power loss',
          'Journaling only replays recent committed log transactions instead of scanning every inode and bitmap on the volume',
          'Journaling disables disk caching so writes never fail mid-operation',
          'fsck can only check files smaller than 4 KB',
        ],
        answer: 1,
        hint: 'Compare work proportional to recent uncommitted activity versus work proportional to the total size of a multi-terabyte drive.',
        explanation: 'Running fsck must traverse the entire disk to find mismatches among bitmaps, inodes, and directories, taking minutes or hours on large drives. A journaled file system simply scans its small circular log and replays committed transactions in seconds.',
      },
    ],
  },
  {
    courseId: 'cse-6',
    session: 4,
    title: 'System Calls, Privilege Rings & Inter-Process Communication',
    skill: 'Explain user-to-kernel trap transitions, choose the right IPC primitive, and encode POSIX file permissions as a bitmask.',
    brief: 'Modern CPUs separate unprivileged user mode (Ring 3) from privileged kernel mode (Ring 0) so applications cannot directly rewrite page tables or touch raw hardware. To request OS services, user code executes a trap instruction (syscall) that jumps exclusively into kernel-registered handlers. Isolated processes communicate via IPC primitives—pipes for byte streams, signals for asynchronous events, and shared memory for high-throughput buffers—while the kernel enforces POSIX permission bits on files and resources.',
    source: 'Arpaci-Dusseau & Arpaci-Dusseau, Operating Systems: Three Easy Pieces (OSTEP), Ch. 6; Kerrisk, Linux man-pages (pipe(7), signal(7), chmod(2)).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why must a user-space program execute a special trap/syscall instruction instead of jumping directly to the address of an OS kernel function?',
        choices: [
          'User programs cannot store 64-bit function addresses',
          'The hardware trap raises privilege to kernel mode and enters only pre-registered OS trap-table handlers, preventing arbitrary kernel execution',
          'Direct jumps only work for floating-point math routines',
          'The trap instruction automatically encrypts all system call arguments',
        ],
        answer: 1,
        hint: 'Think about what would happen if untrusted user code could jump into the middle of kernel code after a permission check.',
        explanation: 'If user code could jump to any kernel address, it could skip security checks and take over the machine. A trap instruction atomically switches to kernel mode and transfers control strictly through the kernel-configured trap table.',
      },
      {
        type: 'sort',
        prompt: 'Match each IPC characteristic to Pipe, Shared Memory, or Signal.',
        buckets: [
          { id: 'pipe', label: 'Pipe (byte stream)' },
          { id: 'shm', label: 'Shared memory' },
          { id: 'sig', label: 'Signal (async event)' },
        ],
        items: [
          { id: 'p_fd', text: 'Unidirectional producer-consumer stream accessed via file descriptors', bucket: 'pipe' },
          { id: 'p_cpy', text: 'Kernel buffers bytes in memory and blocks readers when empty', bucket: 'pipe' },
          { id: 'm_fast', text: 'Maps the same physical frames into two address spaces for zero-copy speed', bucket: 'shm' },
          { id: 'm_sync', text: 'Requires user-level locks or semaphores to prevent data races', bucket: 'shm' },
          { id: 's_num', text: 'Delivers a compact event number like SIGINT or SIGTERM asynchronously', bucket: 'sig' },
          { id: 's_hdl', text: 'Interrupts normal execution to run a registered handler or stop the process', bucket: 'sig' },
        ],
        hint: 'Pipes move streams through the kernel; shared memory maps common RAM frames directly; signals deliver lightweight asynchronous notifications.',
        explanation: 'Pipes simplify shell pipelines with built-in kernel buffering. Shared memory avoids kernel copies for maximum bandwidth but requires explicit synchronization. Signals carry tiny notifications to interrupt or terminate a process.',
      },
      {
        type: 'sim',
        prompt: 'Unix stores owner and group permissions as a 6-bit mask: [Owner r, w, x | Group r, w, x]. Set the bits for rwxr-x (owner can read, write, and execute; group can read and execute, but not write).',
        formula: 'binary',
        params: { bits: 6 },
        goalText: 'Encode POSIX mode rwxr-x (binary 111101, decimal 61) across the 6 permission switches.',
        controls: [
          { id: 'b5', label: 'Owner Read (r, 32)', min: 0, max: 1, step: 1, initial: 0 },
          { id: 'b4', label: 'Owner Write (w, 16)', min: 0, max: 1, step: 1, initial: 0 },
          { id: 'b3', label: 'Owner Execute (x, 8)', min: 0, max: 1, step: 1, initial: 0 },
          { id: 'b2', label: 'Group Read (r, 4)', min: 0, max: 1, step: 1, initial: 0 },
          { id: 'b1', label: 'Group Write (w, 2)', min: 0, max: 1, step: 1, initial: 0 },
          { id: 'b0', label: 'Group Execute (x, 1)', min: 0, max: 1, step: 1, initial: 0 },
        ],
        check: { decimal: { min: 61, max: 61 }, ones: { min: 5, max: 5 } },
        solution: { b5: 1, b4: 1, b3: 1, b2: 1, b1: 0, b0: 1 },
        hint: 'Turn on all three Owner bits (rwx = 111) and only Read + Execute for Group (r-x = 101).',
        explanation: 'Owner rwx is 111 (octal 7) and Group r-x is 101 (octal 5), forming binary 111101 = 32 + 16 + 8 + 4 + 1 = 61. The kernel checks these bit flags on every open() or exec() system call.',
      },
    ],
  },
]);
