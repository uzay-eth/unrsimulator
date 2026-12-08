// english-8 · CH 203 American Experiences & Constitutional Change (Core Humanities, Silver Core CO5/CO8)
// Four U.S. & Nevada constitutional history mini-lessons. Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#13263d';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'english-8',
    session: 1,
    title: 'Articles of Confederation & Separation of Powers',
    skill: 'Explain why the 1787 Constitution replaced the Articles of Confederation and how Federalist Nos. 10 and 51 structure checks.',
    brief: 'Under the Articles of Confederation (1781–1789), the national Congress could declare war and sign treaties but lacked power to levy taxes, regulate interstate commerce, or enforce laws through an independent executive or judiciary—and amendments required unanimous state consent. At the 1787 Philadelphia Convention, delegates built a federal republic with separated branches that check one another. In Federalist Nos. 10 and 51, James Madison argued that an extended republic diffuses factional tyranny while "ambition must be made to counteract ambition."',
    source: 'OpenStax, American Government 3e (2021), Ch. 2 The Constitution; National Archives, Articles of Confederation (1777) & U.S. Constitution (1787); Library of Congress, Federalist Papers Nos. 10 & 51.',
    steps: [
      {
        type: 'quiz',
        prompt: 'In Federalist No. 10, why did James Madison argue that a large, diverse republic controls the danger of majority factions better than a small direct democracy?',
        choices: [
          'A large republic outlaws political parties and forbids citizens from petitioning',
          'Extending the sphere multiplies competing interests, making it much harder for any single faction to unite a majority and trample minority rights',
          'Small democracies always have written bills of rights that silence debate',
          'A large republic eliminates economic inequality automatically',
        ],
        answer: 1,
        hint: 'Madison said removing the causes of faction destroys liberty, so the cure lies in controlling its effects across a broad territory.',
        explanation: 'Madison reasoned that human disagreement is inevitable; in a vast federal republic with many regions, trades, and faiths, no single narrow interest can easily capture a lasting majority without building broad coalitions.',
      },
      {
        type: 'sort',
        prompt: 'Sort each constitutional rule into either the Articles of Confederation (1781) or the U.S. Constitution (1787).',
        buckets: [
          { id: 'articles', label: 'Articles of Confederation' },
          { id: 'const', label: 'U.S. Constitution (1787)' },
        ],
        items: [
          { id: 'a1', text: 'Congress could request funds from states but had no independent taxing authority', bucket: 'articles' },
          { id: 'a2', text: 'Amending the national charter required unanimous approval of all thirteen states', bucket: 'articles' },
          { id: 'a3', text: 'No separate national executive branch or federal Supreme Court existed', bucket: 'articles' },
          { id: 'c1', text: 'Bicameral Congress empowered to levy taxes and regulate interstate commerce', bucket: 'const' },
          { id: 'c2', text: 'Independent presidency and federal judiciary with mutual checks and balances', bucket: 'const' },
          { id: 'c3', text: 'Supremacy Clause making federal constitutional law binding across all states', bucket: 'const' },
        ],
        hint: 'Ask whether the rule reflects a loose league of sovereign states or the stronger, divided federal government created in 1787.',
        explanation: 'The Articles prioritized state autonomy so tightly that national finances and trade stalled. The 1787 Constitution empowered federal taxation and commerce while dividing authority across three branches and between nation and states.',
      },
      {
        type: 'diagram',
        prompt: 'This constitutional diagram maps the three federal branches and the formal path to change the charter itself. Match each numbered pin to its constitutional role.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Checks & balances', fill: MUTED, fontSize: 11 },
            // Legislative top box
            { tag: 'rect', x: 112, y: 38, width: 136, height: 48, rx: 6, fill: PANEL, stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'text', x: 192, y: 78, text: 'Makes statutes', fill: '#38bdf8', fontSize: 9.5, textAnchor: 'middle' },
            // Executive bottom-left box
            { tag: 'rect', x: 18, y: 132, width: 128, height: 52, rx: 6, fill: PANEL, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'text', x: 92, y: 176, text: 'Enforces laws', fill: '#fbbf24', fontSize: 9.5, textAnchor: 'middle' },
            // Judicial bottom-right box
            { tag: 'rect', x: 214, y: 132, width: 128, height: 52, rx: 6, fill: PANEL, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'text', x: 268, y: 176, text: 'Interprets law', fill: '#c084fc', fontSize: 9.5, textAnchor: 'middle' },
            // Center Article V badge
            { tag: 'circle', cx: 180, cy: 134, r: 22, fill: '#14452f', stroke: '#34d399', strokeWidth: 2 },
            // Connecting check arrows
            { tag: 'line', x1: 126, y1: 86, x2: 86, y2: 132, stroke: MUTED, strokeWidth: 2 },
            { tag: 'line', x1: 234, y1: 86, x2: 274, y2: 132, stroke: MUTED, strokeWidth: 2 },
            { tag: 'line', x1: 146, y1: 166, x2: 214, y2: 166, stroke: MUTED, strokeWidth: 2, strokeDasharray: '4 3' },
            { tag: 'text', x: 180, y: 212, text: 'U.S. Constitutional architecture', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'leg', label: 'Legislative Branch (Article I Congress)', x: 126, y: 48 },
          { id: 'exec', label: 'Executive Branch (Article II Presidency)', x: 34, y: 144 },
          { id: 'jud', label: 'Judicial Branch (Article III Courts)', x: 326, y: 144 },
          { id: 'art5', label: 'Article V Constitutional Amendment Process', x: 180, y: 134 },
        ],
        distractors: ['State Electoral College Convention', 'Unanimous Articles Veto'],
        hint: 'Match lawmaking at the top, law enforcement at bottom-left, legal interpretation at bottom-right, and the green center hub linking national and state supermajorities.',
        explanation: 'Articles I, II, and III separate lawmaking, execution, and adjudication with interlocking checks (veto, override, Senate confirmation, judicial review), while Article V provides a demanding supermajority process to amend the charter.',
      },
    ],
  },
  {
    courseId: 'english-8',
    session: 2,
    title: 'The Bill of Rights, Federalism & Judicial Review',
    skill: 'Distinguish enumerated, reserved, and concurrent powers, apply key Bill of Rights guarantees, and explain judicial review.',
    brief: 'To secure ratification, Federalists pledged to add explicit protections for individual liberty—ratified in 1791 as the first ten amendments, the Bill of Rights. Federalism divides governing authority between enumerated national powers, powers reserved to states and the people under the Tenth Amendment, and concurrent powers shared by both. In Marbury v. Madison (1803), Chief Justice John Marshall confirmed judicial review: when an ordinary statute conflicts with the Constitution, courts must uphold the higher constitutional law.',
    source: 'OpenStax, American Government 3e (2021), Ch. 3–4 Federalism & Civil Liberties; National Archives, Bill of Rights (1791); Library of Congress, Marbury v. Madison (1803).',
    steps: [
      {
        type: 'sort',
        prompt: 'Under U.S. federalism, sort each governmental power into Enumerated (Federal), Reserved (State), or Concurrent (Shared).',
        buckets: [
          { id: 'fed', label: 'Enumerated (Federal)' },
          { id: 'state', label: 'Reserved (State)' },
          { id: 'both', label: 'Concurrent (Shared)' },
        ],
        items: [
          { id: 'f1', text: 'Coining national currency and declaring war', bucket: 'fed' },
          { id: 'f2', text: 'Negotiating international treaties and regulating interstate commerce', bucket: 'fed' },
          { id: 's1', text: 'Issuing driver\'s licenses and chartering local public school districts', bucket: 'state' },
          { id: 's2', text: 'Administering local land-use zoning and state professional licenses', bucket: 'state' },
          { id: 'b1', text: 'Levying taxes and borrowing money for public projects', bucket: 'both' },
          { id: 'b2', text: 'Establishing courts and enforcing criminal laws within jurisdiction', bucket: 'both' },
        ],
        hint: 'National defense, currency, and treaties belong to Congress and the presidency; local schools and licenses stay with states; taxing and courts operate at both levels.',
        explanation: 'Federalism splits sovereignty vertically: enumerated powers unify national defense and markets, Tenth Amendment reserved powers let states tailor local governance, and concurrent powers allow both levels to tax and maintain courts.',
      },
      {
        type: 'quiz',
        prompt: 'What constitutional principle did the U.S. Supreme Court firmly establish in Marbury v. Madison (1803)?',
        choices: [
          'The President may suspend federal courts during congressional recesses',
          'Judicial review: federal courts have the duty to declare acts of Congress void when they conflict with the Constitution',
          'State legislatures may nullify federal treaties by simple majority vote',
          'Members of Congress may serve simultaneously as Supreme Court justices',
        ],
        answer: 1,
        hint: 'Chief Justice John Marshall wrote that "It is emphatically the province and duty of the judicial department to say what the law is."',
        explanation: 'By striking down a portion of the Judiciary Act of 1789 that exceeded Article III\'s grant of original jurisdiction, Marbury v. Madison anchored judicial review as a core check enforcing constitutional supremacy.',
      },
      {
        type: 'quiz',
        prompt: 'Police enter a student\'s locked apartment without a judicial warrant, consent, or any emergency exception and seize a laptop. Which Bill of Rights protection is most directly implicated?',
        choices: [
          'First Amendment protection of peaceful assembly',
          'Fourth Amendment protection against unreasonable searches and seizures',
          'Eighth Amendment ban on cruel and unusual punishment',
          'Tenth Amendment reservation of state powers',
        ],
        answer: 1,
        hint: 'Which amendment requires probable cause and generally a particularized warrant before searching private homes and papers?',
        explanation: 'The Fourth Amendment guards "persons, houses, papers, and effects" against unreasonable searches and seizures and establishes probable-cause warrant standards, while the First protects expression and the Fifth shields against compelled self-incrimination.',
      },
    ],
  },
  {
    courseId: 'english-8',
    session: 3,
    title: 'Reconstruction Amendments & Expanding Citizenship',
    skill: 'Analyze how the 13th, 14th, 15th, and 19th Amendments transformed citizenship, due process, equal protection, and voting rights.',
    brief: 'The Civil War and Reconstruction triggered what historians call a "second founding" of the United States. The 13th Amendment (1865) abolished slavery nationwide; the 14th Amendment (1868) guaranteed birthright citizenship, due process, and equal protection of the laws against state infringement; and the 15th Amendment (1870) barred racial discrimination in voting. Decades of organizing later won the 19th Amendment (1920) recognizing women\'s suffrage, while the civil rights movement fought to dismantle Jim Crow barriers that had undermined these guarantees.',
    source: 'OpenStax, U.S. History (2021), Ch. 16 Reconstruction & Ch. 29 Civil Rights; National Archives, 13th, 14th, 15th & 19th Amendments.',
    steps: [
      {
        type: 'sort',
        prompt: 'Match each constitutional milestone to the amendment that enacted it.',
        buckets: [
          { id: 'a13', label: '13th Amendment (1865)' },
          { id: 'a14', label: '14th Amendment (1868)' },
          { id: 'vote', label: '15th (1870) & 19th (1920)' },
        ],
        items: [
          { id: 'm1', text: 'Abolished slavery and involuntary servitude across the entire United States', bucket: 'a13' },
          { id: 'm2', text: 'Empowered Congress to enforce emancipation beyond wartime executive orders', bucket: 'a13' },
          { id: 'm3', text: 'Established birthright citizenship, overturning the Dred Scott decision', bucket: 'a14' },
          { id: 'm4', text: 'Prohibited states from denying any person due process or equal protection', bucket: 'a14' },
          { id: 'm5', text: 'Barred federal and state governments from denying the vote based on race', bucket: 'vote' },
          { id: 'm6', text: 'Secured nationwide constitutional recognition of women\'s right to vote', bucket: 'vote' },
        ],
        hint: 'Group emancipation (13th), citizenship and equal protection (14th), and expansions of the franchise by race and sex (15th & 19th).',
        explanation: 'Together these amendments rebuilt American constitutionalism: ending slavery, binding state governments to federal civil-rights guarantees, and progressively opening the ballot box to Black men and to women.',
      },
      {
        type: 'quiz',
        prompt: 'Why did the 14th Amendment\'s Due Process and Equal Protection Clauses fundamentally alter the relationship between states and individual rights?',
        choices: [
          'They eliminated state legislatures and state constitutions',
          'They empowered federal courts and Congress to stop state governments from abridging core constitutional liberties and equal legal treatment',
          'They applied only to federal territories and never to existing states',
          'They replaced the Bill of Rights with common-law customs',
        ],
        answer: 1,
        hint: 'Originally, the 1791 Bill of Rights restrained only the federal government—not state legislatures.',
        explanation: 'By declaring "No State shall..." deny due process or equal protection, the 14th Amendment created the constitutional foundation for selective incorporation of the Bill of Rights against states and for landmark rulings like Brown v. Board of Education (1954).',
      },
      {
        type: 'sim',
        prompt: 'Under Article V of the U.S. Constitution, the standard path to pass a constitutional amendment (used for the 13th, 14th, 15th, and 19th Amendments) requires a two-thirds vote in the House (290 of 435), a two-thirds vote in the Senate (67 of 100), and ratification by three-fourths of the states (38 of 50 today). Adjust the votes to clear all three supermajority hurdles.',
        goalText: 'Meet Article V thresholds: House >= 290, Senate >= 67, and Ratifying States >= 38.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'houseMargin', label: 'House Margin over 2/3 (290)', unit: 'votes', decimals: 0, bias: -290, weights: { house: 1 }, gaugeMax: 145 },
            { id: 'senateMargin', label: 'Senate Margin over 2/3 (67)', unit: 'votes', decimals: 0, bias: -67, weights: { senate: 1 }, gaugeMax: 33 },
            { id: 'stateMargin', label: 'States Margin over 3/4 (38)', unit: 'states', decimals: 0, bias: -38, weights: { states: 1 }, gaugeMax: 12 },
          ],
        },
        controls: [
          { id: 'house', label: 'U.S. House "Yes" Votes (of 435)', min: 218, max: 435, step: 1, initial: 240 },
          { id: 'senate', label: 'U.S. Senate "Yes" Votes (of 100)', min: 51, max: 100, step: 1, initial: 55 },
          { id: 'states', label: 'Ratifying States (of 50)', min: 26, max: 50, step: 1, initial: 30 },
        ],
        check: {
          houseMargin: { min: 0 },
          senateMargin: { min: 0 },
          stateMargin: { min: 0 },
        },
        solution: { house: 290, senate: 67, states: 38 },
        hint: 'Simple majorities (240 House, 55 Senate, 30 states) pass ordinary bills, not amendments. Push every chamber and state ratification count to zero margin or above.',
        explanation: 'Article V intentionally sets a high consensus bar—290 in the House, 67 in the Senate, and 38 states—so constitutional changes command broad national agreement across regions and generations.',
      },
    ],
  },
  {
    courseId: 'english-8',
    session: 4,
    title: 'Nevada Statehood (1864), the Nevada Constitution & Civil Rights',
    skill: 'Explain Nevada\'s 1864 Civil War statehood, its constitutional structure, and its direct-democracy tools of initiative, referendum, and recall.',
    brief: 'Nevada entered the Union on October 31, 1864—earning its "Battle Born" motto during the Civil War. To reach President Abraham Lincoln before the November election, territorial officials wired the entire text of the newly drafted Nevada Constitution by telegraph from Carson City to Washington, D.C., at a cost of more than $3,400. Unlike the U.S. Constitution, Nevada\'s charter establishes a plural executive (six separately elected statewide officers), a biennial Legislature, and Progressive-era direct-democracy powers letting voters propose laws, review statutes, and recall public officials.',
    source: 'Nevada State Library & Archives, Constitution of the State of Nevada (1864); Nevada Legislature, Direct Democracy Guide; National Archives, Proclamation 119 (Oct. 31, 1864).',
    steps: [
      {
        type: 'quiz',
        prompt: 'Why did Nevada territorial leaders spend over $3,400 in October 1864 to transmit the entire Nevada Constitution to Washington, D.C., by telegraph?',
        choices: [
          'Federal law forbade sending paper documents across the Sierra Nevada',
          'So President Lincoln could verify the constitution and proclaim Nevada a state in time to participate in the 1864 election and help ratify the 13th Amendment',
          'Because Carson City had no printing press until 1890',
          'To negotiate a separate peace treaty with the Confederacy',
        ],
        answer: 1,
        hint: 'Remember Nevada\'s motto "Battle Born" and the timing just eight days before the November 1864 presidential election.',
        explanation: 'Overland mail risked arriving too late. Sending the full constitution—at the time the longest telegraph dispatch in U.S. history—allowed Lincoln to sign Proclamation 119 on October 31, 1864, bringing Nevada into the Union during the Civil War.',
      },
      {
        type: 'sort',
        prompt: 'During the early 1900s, Nevada added three direct-democracy powers to Article 19 and Article 2 of its state constitution. Sort each voter action into Initiative, Referendum, or Recall.',
        buckets: [
          { id: 'init', label: 'Initiative' },
          { id: 'ref', label: 'Referendum' },
          { id: 'rec', label: 'Recall' },
        ],
        items: [
          { id: 'i1', text: 'Citizens gather petition signatures to place a brand-new statute on the statewide ballot', bucket: 'init' },
          { id: 'i2', text: 'Voters propose a constitutional amendment directly (requiring approval in two consecutive general elections)', bucket: 'init' },
          { id: 'rf1', text: 'Voters petition to approve or reject an existing law already passed by the Nevada Legislature', bucket: 'ref' },
          { id: 'rf2', text: 'Ballot measure that, if upheld by voters, locks a state statute against legislative repeal without another vote', bucket: 'ref' },
          { id: 'rc1', text: 'Citizens petition for a special election to remove a sitting public officer before their term ends', bucket: 'rec' },
          { id: 'rc2', text: 'Requires signatures equal to 25% of voters who cast ballots in the election that chose the official', bucket: 'rec' },
        ],
        hint: 'Initiative starts a new law or amendment; referendum reviews a law already enacted; recall targets an elected official in office.',
        explanation: 'Nevada\'s initiative (1912), referendum (1904), and recall (1912) powers give Nevadans direct constitutional tools that do not exist at the federal level—while requiring geographic signature balance across petition districts.',
      },
      {
        type: 'diagram',
        prompt: 'This civic map illustrates how the Nevada Constitution distributes state authority across three branches plus direct voter power. Match each numbered pin to its Nevada constitutional element.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Nevada constitutional map', fill: MUTED, fontSize: 11 },
            // Top Capitol dome: Biennial Legislature
            { tag: 'path', d: 'M152 64 Q180 28 208 64 Z', fill: '#1e3a5f', stroke: '#38bdf8', strokeWidth: 2 },
            { tag: 'rect', x: 142, y: 64, width: 76, height: 20, fill: PANEL, stroke: '#38bdf8', strokeWidth: 2 },
            // Left: Plural Executive (6 pillared bars)
            { tag: 'rect', x: 34, y: 96, width: 80, height: 48, rx: 6, fill: PANEL, stroke: '#fbbf24', strokeWidth: 2 },
            { tag: 'circle', cx: 52, cy: 112, r: 4, fill: '#fbbf24' },
            { tag: 'circle', cx: 74, cy: 112, r: 4, fill: '#fbbf24' },
            { tag: 'circle', cx: 96, cy: 112, r: 4, fill: '#fbbf24' },
            { tag: 'circle', cx: 52, cy: 130, r: 4, fill: '#fbbf24' },
            { tag: 'circle', cx: 74, cy: 130, r: 4, fill: '#fbbf24' },
            { tag: 'circle', cx: 96, cy: 130, r: 4, fill: '#fbbf24' },
            // Right: Judiciary scales
            { tag: 'rect', x: 246, y: 96, width: 80, height: 48, rx: 6, fill: PANEL, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'line', x1: 286, y1: 104, x2: 286, y2: 136, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'line', x1: 262, y1: 112, x2: 310, y2: 112, stroke: '#c084fc', strokeWidth: 2 },
            { tag: 'circle', cx: 264, cy: 126, r: 6, fill: 'none', stroke: '#c084fc', strokeWidth: 1.5 },
            { tag: 'circle', cx: 308, cy: 126, r: 6, fill: 'none', stroke: '#c084fc', strokeWidth: 1.5 },
            // Bottom: Ballot box (Voters / Direct Democracy)
            { tag: 'rect', x: 134, y: 150, width: 92, height: 42, rx: 6, fill: '#14452f', stroke: '#34d399', strokeWidth: 2 },
            { tag: 'line', x1: 162, y1: 160, x2: 198, y2: 160, stroke: '#34d399', strokeWidth: 3 },
            // Connecting arrows
            { tag: 'line', x1: 142, y1: 74, x2: 114, y2: 100, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 218, y1: 74, x2: 246, y2: 100, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 180, y1: 84, x2: 180, y2: 150, stroke: '#34d399', strokeWidth: 1.5, strokeDasharray: '4 3' },
            { tag: 'text', x: 180, y: 212, text: 'Carson City branches & voter sovereignty', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'leg', label: 'Biennial Nevada Legislature (120-day odd-year sessions)', x: 180, y: 60 },
          { id: 'exec', label: 'Plural Executive (6 separately elected officers)', x: 74, y: 120 },
          { id: 'court', label: 'Nevada Supreme Court & Court of Appeals', x: 286, y: 120 },
          { id: 'voters', label: 'Voters via Initiative, Referendum & Recall', x: 180, y: 172 },
        ],
        distractors: ['Lifetime Gubernatorial Cabinet', 'Federal Electoral College'],
        hint: 'Match the domed capitol at top, the six-dot executive box on the left, the balance scales on the right, and the slotted ballot box at the bottom.',
        explanation: 'Nevada\'s 1864 Constitution splits executive authority among six independently elected statewide officers (Governor, Lt. Governor, Secretary of State, Treasurer, Controller, Attorney General), convenes a biennial 120-day Legislature, maintains an elected judiciary, and empowers voters directly through Article 19.',
      },
    ],
  },
]);
