// Other words for the story: a part of the game that moves the quest givers (the Quad market, src/quadhub) gives the
// story the words that are true while it is on. Nothing is set by default, and then every reader below uses the
// tables of data.js and turnin.js as they are. Pure (no DOM, no Three.js).
//
//   setStoryVariant({ spots, places, lines })   // each optional; null takes the variant away again
//     spots:  giver name -> where she stands, in words ("the Quad market"), in place of GIVER_SPOTS
//     places: giver name -> the landmark she stands at ("The Quad"), in place of turnin.js GIVER_PLACES
//     lines:  { handIn: { <quest id>: { before, after } },            in place of HAND_IN entries
//               cranes: { ask, remind, handIn },                      in place of STORY_CRANES texts
//               quests: { <quest id>: { ask?, handIn? } } }           in place of STORY_QUESTS texts
// A key the variant does not have keeps the game's own words.
let variant = null;

export function setStoryVariant(v) {
  variant = v && typeof v === 'object' ? v : null;
}

export function storyVariant() {
  return variant;
}
