// journalism-5 · JOUR 107 Visual & Digital Media Storytelling (Reynolds School of Journalism, Silver Core CO7)
// Four visual journalism, data-literacy, and accessible design mini-lessons. Validated by server/year/lessons/validate.js.

const BG = '#0b1829';
const PANEL = '#13263d';
const INK = '#e2e8f0';
const MUTED = '#94a3b8';

export default Object.freeze([
  {
    courseId: 'journalism-5',
    session: 1,
    title: 'Photographic Composition & Visual Framing',
    skill: 'Direct viewer attention intentionally using rule of thirds, leading lines, foreground framing, and depth of field.',
    brief: 'Strong visual storytelling guides the viewer\'s eye straight to the decisive subject without visual clutter. Photojournalists use the rule of thirds to place key subjects at dynamic off-center intersections, leading lines such as roads or railings to pull gaze across the frame, foreground elements to create depth, and controlled aperture settings to separate a sharp subject from a soft background—or keep an entire scene crisply in focus.',
    source: 'Associated Press Visual Journalism Guide; Open Educational Resource, Digital Foundations & Visual Composition (CC BY); National Press Photographers Association (NPPA) Visual Training.',
    steps: [
      {
        type: 'diagram',
        prompt: 'This camera viewfinder shows a photojournalist framing a runner along a desert road at dusk. Match each numbered pin to the compositional device it illustrates.',
        svg: {
          viewBox: '0 0 360 220',
          shapes: [
            { tag: 'rect', x: 0, y: 0, width: 360, height: 220, fill: BG },
            { tag: 'text', x: 12, y: 16, text: 'Viewfinder composition', fill: MUTED, fontSize: 11 },
            // Viewfinder outer frame
            { tag: 'rect', x: 28, y: 28, width: 304, height: 168, fill: '#102136', stroke: '#475569', strokeWidth: 2 },
            // Horizon & hills
            { tag: 'polygon', points: '28,132 118,98 205,126 332,102 332,196 28,196', fill: '#182f47' },
            // Rule-of-thirds grid lines (129.3, 230.7; 84, 140)
            { tag: 'line', x1: 129, y1: 28, x2: 129, y2: 196, stroke: '#64748b', strokeWidth: 1, strokeDasharray: '4 4' },
            { tag: 'line', x1: 231, y1: 28, x2: 231, y2: 196, stroke: '#64748b', strokeWidth: 1, strokeDasharray: '4 4' },
            { tag: 'line', x1: 28, y1: 84, x2: 332, y2: 84, stroke: '#64748b', strokeWidth: 1, strokeDasharray: '4 4' },
            { tag: 'line', x1: 28, y1: 140, x2: 332, y2: 140, stroke: '#64748b', strokeWidth: 1, strokeDasharray: '4 4' },
            // Leading lines (converging road from bottom-left to subject intersection)
            { tag: 'line', x1: 42, y1: 196, x2: 222, y2: 114, stroke: '#38bdf8', strokeWidth: 3 },
            { tag: 'line', x1: 136, y1: 196, x2: 240, y2: 114, stroke: '#38bdf8', strokeWidth: 3 },
            // Foreground framing arch (dark tree branch / archway upper-left)
            { tag: 'path', d: 'M28 28 L92 28 Q56 64 56 120 L28 120 Z', fill: '#08111e', stroke: '#34d399', strokeWidth: 2 },
            // Subject silhouette at upper-right power point (231, 84)
            { tag: 'circle', cx: 231, cy: 84, r: 9, fill: '#fbbf24' },
            { tag: 'line', x1: 231, y1: 93, x2: 231, y2: 114, stroke: '#fbbf24', strokeWidth: 4 },
            { tag: 'text', x: 180, y: 212, text: '35mm composition grid', fill: MUTED, fontSize: 10, textAnchor: 'middle' },
          ],
        },
        hotspots: [
          { id: 'thirds', label: 'Rule-of-thirds power point (focal subject)', x: 231, y: 84 },
          { id: 'leading', label: 'Leading lines pulling gaze toward subject', x: 118, y: 162 },
          { id: 'frame', label: 'Foreground framing element adding depth', x: 52, y: 74 },
          { id: 'space', label: 'Clean negative space reducing clutter', x: 160, y: 54 },
        ],
        distractors: ['Lens distortion vignette', 'Shutter motion blur'],
        hint: 'Look at the bright subject sitting on the dashed grid crossing, the converging blue road edges, the dark foreground border at left, and the open sky above.',
        explanation: 'Placing the subject at a rule-of-thirds intersection creates visual tension, converging road lines pull the viewer\'s gaze straight there, the foreground edge adds layered depth, and open sky gives the frame breathing room.',
      },
      {
        type: 'sort',
        prompt: 'Sort each framing decision by whether it strengthens focal hierarchy or creates distracting visual clutter.',
        buckets: [
          { id: 'strong', label: 'Strengthens focal hierarchy' },
          { id: 'clutter', label: 'Creates visual clutter' },
        ],
        items: [
          { id: 's1', text: 'Stepping two paces left so a bright streetlamp no longer juts out behind the interviewee\'s head', bucket: 'strong' },
          { id: 's2', text: 'Leaving "looking room" on the side of the frame toward which a speaker faces', bucket: 'strong' },
          { id: 's3', text: 'Cropping tighter to emphasize expressive hands and remove empty parking lot edges', bucket: 'strong' },
          { id: 'c1', text: 'Centering a distant subject amid bright neon signs and passing pedestrians', bucket: 'clutter' },
          { id: 'c2', text: 'Slicing off a subject\'s ankles right at the bottom border of the frame', bucket: 'clutter' },
          { id: 'c3', text: 'Tilting a busy horizon slightly so buildings appear to slide sideways without reason', bucket: 'clutter' },
        ],
        hint: 'Ask whether the choice simplifies the background and clarifies the subject or competes with the main story.',
        explanation: 'Watch the edges and background of the viewfinder as carefully as the subject. Eliminating merging poles, awkward limb crops, and busy backgrounds makes journalistic images instantly readable.',
      },
      {
        type: 'quiz',
        prompt: 'A photojournalist wants to isolate a single violinist\'s face during a crowded rehearsal by softly blurring the musicians behind her. Which camera setting best achieves that shallow depth of field?',
        choices: [
          'A narrow aperture such as f/16 with a wide-angle lens',
          'A wide aperture such as f/2.0 while focusing sharply on the violinist\'s eyes',
          'Raising ISO to 6400 while keeping the aperture closed at f/11',
          'Converting the photograph to black and white in post-processing',
        ],
        answer: 1,
        hint: 'Remember the inverse numbering of f-stops: smaller f-numbers mean a wider lens opening and shallower zone of sharp focus.',
        explanation: 'A wide aperture like f/2.0 lets in more light and narrows the plane of sharp focus, isolating the subject against a creamy blurred background. Narrow apertures like f/16 maximize depth of field for sweeping scenes.',
      },
    ],
  },
  {
    courseId: 'journalism-5',
    session: 2,
    title: 'Photojournalism Ethics, Captions & Visual Truth',
    skill: 'Apply the NPPA Code of Ethics to shooting and editing decisions and write complete AP-style journalistic captions.',
    brief: 'News photographs earn public trust because viewers believe the moment actually happened as shown. The National Press Photographers Association (NPPA) Code of Ethics forbids staging news events, directing subjects to reenact breaking moments, or digitally adding or removing objects—permitting only minor global exposure, color-balance, and cropping adjustments akin to a traditional darkroom. Accurate AP-style captions anchor visual truth by naming WHO, WHAT, WHEN, WHERE, and WHY, using present tense for the visible action and past tense for context.',
    source: 'National Press Photographers Association, NPPA Code of Ethics (nppa.org); Associated Press Stylebook, Photo Captions Guide; Poynter Institute, Visual Journalism Ethics.',
    steps: [
      {
        type: 'quiz',
        prompt: 'After photographing a city council hearing, you notice a bright green soda can sitting on the table in front of the mayor. Under the NPPA Code of Ethics, how should you handle it in editing?',
        choices: [
          'Clone the soda can out digitally so the photograph looks cleaner',
          'Leave the scene unaltered—only make minor global exposure, contrast, or honest cropping adjustments that do not distort reality',
          'Blur only the soda can heavily and replace it with a notepad',
          'Remove the can as long as you do not tell your photo editor',
        ],
        answer: 1,
        hint: 'The NPPA standard draws a sharp ethical line against adding, moving, or erasing elements within a documentary frame.',
        explanation: 'Erasing even a "minor" object violates documentary integrity and destroys newsroom credibility if exposed. Photojournalists solve distractions by moving their feet before clicking the shutter, never by cloning reality afterward.',
      },
      {
        type: 'sort',
        prompt: 'Sort each photojournalism practice into Permitted Documentary Practice or NPPA Ethical Violation.',
        buckets: [
          { id: 'ok', label: 'Permitted documentary practice' },
          { id: 'bad', label: 'NPPA ethical violation' },
        ],
        items: [
          { id: 'o1', text: 'Applying modest global brightness and white-balance correction to match natural lighting', bucket: 'ok' },
          { id: 'o2', text: 'Clearly labeling a studio portrait as a "Photo Illustration" when conceptual staging is used', bucket: 'ok' },
          { id: 'o3', text: 'Waiting patiently for authentic emotion without instructing subjects how to pose', bucket: 'ok' },
          { id: 'b1', text: 'Asking firefighters to re-walk through a doorway carrying hoses for a better angle', bucket: 'bad' },
          { id: 'b2', text: 'Merging two separate frames into one composite image and running it as breaking news', bucket: 'bad' },
          { id: 'b3', text: 'Darkening a bystander\'s face selectively to imply guilt or drama', bucket: 'bad' },
        ],
        hint: 'Documentary journalism observes without staging or altering content; conceptual illustrations are ethical only when transparently labeled.',
        explanation: 'Global tonal adjustments and transparent illustration labels maintain honesty. Reenacting news, compositing separate moments, or selectively manipulating tone to change meaning all breach the NPPA Code of Ethics.',
      },
      {
        type: 'quiz',
        prompt: 'Which photo caption best follows Associated Press style (present tense for visible action, past tense for context, and complete WHO/WHAT/WHEN/WHERE/WHY)?',
        choices: [
          'Students protested tuition outside the building yesterday.',
          'Elena Park holds a banner outside Clark Administration in Reno on Oct. 14, 2025. Roughly 120 students rallied to urge regents to freeze fees next year.',
          'A cool shot of students protesting in Reno, Nevada! (Photo by Staff)',
          'Elena Park held a sign on Oct. 14 because fees are rising everywhere in college.',
        ],
        answer: 1,
        hint: 'Look for a named subject, present tense in the first sentence describing the visible moment, exact place and date, and a second past-tense sentence giving context.',
        explanation: 'AP captions describe the frozen moment in present tense ("holds"), specify exact date and location, identify subjects accurately, and add a second sentence in past tense ("rallied") explaining the broader why.',
      },
    ],
  },
  {
    courseId: 'journalism-5',
    session: 3,
    title: 'Data Visualization Literacy & Honest Charts',
    skill: 'Match quantitative stories to bar, line, or scatter charts and audit axes and geometry to prevent misleading distortion.',
    brief: 'Charts compress complex datasets into visual arguments, which means poor design choices can mislead readers faster than prose. Bar charts compare discrete categories by length and must start at a zero baseline so visual height matches numerical proportion; line charts track continuous trends over time; scatter plots reveal relationships between two numeric variables. Truncating a bar axis, inflating 2D bubble diameters instead of areas, or cramming too many ungrouped series turns journalism into visual exaggeration.',
    source: 'Alberto Cairo, How Charts Lie (W. W. Norton); OpenStax, Introductory Statistics (2023), Ch. 2 Descriptive Statistics; FlowingData & Data Journalism Handbook (CC BY-SA).',
    steps: [
      {
        type: 'sort',
        prompt: 'Match each reporting dataset to the chart type that communicates its structure most clearly.',
        buckets: [
          { id: 'bar', label: 'Bar chart' },
          { id: 'line', label: 'Line chart' },
          { id: 'scatter', label: 'Scatter plot' },
        ],
        items: [
          { id: 'b1', text: 'Comparing total library checkouts across five Nevada counties in 2025', bucket: 'bar' },
          { id: 'b2', text: 'Ranking municipal budget shares spent on transit, parks, housing, and fire', bucket: 'bar' },
          { id: 'l1', text: 'Tracking monthly snowpack depth in the Sierra Nevada from 1995 to 2025', bucket: 'line' },
          { id: 'l2', text: 'Showing hourly campus shuttle ridership across a 24-hour weekday', bucket: 'line' },
          { id: 's1', text: 'Testing whether median household rent correlates with commute time across 60 zip codes', bucket: 'scatter' },
          { id: 's2', text: 'Comparing per-student spending against graduation rates across 45 universities', bucket: 'scatter' },
        ],
        hint: 'Discrete categories fit bars, continuous time series fit lines, and paired numeric variables testing correlation fit scatter plots.',
        explanation: 'Choosing the chart form to fit the data type prevents false impressions—like connecting unrelated categories with a line or hiding bivariate outliers behind single averages.',
      },
      {
        type: 'quiz',
        prompt: 'A graphic compares campus graduation rates of 72% and 76%, but the designer starts the bar chart\'s vertical y-axis at 70% instead of 0%. What distortion occurs?',
        choices: [
          'The bars appear identical in height',
          'The 76% bar looks three times taller than the 72% bar even though the true relative increase is under 6%',
          'Readers cannot tell which year came first',
          'Truncating a bar chart\'s axis has no visual effect when numbers are labeled',
        ],
        answer: 1,
        hint: 'Compare the visual bar heights above 70: 76 - 70 = 6 units versus 72 - 70 = 2 units.',
        explanation: 'Readers judge bar charts pre-attentively by bar length. Starting at 70% turns a 4-percentage-point difference (72 vs. 76) into a 3-to-1 height ratio (2 vs. 6), violating proportional ink even if tiny number labels are printed.',
      },
      {
        type: 'sim',
        prompt: 'Audit a draft newsroom bar chart comparing four city housing budgets. Right now the y-axis starts at 50 (truncated), the chart squeezes 8 ungrouped color series into one frame, and text labels are tiny. Adjust baseline start, color series count, and label size to achieve 0 baseline distortion, visual clarity >= 80, and readability >= 80.',
        goalText: 'Reach Baseline Distortion = 0, Visual Clarity >= 80, and Label Readability >= 80.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'distortion', label: 'Baseline Distortion Score (0 = Honest)', unit: 'pts', decimals: 0, bias: 0, weights: { baseline: 2 }, gaugeMax: 100 },
            { id: 'clarity', label: 'Visual Clarity Score', unit: 'pts', decimals: 0, bias: 110, weights: { baseline: -0.5, series: -7, labelPx: 1 }, gaugeMax: 100 },
            { id: 'readability', label: 'Label Readability Score', unit: 'pts', decimals: 0, bias: 14, weights: { labelPx: 6, series: -2 }, gaugeMax: 100 },
          ],
        },
        controls: [
          { id: 'baseline', label: 'Bar Y-Axis Baseline Start', min: 0, max: 50, step: 10, initial: 50 },
          { id: 'series', label: 'Color Series Count', min: 1, max: 8, step: 1, initial: 8 },
          { id: 'labelPx', label: 'Axis & Data Label Size (px)', min: 8, max: 16, step: 1, initial: 9 },
        ],
        check: {
          distortion: { min: 0, max: 0 },
          clarity: { min: 80 },
          readability: { min: 80 },
        },
        solution: { baseline: 0, series: 4, labelPx: 14 },
        hint: 'First reset the bar baseline all the way to 0 to eliminate distortion. Then trim color series down to 4 or fewer and bump label size to at least 13–14 px.',
        explanation: 'Starting bars at 0 restores truthful proportionality, capping color series at 3–4 prevents rainbow clutter, and setting labels to 13–14 px ensures mobile readers can scan figures effortlessly.',
      },
    ],
  },
  {
    courseId: 'journalism-5',
    session: 4,
    title: 'Digital Accessibility & Mobile-First Story Design',
    skill: 'Design inclusive mobile-first journalism meeting WCAG 2.2 contrast ratios, descriptive alt text, and scannable typography.',
    brief: 'Most readers now encounter journalism first on small smartphone screens—and millions navigate the web with screen readers, low vision, color-vision deficiency, or bright outdoor glare. The W3C Web Content Accessibility Guidelines (WCAG 2.2 Level AA) require at least a 4.5:1 contrast ratio for normal body text (3:1 for large headings), meaningful alt text that conveys what an image communicates rather than its filename, and scannable mobile layouts with concise subheads, comfortable font size, and clear visual hierarchy.',
    source: 'W3C, Web Content Accessibility Guidelines (WCAG) 2.2 (2023), w3.org/TR/WCAG22; WebAIM, Alternative Text & Contrast Checker Guide; Reuters Institute Digital News Report.',
    steps: [
      {
        type: 'quiz',
        prompt: 'A campus news story includes a photo of a snowy quad with students walking to finals. Which HTML alt-text attribute best serves screen-reader users under WCAG 2.2?',
        choices: [
          'alt="IMG_4821.jpg"',
          'alt="Photo"',
          'alt="Students in heavy coats walk along snow-dusted brick paths across the campus quad toward the library before final exams."',
          'alt="Image of a picture showing students walking on a cold snowy winter morning day in northern Nevada"',
        ],
        answer: 2,
        hint: 'Good alt text conveys the concrete visual meaning concisely without wasting words on "image of" or unreadable camera filenames.',
        explanation: 'Screen readers already announce that an element is an image, so skipping "image of" and describing the meaningful scene concisely gives non-visual readers the same journalistic context as sighted readers.',
      },
      {
        type: 'sort',
        prompt: 'Sort each digital story design choice into Accessible Mobile-First Practice or Accessibility / Usability Barrier.',
        buckets: [
          { id: 'good', label: 'Accessible mobile-first practice' },
          { id: 'bad', label: 'Accessibility / usability barrier' },
        ],
        items: [
          { id: 'g1', text: 'Using semantic H1, H2, and H3 headings in order so readers and screen readers can skim', bucket: 'good' },
          { id: 'g2', text: 'Pairing color-coded chart lines with direct text labels or distinct dash patterns', bucket: 'good' },
          { id: 'g3', text: 'Adding synchronized closed captions and a clean transcript to every embedded video', bucket: 'good' },
          { id: 'b1', text: 'Setting light-gray body copy on a white card with a 2.4:1 contrast ratio', bucket: 'bad' },
          { id: 'b2', text: 'Writing generic "Click here" hyperlinks that give no clue where the link leads', bucket: 'bad' },
          { id: 'b3', text: 'Publishing a 600-word unbroken wall of 11px text with zero subheads on mobile', bucket: 'bad' },
        ],
        hint: 'Think of readers using screen readers, color-blind viewers, commuters watching muted video, and anyone reading on a phone in sunlight.',
        explanation: 'Accessibility and mobile usability reinforce each other: structured headings, descriptive link text, dual visual encodings (never color alone), high contrast, and video captions improve reading for everyone.',
      },
      {
        type: 'sim',
        prompt: 'Tune a mobile news article\'s stylesheet to meet W3C WCAG 2.2 Level AA and comfortable mobile readability. Adjust text contrast ratio, body font size, and line length (characters per line) so Contrast >= 4.5, Mobile Legibility >= 80, and Reading Comfort >= 80.',
        goalText: 'Meet WCAG AA Contrast >= 4.5:1, Mobile Legibility >= 80, and Reading Comfort >= 80.',
        formula: 'linear',
        params: {
          metrics: [
            { id: 'contrast', label: 'WCAG Text Contrast Ratio', unit: ':1', decimals: 1, bias: 0, weights: { contrast: 1 }, gaugeMax: 12 },
            { id: 'legibility', label: 'Mobile Legibility Score', unit: 'pts', decimals: 0, bias: 0, weights: { fontPx: 4, contrast: 3 }, gaugeMax: 100 },
            { id: 'comfort', label: 'Reading Measure Comfort', unit: 'pts', decimals: 0, bias: 145, weights: { lineChars: -1, fontPx: 0.5 }, gaugeMax: 100 },
          ],
        },
        controls: [
          { id: 'contrast', label: 'Text Contrast Ratio (:1)', min: 2.0, max: 12.0, step: 0.5, initial: 2.5 },
          { id: 'fontPx', label: 'Body Font Size (px)', min: 11, max: 22, step: 1, initial: 12 },
          { id: 'lineChars', label: 'Line Length (chars/line)', min: 35, max: 95, step: 5, initial: 90 },
        ],
        check: {
          contrast: { min: 4.5 },
          legibility: { min: 80 },
          comfort: { min: 80 },
        },
        solution: { contrast: 7.0, fontPx: 16, lineChars: 60 },
        hint: 'Raise contrast to at least 4.5:1 (7.0:1 reaches AAA), increase body text to 16 px or larger for smartphone viewing, and keep lines around 45–65 characters wide.',
        explanation: 'At 7.0:1 contrast, 16 px body text, and 60 characters per line, contrast passes WCAG AA and AAA, legibility hits 85, and line-measure comfort reaches 93—making stories effortless to scan on any device.',
      },
    ],
  },
]);
