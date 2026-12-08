// Course journalism-6 "JOUR 402 · Media Law, Ethics & Public Records" (Journalism, Silver Core CO12).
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
    courseId: 'journalism-6',
    session: 1,
    title: 'First Amendment Doctrine & Prior Restraint',
    skill: 'Apply the presumption against prior restraint, distinguish strict from intermediate scrutiny, and identify narrow unprotected speech categories.',
    brief: 'Under U.S. First Amendment doctrine, government blocking speech before publication—prior restraint—carries a heavy presumption against constitutionality, established in Near v. Minnesota (1931) and reaffirmed in New York Times Co. v. United States (the 1971 Pentagon Papers case). Content-based laws trigger strict scrutiny, while content-neutral time, place, and manner rules face intermediate scrutiny. Only narrow historic categories—such as Brandenburg incitement to imminent lawless action, true threats, and obscenity—fall outside constitutional protection.',
    source: 'Cornell LII Wex (First Amendment); U.S. Supreme Court: Near v. Minnesota (283 U.S. 697), NYT v. U.S. (403 U.S. 713), Brandenburg v. Ohio (395 U.S. 444).',
    steps: [
      {
        type: 'quiz',
        prompt: 'In New York Times Co. v. United States (1971), why did the Supreme Court refuse to block newspapers from publishing the classified Pentagon Papers?',
        choices: [
          'The First Amendment prohibits the government from ever classifying military documents',
          'Prior restraints bear a heavy presumption against constitutionality, and the government failed to prove direct, immediate, and irreparable harm',
          'Newspapers are exempt from all federal statutes once a reporter receives a leaked file',
          'The documents had already been placed in the public domain by Congress',
        ],
        answer: 1,
        hint: 'Recall the extraordinarily high burden the government must meet to justify censorship before publication.',
        explanation: 'Building on Near v. Minnesota, the Court held that any system of prior restraint arrives in court bearing a heavy presumption of unconstitutionality. Generalized national-security embarrassment could not overcome that bar without proof of direct, immediate, and irreparable danger.',
      },
      {
        type: 'sort',
        prompt: 'Sort each expression into Protected Political/Public Speech or a Narrow Unprotected Category under First Amendment precedent.',
        buckets: [
          { id: 'prot', label: 'Protected First Amendment speech' },
          { id: 'unprot', label: 'Narrow unprotected category' },
        ],
        items: [
          { id: 'crit', text: 'Harsh newspaper editorial condemning a county commission budget', bucket: 'prot' },
          { id: 'leak', text: 'Publishing a lawfully obtained historical policy study of public concern', bucket: 'prot' },
          { id: 'flag', text: 'Symbolic protest such as wearing protest armbands or burning a flag', bucket: 'prot' },
          { id: 'incite', text: 'Directing an angry crowd to attack a building right now (imminent lawless action)', bucket: 'unprot' },
          { id: 'threat', text: 'Sending a serious, targeted true threat of bodily violence to an official', bucket: 'unprot' },
          { id: 'fraud', text: 'Knowingly false commercial claims made to defraud consumers', bucket: 'unprot' },
        ],
        hint: 'Political criticism and symbolic dissent stay protected even when unpopular; imminent incitement, true threats, and commercial fraud fall outside protection.',
        explanation: 'The First Amendment shields vigorous political criticism, symbolic protest, and truthful reporting on public matters. Narrow exceptions—Brandenburg imminent incitement, true threats, and deliberate fraud—remain punishable.',
      },
      {
        type: 'diagram',
        prompt: 'This judicial-review map shows how courts evaluate government restrictions on speech. Match each numbered pin to its constitutional standard.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 18, text: 'First Amendment Judicial Review', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Entry node left
            { tag: 'rect', x: 14, y: 92, width: 84, height: 44, rx: 6, fill: PANEL, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 56, y: 118, text: 'State Rule', fill: AMBER, fontSize: 11, fontWeight: 'bold', textAnchor: 'middle' },
            // Branches
            { tag: 'line', x1: 98, y1: 102, x2: 132, y2: 56, stroke: ROSE, strokeWidth: 2 },
            { tag: 'line', x1: 98, y1: 114, x2: 132, y2: 114, stroke: CYAN, strokeWidth: 2 },
            { tag: 'line', x1: 98, y1: 126, x2: 132, y2: 172, stroke: MINT, strokeWidth: 2 },
            // Top box: Prior Restraint
            { tag: 'rect', x: 134, y: 34, width: 204, height: 42, rx: 6, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 144, y: 59, text: 'Blocks publication first', fill: ROSE, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            // Middle box: Content-based
            { tag: 'rect', x: 134, y: 93, width: 204, height: 42, rx: 6, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 144, y: 118, text: 'Targets message/topic', fill: CYAN, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            // Bottom box: Content-neutral
            { tag: 'rect', x: 134, y: 152, width: 204, height: 42, rx: 6, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 144, y: 177, text: 'Time / place / manner', fill: MINT, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            pin(56, 60),
            pin(316, 55),
            pin(316, 114),
            pin(316, 173),
          ],
        },
        hotspots: [
          { id: 'state', x: 56, y: 60, label: 'State action threshold (government actor)' },
          { id: 'prior', x: 316, y: 55, label: 'Prior restraint (heaviest presumption against)' },
          { id: 'strict', x: 316, y: 114, label: 'Strict scrutiny (compelling & narrowly tailored)' },
          { id: 'inter', x: 316, y: 173, label: 'Intermediate scrutiny (content-neutral TPM)' },
        ],
        distractors: ['Private employer editorial choice', 'Automatic fair-use safe harbor'],
        hint: 'First check whether a government actor is regulating speech; then match pre-publication censorship, topic-based rules, and neutral time/place/manner rules to their scrutiny tiers.',
        explanation: 'First Amendment limits apply to government action (not private editors). Courts apply the heaviest presumption against prior restraints, strict scrutiny to content-based laws, and intermediate scrutiny to content-neutral time, place, and manner regulations.',
      },
    ],
  },
  {
    courseId: 'journalism-6',
    session: 2,
    title: 'Defamation Defenses & Privacy Torts',
    skill: 'Apply substantial truth, fair report privilege, and pure opinion defenses in defamation law, and distinguish the four classic privacy torts.',
    brief: 'Even when an article harms a reputation, core legal defenses shield responsible journalism: substantial truth is a complete defense; pure opinion and rhetorical hyperbole that imply no provably false fact are protected; and the fair report privilege shields fair, accurate accounts of official government proceedings and public records. Separately, newsrooms must guard against four privacy torts: intrusion upon seclusion during newsgathering, publication of private facts, false light, and commercial appropriation of likeness.',
    source: 'Reporters Committee for Freedom of the Press (RCFP), First Amendment Handbook (Libel & Privacy); Cornell LII Wex (Defamation & Privacy Torts).',
    steps: [
      {
        type: 'quiz',
        prompt: 'A reporter accurately summarizes bribery allegations read aloud on the record during an open city council ethics hearing and clearly attributes them to the hearing. Which defense shields the newsroom even if the accusation is later dropped?',
        choices: [
          'Commercial appropriation waiver',
          'The fair report privilege for accurate coverage of official public proceedings',
          'Copyright fair use under 17 U.S.C. 107',
          'The intrusion upon seclusion exception',
        ],
        answer: 1,
        hint: 'Name the specific defamation privilege designed so journalists can report what happens inside public government meetings and courtrooms.',
        explanation: 'The fair report privilege protects fair and accurate summaries of official government proceedings and public records when properly attributed, allowing the press to inform citizens about official actions without independently proving every allegation made on the record.',
      },
      {
        type: 'sort',
        prompt: 'Classify each newsroom legal dispute into the matching Privacy Tort category.',
        buckets: [
          { id: 'intrusion', label: 'Intrusion upon seclusion' },
          { id: 'publicity', label: 'Private facts or False light' },
          { id: 'approp', label: 'Commercial appropriation' },
        ],
        items: [
          { id: 'bug', text: 'Planting a hidden microphone inside a locked private home without consent', bucket: 'intrusion' },
          { id: 'hack', text: 'Logging into a source private email account using a stolen password', bucket: 'intrusion' },
          { id: 'med', text: 'Publishing intimate, non-newsworthy medical records of a private citizen', bucket: 'publicity' },
          { id: 'photo', text: 'Illustrating a tax-fraud story with an unrelated passerby photo implying guilt', bucket: 'publicity' },
          { id: 'billb', text: 'Placing a local athlete portrait on a paid billboard ad without permission', bucket: 'approp' },
          { id: 'merch', text: 'Selling branded mugs using a student name and photo for commercial profit', bucket: 'approp' },
        ],
        hint: 'Intrusion happens during illegal or invasive gathering (even before publication); private facts and false light stem from offending or misleading publication; appropriation exploits identity for trade or ads.',
        explanation: 'Intrusion penalizes invading a zone of reasonable privacy while gathering news, regardless of whether anything is published. Private facts and false light govern invasive or misleading portrayals, while appropriation requires unauthorized commercial exploitation.',
      },
      {
        type: 'diagram',
        prompt: 'Follow this pre-publication defamation review checklist from top to bottom. Label the four marked defense checkpoints.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 180, y: 18, text: 'Defamation Defense Gatekeeping Flow', fill: MUTED, fontSize: 12, textAnchor: 'middle' },
            // Box 1: Opinion vs Fact
            { tag: 'rect', x: 24, y: 30, width: 312, height: 34, rx: 5, fill: PANEL, stroke: CYAN, strokeWidth: 2 },
            { tag: 'text', x: 36, y: 51, text: '1. Provably false fact vs hyperbole?', fill: CYAN, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            // Box 2: Substantial Truth
            { tag: 'rect', x: 24, y: 78, width: 312, height: 34, rx: 5, fill: PANEL, stroke: MINT, strokeWidth: 2 },
            { tag: 'text', x: 36, y: 99, text: '2. Core sting verified accurate?', fill: MINT, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            // Box 3: Fair Report Privilege
            { tag: 'rect', x: 24, y: 126, width: 312, height: 34, rx: 5, fill: DARK, stroke: AMBER, strokeWidth: 2 },
            { tag: 'text', x: 36, y: 147, text: '3. Accurate account of official record?', fill: AMBER, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            // Box 4: Fault & Harm check
            { tag: 'rect', x: 24, y: 174, width: 312, height: 34, rx: 5, fill: DARK, stroke: ROSE, strokeWidth: 2 },
            { tag: 'text', x: 36, y: 195, text: '4. No privilege -> assess fault/harm', fill: ROSE, fontSize: 10, fontWeight: 'bold', textAnchor: 'start' },
            // Connecting vertical ticks
            { tag: 'line', x1: 180, y1: 64, x2: 180, y2: 78, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 180, y1: 112, x2: 180, y2: 126, stroke: MUTED, strokeWidth: 1.5 },
            { tag: 'line', x1: 180, y1: 160, x2: 180, y2: 174, stroke: MUTED, strokeWidth: 1.5 },
            pin(314, 47),
            pin(314, 95),
            pin(314, 143),
            pin(314, 191),
          ],
        },
        hotspots: [
          { id: 'opin', x: 314, y: 47, label: 'Pure opinion / rhetorical hyperbole defense' },
          { id: 'truth', x: 314, y: 95, label: 'Substantial truth (complete defense)' },
          { id: 'fair', x: 314, y: 143, label: 'Fair report privilege (official proceeding)' },
          { id: 'fault', x: 314, y: 191, label: 'Remaining liability & fault risk review' },
        ],
        distractors: ['Prior restraint injunction', 'Creative Commons attribution'],
        hint: 'Read the four sequential legal questions from top to bottom: fact vs opinion, core accuracy, official-record privilege, and residual fault risk.',
        explanation: 'Editors clear copy in layers: pure opinion without implied false facts cannot be defamatory; substantial truth defeats libel completely; fair report privilege covers accurate summaries of official proceedings; anything left requires strict fault and verification review.',
      },
    ],
  },
  {
    courseId: 'journalism-6',
    session: 3,
    title: 'Nevada Open Meeting Law, Public Records & Reporter Shield Laws',
    skill: 'Apply Nevada statutory deadlines under NRS 241 and NRS 239 and explain the scope of Nevada news media shield protection under NRS 49.275.',
    brief: 'Nevada journalists rely on three cornerstone state statutes. The Nevada Open Meeting Law (NRS Chapter 241) requires public bodies to post agendas at least 3 working days ahead and deliberate in public, barring secret serial quorums. The Nevada Public Records Act (NRS Chapter 239) requires agencies to respond within 5 business days and caps copy fees at actual cost. Finally, Nevada news shield law (NRS 49.275) provides one of the nation strongest statutory privileges protecting journalists from compelled disclosure of confidential sources and published or unpublished information.',
    source: 'Nevada Revised Statutes, Ch. 239 (Public Records), Ch. 241 (Open Meetings), and NRS 49.275 (News Media Privilege); RCFP Open Government Guide: Nevada.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Under Nevada Public Records Act (NRS 239.0107), how many business days does a state or local agency have after receiving a records request to provide the record, cite a statutory confidentiality exemption, or give written notice of when it will be available?',
        choices: ['2 business days', '5 business days', '15 calendar days', '30 business days'],
        answer: 1,
        hint: 'Remember the standard one-workweek statutory deadline built into NRS 239.0107.',
        explanation: 'NRS 239.0107 requires the agency to respond no later than the end of the fifth business day after receiving a request—either supplying the record, denying it with specific legal citation, or notifying the requester in writing of the earliest date it will be ready.',
      },
      {
        type: 'sort',
        prompt: 'Match each Nevada statutory rule to NRS 241 (Open Meeting Law), NRS 239 (Public Records Act), or NRS 49.275 (Reporter Shield).',
        buckets: [
          { id: 'nrs241', label: 'NRS 241 (Open Meetings)' },
          { id: 'nrs239', label: 'NRS 239 (Public Records)' },
          { id: 'nrs49', label: 'NRS 49.275 (News Shield)' },
        ],
        items: [
          { id: 'ag3', text: 'Public bodies must post written notice and agenda at least 3 working days before meeting', bucket: 'nrs241' },
          { id: 'walkq', text: 'Forbids serial electronic messages among a quorum to deliberate outside public view', bucket: 'nrs241' },
          { id: 'resp5', text: 'Requires an agency response within 5 business days of receiving a records request', bucket: 'nrs239' },
          { id: 'cost', text: 'Limits reproduction fees to the actual cost of providing the copies', bucket: 'nrs239' },
          { id: 'src', text: 'Protects journalists from being forced to reveal confidential sources in court', bucket: 'nrs49' },
          { id: 'unpub', text: 'Shields both published material and unpublished notes, recordings, or outtakes', bucket: 'nrs49' },
        ],
        hint: 'Separate rules about meetings/agendas (NRS 241), document access/fees (NRS 239), and reporter testimonial privilege (NRS 49.275).',
        explanation: 'NRS 241 governs public notice and open deliberation; NRS 239 governs timely access to public records at actual cost; and NRS 49.275 shields Nevada journalists against compelled disclosure of sources and newsgathering materials.',
      },
      {
        type: 'sim',
        prompt: 'Audit a county clerk compliance checklist under Nevada law: NRS 241.020 requires at least 3 working days of agenda notice; NRS 239.0107 requires a public-records response within 5 business days; and NRS 239.052 caps copy fees at actual cost (10 cents/page here). Bring all three settings into legal compliance.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'agendaMargin', label: 'NRS 241 Notice Margin (days above 3-day floor)', bias: -3, weights: { agendaDays: 1 }, unit: 'days', decimals: 0 },
            { id: 'replySlack', label: 'NRS 239 Response Slack (5 days minus reply)', bias: 5, weights: { replyDays: -1 }, unit: 'days', decimals: 0 },
            { id: 'feeExcess', label: 'Copy Fee Above 10c Actual Cost', bias: -10, weights: { copyCents: 1 }, unit: 'c', decimals: 0 },
          ],
        },
        goalText: 'Make Notice Margin >= 0 days, Response Slack >= 0 days, and Fee Above Actual Cost <= 0c.',
        controls: [
          { id: 'agendaDays', label: 'Agenda Lead Time (working days)', min: 0, max: 7, step: 1, initial: 1 },
          { id: 'replyDays', label: 'Records Reply Time (business days)', min: 1, max: 14, step: 1, initial: 9 },
          { id: 'copyCents', label: 'Copy Fee Charged (cents/page)', min: 0, max: 100, step: 5, initial: 50 },
        ],
        check: { agendaMargin: { min: 0 }, replySlack: { min: 0 }, feeExcess: { max: 0 } },
        solution: { agendaDays: 3, replyDays: 5, copyCents: 10 },
        hint: 'Raise agenda lead time to at least 3 working days, cut records reply time to 5 business days or fewer, and lower the copy fee to 10 cents or less.',
        explanation: 'Posting at least 3 working days early obeys NRS 241.020, responding within 5 business days obeys NRS 239.0107, and charging no more than the 10-cent actual cost obeys NRS 239.052.',
      },
    ],
  },
  {
    courseId: 'journalism-6',
    session: 4,
    title: 'Copyright, Creative Commons & Newsroom AI Standards',
    skill: 'Evaluate the four fair-use factors, select compliant Creative Commons licenses, and allocate pre-publication verification and AI-disclosure safeguards.',
    brief: 'Copyright protects original expression fixed in a tangible medium, not raw facts or ideas. Under 17 U.S.C. 107, fair use weighs four factors: purpose and transformative character, nature of the original work, amount and substantiality used, and market effect. Creative Commons licenses spell out upfront reuse terms—attribution (BY), non-commercial (NC), share-alike (SA), and no-derivatives (ND). Modern newsroom AI policies add clear ethical rules: human verification of every fact, transparent disclosure of AI assistance, and prompt, visible corrections.',
    source: 'U.S. Copyright Act, 17 U.S.C. 107 (Fair Use); Creative Commons License Suite (CC 4.0); AP & SPJ Newsroom Standards on Corrections and AI.',
    steps: [
      {
        type: 'quiz',
        prompt: 'Under the four fair-use factors of 17 U.S.C. 107, which scenario makes the strongest fair-use claim for a commercial newsroom?',
        choices: [
          'Reposting a competitor entire paywalled investigative feature verbatim with a link at the bottom',
          'Quoting two brief paragraphs of a corporate report to critique its methodology without replacing demand for the original report',
          'Publishing an entire unpublished memoir chapter before its launch date to scoop the publisher',
          'Using a copyrighted stock photo without credit because the newsroom is reporting on local weather',
        ],
        answer: 1,
        hint: 'Weigh all four factors together: transformative critical purpose, limited excerpt, published factual nature, and zero market substitution.',
        explanation: 'Quoting a brief, targeted excerpt for critical commentary is transformative, uses no more than necessary, and does not substitute for the original market—aligning cleanly with all four 17 U.S.C. 107 factors.',
      },
      {
        type: 'sort',
        prompt: 'A commercial newspaper wants to crop and publish a photo alongside an article. Sort each Creative Commons tool by whether it permits commercial cropped reuse or blocks commercial use / edits.',
        buckets: [
          { id: 'ok', label: 'Commercial & Cropped Reuse OK' },
          { id: 'block', label: 'Blocks Commercial Use or Edits' },
        ],
        items: [
          { id: 'cc0', text: 'CC0 1.0 (Public Domain Dedication — no conditions)', bucket: 'ok' },
          { id: 'ccby', text: 'CC BY 4.0 (allows commercial use and edits with attribution)', bucket: 'ok' },
          { id: 'ccbysa', text: 'CC BY-SA 4.0 (allows commercial edits if adapted work shares alike)', bucket: 'ok' },
          { id: 'ccnc', text: 'CC BY-NC 4.0 (non-commercial reuse only)', bucket: 'block' },
          { id: 'ccnd', text: 'CC BY-ND 4.0 (no derivatives — cropping or modifying is barred)', bucket: 'block' },
          { id: 'ccncsa', text: 'CC BY-NC-SA 4.0 (non-commercial reuse only)', bucket: 'block' },
        ],
        hint: 'Watch for NC (NonCommercial) and ND (NoDerivatives): either clause blocks a commercial newsroom from cropping and publishing the photo without separate permission.',
        explanation: 'CC0, CC BY, and CC BY-SA allow commercial publication and derivative crops (with credit, and share-alike for SA). Any NC license bars commercial newsrooms, and ND forbids cropping or altering the image.',
      },
      {
        type: 'sim',
        prompt: 'Your investigative desk has 100 minutes before deadline to finalize a data-assisted story that used an AI transcription tool. Newsroom standards require allocating all 100 minutes with at least 40% for Fact Verification, at least 25% for Copyright & Legal Clearance, and at least 20% for AI Audit, Disclosure & Corrections Readiness.',
        formula: 'budget',
        params: {
          totalBudget: 100,
          unit: 'min',
          categories: [
            { id: 'fact', label: 'Fact Verification' },
            { id: 'rights', label: 'Copyright & Legal' },
            { id: 'aiAudit', label: 'AI Audit & Disclosure' },
            { id: 'polish', label: 'Headline & Layout' },
          ],
        },
        goalText: 'Allocate all 100 min (Remaining = 0) with Fact >= 40%, Legal >= 25%, and AI Audit >= 20%.',
        controls: [
          { id: 'fact', label: 'Fact Verification (min)', min: 0, max: 100, step: 5, initial: 20 },
          { id: 'rights', label: 'Copyright & Legal Clearance (min)', min: 0, max: 100, step: 5, initial: 15 },
          { id: 'aiAudit', label: 'AI Audit & Disclosure (min)', min: 0, max: 100, step: 5, initial: 5 },
          { id: 'polish', label: 'Headline & Layout Polish (min)', min: 0, max: 100, step: 5, initial: 40 },
        ],
        check: {
          remaining: { min: 0, max: 0 },
          pct_fact: { min: 40 },
          pct_rights: { min: 25 },
          pct_aiAudit: { min: 20 },
        },
        solution: { fact: 45, rights: 25, aiAudit: 20, polish: 10 },
        hint: 'Trim Headline & Layout time so you can raise Fact Verification to at least 40 min, Legal to at least 25 min, and AI Audit to at least 20 min while totaling 100 min.',
        explanation: 'Prioritizing human fact verification (45 min), copyright/legal clearance (25 min), and checking AI transcripts against raw audio with clear reader disclosure (20 min) protects accuracy and public trust without exceeding the 100-minute deadline.',
      },
    ],
  },
]);
