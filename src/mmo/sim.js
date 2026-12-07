// Simulated people in the person menu: a deterministic temperament per name (duel invites) and scripted whisper
// answers. No language model and no free text: the player picks one of a few set lines, and a campus character
// answers with its own scripted lines from src/npc/talkables.js (their facts are in docs/NPC-FACTS.md).
export function seeded(key) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}
// 0 = shy, 1 = up for anything. The same person always has the same temperament.
export const temperament = (name) => seeded('mmo:' + String(name));
export const acceptsDuel = (name) => temperament(name) >= 0.4;
export const answerDelayMs = (name) => 900 + Math.round(temperament(name + '#d') * 1800);

export const PLAYER_LINES = ['Hi!', 'What is this place?', 'Any tips for a first-year?', 'See you around!'];
const OPENERS = { 'Hi!': (p) => `Hi! I'm ${p.name}` + (p.role ? `, ${p.role}.` : '.'), 'See you around!': () => 'See you around!' };

// -> the simulated person's answer to PLAYER_LINES[i]. `lines` are that character's own scripted lines.
export function simAnswer(person, i, lines = [], turn = 0) {
  const said = PLAYER_LINES[i];
  if (OPENERS[said]) return OPENERS[said](person);
  if (!lines.length) return temperament(person.name) < 0.4 ? '…' : 'Sorry, I have to run to class!';
  return lines[(turn + (said === PLAYER_LINES[2] ? 1 : 0)) % lines.length];
}
