// Fill a parsed template from the live world. Every slot is filled only from what is true right now; a slot that
// cannot be filled truthfully makes the whole line unusable (null), never a guess.
import { LANDMARKS, hourText, daypart, weatherWord, tempText, weatherKinds, hourIn } from './world.js';
import { parseTemplate, MAX_LEN } from './corpus.js';
import { spokenPlace } from './voice.js';

// last guard on every rendered line: English letters only (a Greek-letter house name never slips through a slot),
// and no drinking places or Greek houses whatever slot they came from
const UNSAFE_RENDERED = /\b(fraternity|sorority|cantina|bar|bars|pub|pubs|brew\w*|saloon|tavern|frat)\b/i;
export function renderedSafe(s) { return !/[^\x20-\x7E°’‘“”—–…]/.test(s) && !UNSAFE_RENDERED.test(s); }

export const shortName = (name) => String(name || '').replace(/\s+\d+$/, '');
const pick = (a, rand) => a[Math.floor(rand() * a.length) % a.length];

/** Is `when` true right now for this speaker? world: {mood, hour, weather (reading|null)} */
export function whenHolds(when, world, bot) {
  if (!when) return true;
  if (when.mood && !when.mood.includes(world.mood)) return false;
  if (when.hours && !hourIn(world.hour, when.hours)) return false;
  if (when.weather) {
    if (!world.weather) return false;
    const kinds = weatherKinds(world.weather);
    if (!when.weather.some((k) => kinds.includes(k))) return false;
  }
  if (when.speaker && bot) {
    if (when.speaker.mode && !when.speaker.mode.includes(bot.mode)) return false;
    if (when.speaker.activity && !when.speaker.activity.includes(bot.activity)) return false;
    if (when.speaker.group && (bot.group === null || bot.group === undefined)) return false;
    if (when.speaker.level && !(bot.level >= when.speaker.level[0] && bot.level <= when.speaker.level[1])) return false;
  }
  return true;
}

/** Can this bot truthfully fill these slots (ignoring {place}, {name}, fills)? */
export function botCanSay(parts, bot) {
  for (const p of parts) {
    if (!p.slot) continue;
    if (p.slot === 'here' && !bot.here) return false;
    if (p.slot === 'dest' && (!bot.dest || bot.dest === bot.here || !['walk', 'run', 'ride', 'fly'].includes(bot.activity))) return false;
    if (p.slot === 'mount' && bot.mode !== 'bike' && bot.mode !== 'horse') return false;
    if (p.slot === 'discovery' && !bot.lastDiscovery) return false;
    if (p.slot === 'level' && !Number.isInteger(bot.level)) return false;
  }
  return true;
}

/**
 * Render parts for a speaker. ctx: {bot, other (bot for {name}, optional), world: {hour, weather, places (safe names),
 * bots (for {name} when no other)}, fills, rand, placeOk(name)}. -> string | null
 */
export function render(parts, ctx, depth = 0) {
  const { bot, world, rand } = ctx;
  let out = '';
  for (const p of parts) {
    if (p.lit !== undefined) { out += p.lit; continue; }
    let v = null;
    switch (p.slot) {
      case 'here': v = bot.here && ctx.placeOk(bot.here) ? bot.here : null; break;
      case 'dest': v = bot.dest && bot.dest !== bot.here && ctx.placeOk(bot.dest) ? bot.dest : null; break;
      case 'discovery': v = bot.lastDiscovery && ctx.placeOk(bot.lastDiscovery) ? bot.lastDiscovery : null; break;
      case 'place': v = world.places.length ? pick(world.places, rand) : null; break;
      case 'landmark': v = pick(LANDMARKS, rand); break;
      case 'hour': v = hourText(world.hour); break;
      case 'daypart': v = daypart(world.hour); break;
      case 'weather': v = weatherWord(world.weather); break;
      case 'temp': v = tempText(world.weather); break;
      case 'mount': v = bot.mode === 'bike' || bot.mode === 'horse' ? bot.mode : null; break;
      case 'level': v = Number.isInteger(bot.level) ? String(bot.level) : null; break;
      case 'name': {
        const o = ctx.other || (world.bots.length ? pick(world.bots.filter((b) => b.id !== bot.id), rand) : null);
        v = o ? shortName(o.name) : null; break;
      }
      case 'fill': {
        if (depth > 0) return null;
        const vals = ctx.fills[p.key];
        if (!vals || !vals.length) return null;
        // a fill value whose own slots cannot be filled now: try the others in random order
        const order = vals.map((x, i) => [rand(), i]).sort((a, b) => a[0] - b[0]).map((x) => vals[x[1]]);
        for (const val of order) { const r = render(parseTemplate(val), ctx, depth + 1); if (r !== null) { v = r; break; } }
        break;
      }
      default: v = null;
    }
    if (v === null || v === undefined) return null;
    // world names are said the way people say them ("John Mackay" -> "the Mackay statue"); "The Quad" reads
    // "the Quad" inside a sentence, and a line that starts with a slot starts with a capital
    if (['here', 'dest', 'place', 'discovery'].includes(p.slot)) v = spokenPlace(v, !!out.trim() || depth > 0);
    else if (p.slot === 'landmark' && !out.trim() && depth === 0) v = v.replace(/^the /, 'The ');
    out += v;
  }
  if (depth === 0) {
    out = out.replace(/\s+/g, ' ').trim();
    if (!out || out.length > MAX_LEN) return null;
    if (!renderedSafe(out)) return null;
  }
  return out;
}
