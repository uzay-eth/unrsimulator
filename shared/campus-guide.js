// Campus Guide (docs/designs/campus-guide.md): the Quad greeter "Sage" and the scripted "Campus Guide" chat replies.
// Pure (no three.js, no DOM, no Node APIs): the server reads matchHelpIntent and the frame helpers, the client reads
// the greeter's place and the answer table. Both read the same wording, so the greeter and the chat reply cannot
// drift apart. Nothing here takes or returns player text except matchHelpIntent, which returns only a topic id.
import { quadFrame, quadOutline } from './quad-hub.js';

export const CG_PROTOCOL_V = 1;
export const CG_MSG = Object.freeze({ cfg: 'cg_cfg', reply: 'cg_reply' });
export const CG_SENDER = 'Campus Guide';
/** The greeter, in the Quad's own frame (shared/quad-hub.js): lx east, lz south of the arrival point; faceDeg 0 south. */
export const CG_GREETER = Object.freeze({ id: 'hub-guide', name: 'Sage', role: 'Campus Guide', lx: -2.9, lz: 14.4, faceDeg: 191 });
/** The same object under the name the design doc uses. */
export const CG_GREETER_LOCAL = CG_GREETER;
export const CG_GREETING = "Hi, I'm Sage, the Campus Guide. What do you need?";
/** Every topic a chat reply may carry. */
export const CG_TOPICS = Object.freeze(['first_class', 'fly', 'things', 'ask']);
/** Sage's three choices, in order. */
export const CG_GREETER_TOPICS = Object.freeze(['first_class', 'fly', 'things']);
export const CG_CHOICES = Object.freeze({ first_class: 'Where is my first class?', fly: 'How do I fly?', things: 'What is there to do here?' });
/** Every place key an answer may point at; the client resolves them to world points. */
export const CG_POINTER_KEYS = Object.freeze(['geology', 'broom_master', 'market', 'morrill', 'quad', 'greeter']);
export const CG_LIMITS = Object.freeze({
  topicWindowMs: 300_000, // the same topic at most once in 5 minutes, per account
  minGapMs: 10_000, // at least 10 s between two replies, per account
  perWindow: 6, // at most 6 replies ...
  windowMs: 1_800_000, // ... in 30 minutes, per account
  globalPerMin: 300, // server-wide replies a minute (a safety valve only)
  replyDelayMs: 700, // after the asker's own line
  newHoursDefault: 24, // accounts younger than this get replies (CAMPUS_GUIDE_NEW_HOURS)
  maxTextLen: 200, // longer lines are never matched
});

const TOPIC_SET = new Set(CG_TOPICS);
/** True for one of the four topic ids. */
export function isCgTopic(id) { return typeof id === 'string' && TOPIC_SET.has(id); }

/** Sage's world spot from a loaded map (public/data/world.json): { x, z, heading }, or null without a usable outline. */
export function greeterSpot(world) {
  let f = null;
  try { f = quadFrame(quadOutline(world)); } catch { return null; }
  if (!f) return null;
  const [x, z] = f.toWorld(CG_GREETER.lx, CG_GREETER.lz);
  const heading = f.headingOf(CG_GREETER.faceDeg);
  if (![x, z, heading].every(Number.isFinite)) return null;
  return { x, z, heading };
}

// ---- the answer table ---------------------------------------------------------------------------------------------
// Each topic lists its variants in order; the first whose pointer key resolves is used. `lines(ctx)` -> [line1, line2].
const FLY_LINE1 = (ctx) => (ctx.mobile
  ? 'Tap BROOM to get on your broom, then hold CLIMB to rise.' // src/fly/ui.js: Broom toggles; Climb shows while flying
  : 'Press T to get on your broom, then hold Space to climb.'); // src/fly/index.js: KeyT toggles, Space held climbs
const SNOW_LINE = 'Snowball targets are on the lawn right here.';

const TABLE = Object.freeze({
  first_class: [
    {
      key: 'geology', label: 'Paul Laxalt Mineral Engineering',
      lines: (ctx) => [
        'Your first class is GEOL 101 at Paul Laxalt Mineral Engineering.',
        ctx.visitor ? 'Follow the pointer. Sign up to take the class.'
          : ctx.classes ? 'Follow the pointer, or open Menu > Classes.'
            : 'Follow the pointer and start the class at the door.',
      ],
    },
  ],
  fly: [
    { key: 'broom_master', label: 'Broom Master', lines: (ctx) => [FLY_LINE1(ctx), 'The Broom Master at the BROOMS stall upgrades it.'] },
    { key: 'quad', label: 'The Quad', lines: (ctx) => [FLY_LINE1(ctx), 'The open lawn of the Quad is a good place to take off.'] },
  ],
  things: [
    { key: 'market', label: 'The Quad Market', lines: () => ['The Quad Market is past the arch: stalls, games and people to meet.', SNOW_LINE] },
    { key: 'morrill', label: 'Morrill Hall', lines: () => ['Start with a walk down the Quad to Morrill Hall, the oldest building here.', SNOW_LINE] },
  ],
  ask: [
    { key: 'greeter', label: 'Sage, the Campus Guide', lines: () => ['I can help with your first class, flying, or things to do.', 'Or come talk to me on the Quad.'] },
  ],
});

/** Every variant of a topic as plain data, for tests and tools: [{ key, label }]. */
export function cgVariants(topic) {
  return isCgTopic(topic) ? TABLE[topic].map((v) => ({ key: v.key, label: v.label })) : [];
}

/**
 * ctx: { mobile: boolean, visitor: boolean, classes: boolean, resolve(key) -> { x, z, name } | null }.
 * Walks the topic's ordered variants and returns the first whose pointer key resolves:
 * -> { topic, lines: [string, string], pointer: { key, label, x, z, name } } ; null for an unknown topic or when no
 * variant resolves.
 */
export function cgAnswer(topic, ctx) {
  if (!isCgTopic(topic)) return null;
  const c = {
    mobile: !!ctx?.mobile,
    visitor: !!ctx?.visitor,
    classes: !!ctx?.classes,
    resolve: typeof ctx?.resolve === 'function' ? ctx.resolve : () => null,
  };
  for (const v of TABLE[topic]) {
    let p = null;
    try { p = c.resolve(v.key); } catch { p = null; }
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    const name = typeof p.name === 'string' && p.name ? p.name : v.label;
    return { topic, lines: v.lines(c).slice(0, 2), pointer: { key: v.key, label: v.label, x: p.x, z: p.z, name } };
  }
  return null;
}

// ---- the intent matcher --------------------------------------------------------------------------------------------
/** Lower-case, strip accents, drop apostrophes ("what's" -> "whats"), every other non [a-z0-9] run -> one space. */
function normalise(text) {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['‘’ʼ`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

const CLASS_W = /\b(class|classes|course|courses|lecture|lectures|geol|geology)\b/;
// first-person or impersonal help phrasing only: ordinary chatter about someone else ("where did you go after class",
// "which class are you in", "where is everyone after class") is not a help question
const WHERE_I = /\bwhere (do|can|should|could|would|might) i\b|\bwhere to\b/;
const WHERE_CLASS = /\b(where is|where are|wheres) (the |my |a )?(first |next )?(class|classes|course|courses|lecture|lectures|geol|geology)\b/;
const WHERE_BROOM = /\b(where is|where are|wheres) (the |a )?(broom|brooms)\b/;
const WHICH_CLASS = /\bwhich (building|room|hall|way)\b|\bwhich (class|classes|course|courses|lecture) (should|do|can|could) i\b/;
const QWORD = /\b(where|how|which|what|when)\b/;
const HOW_ARE_YOU = /\bhow (are|r) (you|u|ya)\b/g; // small talk: never makes a line a question
const HOW_FLY = /\bhow (do|can|could|should|would) (i|one)\b|\bhow do you\b|\bhow to\b|\bhow does (one|the|a|flying)\b/;
const HOW_VERB = /\bhow (do|can|could|should|would) (i|we|you) (get|find|go|start|take|attend|join|enroll|enrol|begin|sign up)\b|\bhow to (get|find|go|start|take|attend|join|enroll|enrol|begin|sign up)\b/;
const MY_CLASS = /\bmy (first |next )?(class|classes|course|lecture)\b/;
const FLY_W = /\b(fly|flying|broom|brooms|flight)\b/;
const CAN_I = /\b(can|could|may) i\b|^(can|could|may) we (fly|use (a |the )?brooms?)( here)?$/;
const THINGS = [
  /\bwhat (is |s )?there to do\b/,
  /\bwhats there to do\b/,
  /\bwhat (can|should|do|could) (i|we) do\b/,
  /\banything (fun )?to do\b/,
  /\bwhat (is|s) fun\b/,
  /\bwhats fun\b/,
  /^what to do\b/,
];
const ASK = [
  /^(pls |please )?help( me)?( pls| please)?$/,
  /\b(i|we) need (some )?help\b/,
  /^need (some )?help\b/,
  /\b(can|could) (someone|anyone|somebody|anybody) help\b/,
  /\b(i am|im) (so |kinda |a bit )?lost\b/,
  /\bwhere (do|should|can) (i|we) (go|start|begin)\b/,
  /^what now\b/,
  /\bhow (does|do) (this|the) game work\b/,
  /\bhow (do|does|can) (i|you|we|one) play\b/,
];
const NEW_HERE = /\b(i am|im) new\b/;

/**
 * The topic of a help question, or null. Deterministic and stateless. It needs both a question shape and a topic, so
 * statements and small talk that merely mention a class or a broom return null. Text longer than CG_LIMITS.maxTextLen
 * (after trimming) is never matched.
 * -> 'first_class' | 'fly' | 'things' | 'ask' | null
 */
export function matchHelpIntent(text) {
  if (typeof text !== 'string') return null;
  const raw = text.trim();
  if (!raw || raw.length > CG_LIMITS.maxTextLen) return null;
  const s = normalise(raw);
  if (!s) return null;
  const q = s.replace(HOW_ARE_YOU, ' ');
  const asked = QWORD.test(q) || (raw.endsWith('?') && q === s); // "im new, how are you?" is not a question
  if (CLASS_W.test(s) && (WHERE_I.test(s) || WHERE_CLASS.test(s) || WHICH_CLASS.test(s) || HOW_VERB.test(s) || (MY_CLASS.test(s) && asked))) return 'first_class';
  if (FLY_W.test(s) && (HOW_FLY.test(s) || WHERE_I.test(s) || WHERE_BROOM.test(s) || CAN_I.test(s))) return 'fly';
  if (THINGS.some((re) => re.test(s))) return 'things';
  if (ASK.some((re) => re.test(s)) || (NEW_HERE.test(s) && asked)) return 'ask';
  return null;
}

// ---- frames --------------------------------------------------------------------------------------------------------
const CHANNELS = new Set(['campus', 'near']);

/** The server's switch frame. */
export function cgCfgFrame(on) { return { t: CG_MSG.cfg, on: !!on, v: CG_PROTOCOL_V }; }

/** A reply frame: exactly { t, topic, ch }, or null unless the topic is known and ch is 'campus' or 'near'. */
export function cgReplyFrame(topic, ch) {
  if (!isCgTopic(topic) || typeof ch !== 'string' || !CHANNELS.has(ch)) return null;
  return { t: CG_MSG.reply, topic, ch };
}

/** Validates a received reply frame the same way: -> { topic, ch } or null. */
export function parseCgReply(msg) {
  if (!msg || typeof msg !== 'object' || msg.t !== CG_MSG.reply) return null;
  const f = cgReplyFrame(msg.topic, msg.ch);
  return f ? { topic: f.topic, ch: f.ch } : null;
}
