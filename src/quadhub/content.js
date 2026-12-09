// Conversation pages for the nine Quad market characters and the ten campus quest givers.
// Pure conversation builders (no DOM, no three.js); hosted stalls call named actions via src/npcdialog/actions.js.
import { departmentById, QUEST_REWARDS } from '../../shared/academics.js';
import { runNpcAction } from '../npcdialog/actions.js';
import { hubPersonById } from './people.js';
import { dailyFortune } from './fortune.js';

const JOE_PLACE = QUEST_REWARDS['the-joe'].place;
// Fold away the "Open the Market" wording in a VITE_ECON_MARKET=0 rollback build (checked by src/econ/market-off.test.mjs).
/* global __ECON_MARKET__ */
const MARKET_BUY_LABEL = (typeof __ECON_MARKET__ !== 'boolean' || __ECON_MARKET__)
  ? 'Open the Market'
  : 'Browse the Market';

const CLOSED_LINES = Object.freeze({
  openMarket: 'The board opens soon.',
  openSeasonShop: 'The racks are still being unpacked. Come back soon.',
  openBroomMaster: 'My brooms are not ready yet.',
});

const TINT = Object.freeze({
  market: '#143d28',
  fortune: '#2b1840',
  outfits: '#4a1924',
  brooms: '#3d2416',
  faculty: '#16304f',
  giver: '#3d2e10',
});

const bye = () => ({ label: 'Goodbye', run: () => null });
const cap = (s) => (typeof s === 'string' && s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function guideUnavailable(root) {
  return {
    text: 'The guide is not available right now.',
    choices: [{ label: 'Back', run: root }, bye()],
  };
}

function talkPage(lines, index, root) {
  if (!lines.length) {
    return { text: 'Good to see you on the Quad.', choices: [{ label: 'Back', run: root }, bye()] };
  }
  const i = Math.max(0, Math.min(index, lines.length - 1));
  const choices = [];
  if (i < lines.length - 1) choices.push({ label: 'Go on', run: () => talkPage(lines, i + 1, root) });
  choices.push({ label: 'Back', run: root });
  choices.push(bye());
  return { text: lines[i], choices };
}

function actionCtx(npcId, env, extra = null) {
  const ctx = { npcId, api: env?.api };
  if (env?.ui) ctx.ui = env.ui;
  if (env?.engine) ctx.engine = env.engine;
  return extra ? { ...ctx, ...extra } : ctx;
}

function runHosted(actionName, ctx, root) {
  if (runNpcAction(actionName, ctx)) return null;
  return {
    text: CLOSED_LINES[actionName] || 'Not open just yet. Come back soon.',
    choices: [{ label: 'Back', run: root }, bye()],
  };
}

function marketPage(person, env) {
  const root = () => marketPage(person, env);
  return {
    text: 'Welcome to the Wolf Pack Market. Students sell to students here; I only keep the board honest.',
    choices: [
      {
        label: MARKET_BUY_LABEL,
        sub: 'Buy from other students',
        run: () => runHosted('openMarket', actionCtx(person.id, env, { tab: 'buy' }), root),
      },
      {
        label: 'Sell something',
        sub: 'Put a listing on the board',
        run: () => runHosted('openMarket', actionCtx(person.id, env, { tab: 'sell' }), root),
      },
      {
        label: 'Where do I sell Skill Books?',
        run: () => ({
          text: `The bookstore counter is in the ${JOE_PLACE}. Follow the path north past the Knowledge Center to sell Skill Books there.`,
          choices: [
            {
              label: 'Show me the way',
              sub: JOE_PLACE,
              run: () => ((env?.guidePlace?.('Bookstore counter') || env?.guidePlace?.(JOE_PLACE))
                ? null
                : guideUnavailable(root)),
            },
            { label: 'Back', run: root },
            bye(),
          ],
        }),
      },
      { label: 'Talk', run: () => talkPage(person.lines, 0, root) },
      bye(),
    ],
  };
}

function facultyPage(person, env) {
  const root = () => facultyPage(person, env);
  const depts = (person.depts || []).map((deptId) => departmentById(deptId)).filter(Boolean);
  let declared = null;
  try { declared = typeof env?.declaredDept === 'function' ? env.declaredDept() : null; } catch { declared = null; }
  const taught = joinNames(depts.map((d) => d.name));

  const lessonChoices = depts.map((dept) => ({
    label: `Lessons: ${dept.name}`,
    ...(declared === dept.id ? { sub: 'Your major' } : {}),
    run: () => ({
      text: 'Lessons meet at the department building, on foot by the entrance.',
      card: {
        kicker: 'Lessons',
        title: dept.name,
        rows: [
          ['Major', dept.name],
          ['College', dept.college],
          ['Building', dept.building],
        ],
      },
      choices: [
        {
          label: 'Show me the way',
          sub: dept.building,
          run: () => (env?.guideDept?.(dept.id) ? null : guideUnavailable(root)),
        },
        { label: 'Back', run: root },
        bye(),
      ],
    }),
  }));

  return {
    text: `Good to see you on the Quad. I cover ${taught}. Pick a major to see where lessons meet.`,
    choices: [
      ...lessonChoices,
      { label: 'Talk', run: () => talkPage(person.lines, 0, root) },
      bye(),
    ],
  };
}

function readerPage(env) {
  const root = () => readerPage(env);
  return {
    text: 'One reading a day, and it costs you nothing.',
    choices: [
      {
        label: 'Read my fortune',
        sub: 'Free, once a day',
        run: () => {
          const nowMs = typeof env?.now === 'function' ? env.now() : Date.now();
          const key = typeof env?.playerKey === 'function' ? env.playerKey() : 'guest';
          const reading = dailyFortune(key, nowMs);
          env?.charm?.grant?.();
          return {
            text: 'This card rose to the top of the deck for you today.',
            card: {
              kicker: `Today's reading · ${reading.dateLabel}`,
              title: reading.card.name,
              stars: reading.stars,
              text: reading.card.text,
              rows: [
                ['Lucky place', reading.place],
                ['Lucky colour', reading.color],
                ['Charm', 'A soft sparkle at your heels until Reno midnight'],
              ],
            },
            choices: [
              {
                label: 'Show me my lucky place',
                sub: reading.place,
                run: () => (env?.guidePlace?.(reading.place) ? null : guideUnavailable(root)),
              },
              { label: 'Back', run: root },
              { label: 'Thank you', run: () => null },
            ],
          };
        },
      },
      {
        label: 'What is this?',
        run: () => ({
          text: 'One free card each Reno day, with a lucky place on campus and a soft sparkle at your heels until midnight. Come back tomorrow and the deck will turn.',
          choices: [{ label: 'Back', run: root }, bye()],
        }),
      },
      bye(),
    ],
  };
}

function outfitsPage(person, env) {
  const root = () => outfitsPage(person, env);
  return {
    text: 'Bundle up out here. Warm coats, bright scarves and winter outfits are what I keep on the racks.',
    choices: [
      {
        label: 'Christmas outfits',
        run: () => runHosted('openSeasonShop', actionCtx(person.id, env), root),
      },
      { label: 'Talk', run: () => talkPage(person.lines, 0, root) },
      bye(),
    ],
  };
}

function broomsPage(person, env) {
  const root = () => broomsPage(person, env);
  return {
    text: 'Clear sky over the Quad today. Keep your weight low on the turns and a broom will carry you anywhere on campus.',
    choices: [
      {
        label: 'Brooms',
        run: () => runHosted('openBroomMaster', actionCtx(person.id, env), root),
      },
      { label: 'Talk', run: () => talkPage(person.lines, 0, root) },
      bye(),
    ],
  };
}

/**
 * Conversation object for openNpcDialog for one of the nine Quad market characters, or null for an unknown id.
 * env: { api, playerKey(), guideDept(deptId) -> boolean, guidePlace(name) -> boolean, declaredDept() -> id|null, charm, now() }
 */
export function conversationFor(id, env = {}) {
  const person = hubPersonById(id);
  if (!person) return null;

  let page;
  if (person.marker === 'market') page = marketPage(person, env);
  else if (person.marker === 'fortune') page = readerPage(env);
  else if (person.marker === 'outfits') page = outfitsPage(person, env);
  else if (person.marker === 'brooms') page = broomsPage(person, env);
  else if (person.marker === 'faculty') page = facultyPage(person, env);
  else return null;

  return {
    id: person.id,
    name: person.name,
    title: person.role,
    look: person.look,
    tint: TINT[person.marker] || TINT.giver,
    page,
  };
}

/**
 * Conversation object for openNpcDialog for one of the ten campus characters (givers).
 * options: { quest: null | { act: 'handin'|'fetch'|'remind', open: () => boolean }, duel: null | { label, run } }
 */
export function giverConversation(npc, options = {}, env = {}) {
  void env;
  if (!npc || typeof npc !== 'object') return null;
  const lines = (Array.isArray(npc.lines) ? npc.lines : []).filter((l) => typeof l === 'string' && l.trim());
  const quest = options?.quest || null;
  const duel = options?.duel || null;

  const root = () => {
    const choices = [
      {
        label: 'Quest',
        ...(quest?.act === 'handin' ? { sub: 'Ready to hand in' } : {}),
        run: () => {
          if (!quest) {
            return {
              text: 'Nothing for you right now. New work arrives as a letter in your scrolls.',
              choices: [{ label: 'Back', run: root }, bye()],
            };
          }
          if (typeof quest.open === 'function' && quest.open() === true) return null;
          return root();
        },
      },
      {
        label: 'Talk',
        run: () => talkPage(lines, lines.length > 1 ? 1 : 0, root),
      },
    ];
    if (duel) {
      choices.push({
        label: typeof duel.label === 'string' && duel.label.trim() ? duel.label : 'Snowball duel',
        run: () => { duel.run?.(); return null; },
      });
    }
    choices.push(bye());
    return { text: lines[0] || 'Hello there.', choices };
  };

  const conv = {
    id: npc.id || npc.name || null,
    name: typeof npc.name === 'string' ? npc.name : '',
    title: cap(npc.role || ''),
    look: npc.look && typeof npc.look === 'object' ? npc.look : null,
    tint: TINT.giver,
    page: root(),
  };
  if (Number.isFinite(npc.x) && Number.isFinite(npc.z)) conv.at = { x: npc.x, z: npc.z };
  return conv;
}
