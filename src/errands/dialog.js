// The professor conversation for src/npcdialog (docs/designs/professor-errands.md sections 2 and 5): a pure builder,
// no DOM and no three.js, so node --test walks the pages with a fake client. The page/choice schema is the box's own
// (src/npcdialog/model.js): { text, card?, choices: [{ label, sub?, run }] }, run -> next page | null (close) | Promise.
// Works the same on a desktop window and a phone: the box itself lays out responsively.
import { departmentById } from '../../shared/academics.js';
import { errandItemById } from '../../shared/econ-errands.js';
import { itemById, MONEY_SHORT } from '../../shared/econ.js';
import {
  ERRAND_BOOK_CHANCE_BPS, ERRAND_FIND_NAMES, ERRAND_MAX_ACTIVE, ERRAND_WB_PER_ERRAND,
  errandById, profSpotById,
} from '../../shared/prof-errands.js';
import { errandErrorText } from './client.js';

const TINT_FACULTY = '#16304f';
const OFFLINE_NOTE = 'Campus errands are offline right now.';
const VISITOR_NOTE = 'Sign in as a student to take campus errands.';
const CAP_NOTE = `You already have ${ERRAND_MAX_ACTIVE} active errands — finish or abandon one first.`;

const bye = () => ({ label: 'Goodbye', run: () => null });

function talkPage(lines, index, root) {
  const list = (Array.isArray(lines) ? lines : []).filter((l) => typeof l === 'string' && l.trim());
  if (!list.length) return { text: 'Good to see you.', choices: [{ label: 'Back', run: root }, bye()] };
  const i = Math.max(0, Math.min(index, list.length - 1));
  const choices = [];
  if (i < list.length - 1) choices.push({ label: 'Go on', run: () => talkPage(lines, i + 1, root) });
  choices.push({ label: 'Back', run: root });
  choices.push(bye());
  return { text: list[i], choices };
}

/** Pin an errand destination (a building door or the target professor) through the map guide. */
function pinDest(env, t) {
  const api = env?.api;
  if (t && Number.isFinite(t.destX) && Number.isFinite(t.destZ) && typeof api?.questGuide?.setPin === 'function') {
    api.questGuide.setPin({ name: t.destLabel || 'Errand destination', x: t.destX, z: t.destZ });
    return true;
  }
  return false;
}

function guideUnavailable(root) {
  return { text: 'The guide is not available right now.', choices: [{ label: 'Back', run: root }, bye()] };
}

/** The reward line of a hand-in result: +XP, +WB when the daily stipend still has room, a book when granted. */
function rewardText(res) {
  const parts = [];
  if (Number.isInteger(res?.xp) && res.xp > 0) parts.push(`+${res.xp} XP`);
  if (Number.isInteger(res?.silver) && res.silver > 0) parts.push(`+${res.silver} ${MONEY_SHORT}`);
  if (typeof res?.bookKind === 'string' && res.bookKind) {
    parts.push(`${itemById(res.bookKind)?.name || 'Skill Book'}${res.bookPending === true ? ' (Pending)' : ''}`);
  }
  return parts.length ? parts.join(', ') : null;
}

/** Today's Wolf Bucks stipend line for the greeting (student + online only). */
function stipendLine(st) {
  if (!st.online || st.disabled || st.who !== 'student') return '';
  const left = Math.max(0, (st.paidCap || 0) - (st.paidToday || 0));
  return left > 0
    ? `Daily Wolf Bucks bonus: ${left}/${st.paidCap} left today.`
    : 'Daily WB bonus claimed — errands still pay XP & Skill Books.';
}

/** The reward preview of an offer: XP by route tier, +5 WB while the daily stipend lasts, the bound book chance. */
function offerReward(o, st) {
  const parts = [`+${o.xp} XP`];
  if (st.who === 'student' && st.paidToday < st.paidCap) parts.push(`+${ERRAND_WB_PER_ERRAND} ${MONEY_SHORT}`);
  parts.push(`${Math.round((ERRAND_BOOK_CHANCE_BPS / 10000) * 100)}% bound dept Skill Book`);
  return parts.join(' · ');
}

/**
 * The conversation of one professor for openNpcDialog.
 * profId: a PROF_CAMPUS_SPOTS id. env: { api, ui, engine, client (createErrandClient), guideDept(deptId) -> boolean,
 *   guidePlace(name) -> boolean, declaredDept() -> id | null }.
 * -> { id, name, title, look, tint, at, page } or null for an unknown id / missing client.
 */
export function conversationFor(profId, env = {}) {
  const spot = profSpotById(profId);
  const client = env?.client;
  if (!spot || !client) return null;

  // ---- sub-pages ------------------------------------------------------------------------------------------------
  const handinPage = (active, res) => {
    const errand = errandById(active.errandId);
    const ok = res && res.ok === true;
    const reward = ok ? rewardText(res) : null;
    const text = ok
      ? `${errand?.handinLine || 'Thank you — that is exactly what I needed.'}${reward ? ` Reward: ${reward}.` : ''}`
      : errandErrorText(res?.code);
    return { text, choices: [{ label: 'Back', run: root }, bye()] };
  };

  const activePage = (active) => {
    const errand = errandById(active.errandId);
    // a retired errand (no longer offered): no route to pin, just abandon it to clear the slot / the parcel
    if (active.kind === 'retired') {
      return {
        text: `${active.title || 'This errand'} is no longer offered — abandon it to clear the slot${active.itemKind ? ' and the parcel' : ''}.`,
        card: {
          kicker: 'Errand retired',
          title: active.title || 'Retired errand',
          rows: [['Status', 'No longer offered']],
        },
        choices: [
          {
            label: 'Abandon errand',
            run: async () => {
              const res = await client.abandon(profId);
              return {
                text: res?.ok ? (active.itemKind ? 'Errand abandoned. The parcel left your Bag.' : 'Errand abandoned.') : errandErrorText(res?.code),
                choices: [{ label: 'Back', run: root }, bye()],
              };
            },
          },
          { label: 'Back', run: root },
          bye(),
        ],
      };
    }
    const bits = [];
    const rows = active.kind === 'bring'
      ? [
        ['Hand in', spot.name],
        ['Reward', `+${active.xp || errand?.xp || 0} XP`],
      ]
      : [
        ['Destination', active.destLabel || '—'],
        ['Route', `${active.distanceM || 0} m`],
        ['Reward', `+${active.xp || errand?.xp || 0} XP`],
      ];
    if (active.kind === 'bring') {
      const find = active.findKind ? (ERRAND_FIND_NAMES[active.findKind] || active.findKind) : 'finds';
      bits.push(`Bring ${active.findHave || 0}/${active.findNeed || 2} ${find} back to ${spot.name}.`);
      rows.splice(1, 0, ['Finds', `${active.findHave || 0}/${active.findNeed || 2} ${find}`]);
    } else {
      bits.push(`Carry it to ${active.destLabel || 'the destination'} (${active.distanceM || 0} m).`);
      if (active.itemKind) {
        const name = errandItemById(active.itemKind)?.name || 'a bound quest parcel';
        bits.push(`Parcel: ${name} (in your Bag).`);
        rows.splice(1, 0, ['Quest item', name]);
      }
      bits.push(active.kind === 'deliver_prof' ? `Deliver it directly to ${active.destLabel || 'the recipient'} on foot.` : (active.arrived ? 'Arrived — the professor can take it back now.' : 'Not there yet — stand by the entrance on foot.'));
    }
    return {
      text: `${errand?.prompt || active.title || 'On it.'} ${bits.join(' ')}`,
      card: {
        kicker: 'Errand in progress',
        title: active.title || errand?.title || 'Campus errand',
        rows,
      },
      choices: [
        { label: 'Show me the way', sub: active.destLabel || '', run: () => (pinDest(env, active) ? null : guideUnavailable(root)) },
        {
          label: 'Abandon errand',
          run: async () => {
            const res = await client.abandon(profId);
            return {
              text: res?.ok ? (active.itemKind ? 'Errand abandoned. The parcel left your Bag.' : 'Errand abandoned.') : errandErrorText(res?.code),
              choices: [{ label: 'Back', run: root }, bye()],
            };
          },
        },
        { label: 'Back', run: root },
        bye(),
      ],
    };
  };

  const offerPage = (offer) => {
    const rows = [
      offer.kind === 'bring' ? ['Hand in', spot.name] : ['Route', `${offer.destLabel || '—'} · ${offer.distanceM || 0} m`],
      ['Reward', offerReward(offer, client.state || {})], // fresh state: a hand-in since open may have spent the daily WB room
    ];
    if (offer.itemKind) rows.splice(1, 0, ['Quest item', errandItemById(offer.itemKind)?.name || offer.itemKind]);
    if (offer.kind === 'bring') rows.splice(1, 0, ['Finds needed', `${offer.findNeed || 2}× ${ERRAND_FIND_NAMES[offer.findKind] || offer.findKind || 'campus finds'}`]);
    return {
      text: offer.prompt || offer.title,
      card: { kicker: 'Campus errand', title: offer.title, rows },
      choices: [
        {
          label: 'Accept errand',
          run: async () => {
            const res = await client.accept(profId, offer);
            return {
              text: res?.ok
                ? `Accepted: ${offer.title}.${offer.itemKind ? ' The parcel is in your Bag.' : ''}`
                : errandErrorText(res?.code),
              choices: [{ label: 'Back', run: root }, bye()],
            };
          },
        },
        { label: 'Show me the way', sub: offer.destLabel || '', run: () => (pinDest(env, offer) ? null : guideUnavailable(root)) },
        { label: 'Back', run: root },
        bye(),
      ],
    };
  };

  const lessonPage = (dept) => ({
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
        run: () => (typeof env?.guideDept === 'function' && env.guideDept(dept.id) ? null : guideUnavailable(root)),
      },
      { label: 'Back', run: root },
      bye(),
    ],
  });

  // ---- the root page ----------------------------------------------------------------------------------------------
  function root() {
    const s = client.state || {};
    const handins = client.readyHandinsFor(profId);
    const active = client.activeFrom(profId);
    const offers = client.availableOffersFor(profId);
    const offline = !s.online || s.disabled || s.who === 'closed';
    const visitor = !offline && s.who === 'visitor';
    const allDone = !offline && !visitor && !handins.length && !active && !offers.length && s.who === 'student';

    let text = allDone ? (spot.allDoneLine || spot.greeting) : spot.greeting;
    const notes = [];
    if (offline) notes.push(OFFLINE_NOTE);
    if (visitor) notes.push(VISITOR_NOTE);
    if (!offline && !visitor && s.who === 'student') {
      const line = stipendLine(s);
      if (line) notes.push(line);
      if (!active && s.active.length >= ERRAND_MAX_ACTIVE && offers.length) notes.push(CAP_NOTE);
    }
    if (notes.length) text = `${text} ${notes.join(' ')}`;

    const choices = [];
    // 1. eligible hand-ins first (one choice per ready errand, however many there are); a visitor or an offline
    //    server gets none — the server would refuse them
    if (!offline && !visitor) {
      for (const a of handins) {
        choices.push({
          label: `Hand in: ${a.title}`,
          sub: `+${a.xp || 0} XP${s.who === 'student' && s.paidToday < s.paidCap ? ` · +${ERRAND_WB_PER_ERRAND} ${MONEY_SHORT}` : ''}`,
          run: async () => handinPage(a, await client.handin(profId, a)),
        });
      }
    }
    // 2. the active errand of this professor, whenever it is not a hand-in HERE (a ready deliver_prof is handed in
    //    at the TARGET professor; at its own giver it still shows, so it can be inspected, pinned or abandoned)
    const activeIsHandinHere = !!active && handins.some((h) => h.giverId === active.giverId && h.errandId === active.errandId);
    if (!visitor && active && !activeIsHandinHere) {
      choices.push({
        label: `Active errand: ${active.title}`,
        sub: active.kind === 'deliver_prof' ? 'Deliver parcel' : (active.kind === 'retired' ? 'Retired — abandon' : 'In progress'),
        run: () => activePage(active),
      });
    }
    // 3. available daily errands (student, none active from this professor, under the active cap)
    if (!offline && !visitor && s.who === 'student' && !active && s.active.length < ERRAND_MAX_ACTIVE) {
      for (const o of offers) {
        // a bring errand has no route (distanceM 0): tag the finds to gather instead of "(0 m)"
        const tag = o.kind === 'bring'
          ? `(${o.findNeed || 2}× ${ERRAND_FIND_NAMES[o.findKind] || 'finds'})`
          : `(${o.distanceM || 0} m)`;
        choices.push({ label: `Errand: ${o.title} ${tag}`, run: () => offerPage(o) });
      }
    }
    // 4. a visitor holding an active errand can still abandon it (the parcel must never be stranded)
    if (visitor && active) {
      choices.push({
        label: 'Abandon errand',
        sub: active.title || '',
        run: async () => {
          const res = await client.abandon(profId);
          return {
            text: res?.ok ? (active.itemKind ? 'Errand abandoned. The parcel left your Bag.' : 'Errand abandoned.') : errandErrorText(res?.code),
            choices: [{ label: 'Back', run: root }, bye()],
          };
        },
      });
    }
    // 5. the department help that always stays
    let declared = null;
    try { declared = typeof env?.declaredDept === 'function' ? env.declaredDept() : null; } catch { declared = null; }
    for (const deptId of spot.depts || []) {
      const dept = departmentById(deptId);
      if (!dept) continue;
      choices.push({
        label: `Lessons: ${dept.name}`,
        ...(declared === dept.id ? { sub: 'Your major' } : {}),
        run: () => lessonPage(dept),
      });
    }
    choices.push({ label: 'Talk', run: () => talkPage(spot.lines, 0, root) });
    choices.push(bye());
    return { text, choices };
  }

  return {
    id: spot.id,
    name: spot.name,
    title: spot.role,
    look: spot.look,
    tint: TINT_FACULTY,
    at: { x: spot.x, z: spot.z },
    page: root(),
  };
}
