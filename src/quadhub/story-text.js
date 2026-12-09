// Quad market variants of the story tables in src/mmo/story/data.js and src/mmo/story/turnin.js. Pure data.
// Keys match the source tables verbatim so those files can read a square variant when the market switch is on.
//
// Audited building-bound or old-spot lines in src/mmo/story/data.js (22 rewritten lines across 12 quest entries):
//   HAND_IN (8 lines across 5 quests):
//     advising.after[0], library.before[0], the-joe.before[0], the-joe.after[0],
//     lawlor.before[0], lawlor.after[0], planetarium.before[0], planetarium.after[0]
//   STORY_CRANES (3 lines):
//     ask, remind[1], handIn[2]
//   STORY_QUESTS (11 lines across 6 quests):
//     story-fireside.ask, story-fireside.handIn[3],
//     story-stairs.ask, story-stairs.handIn[3],
//     story-ducks.ask, story-ducks.handIn[0],
//     story-firsttour.handIn[3],
//     story-trail.ask, story-trail.handIn[2], story-trail.handIn[3],
//     story-box.ask

const MARKET_SPOT = 'the Quad market';
const QUAD_PLACE = 'The Quad';

/**
 * Replacement for GIVER_SPOTS (src/mmo/story/data.js) while the Quad market is active.
 * Note: src/mmo/story/turnin.js prefixes each entry with " at " ("Return to Nadia at the Quad market.").
 */
export const HUB_GIVER_SPOTS = Object.freeze({
  Clara: 'Morrill Hall',
  Devon: MARKET_SPOT,
  Hector: MARKET_SPOT,
  Maya: MARKET_SPOT,
  Nadia: MARKET_SPOT,
  Sam: MARKET_SPOT,
  Jordan: MARKET_SPOT,
  Tessa: MARKET_SPOT,
  Kenji: MARKET_SPOT,
  Marcus: MARKET_SPOT,
});

/**
 * Replacement for GIVER_PLACES (src/mmo/story/turnin.js) while the Quad market is active.
 * Clara stays at Morrill Hall; every moved giver's fallback place is "The Quad", so errands at their old
 * buildings read "Return to <giver>".
 */
export const HUB_GIVER_PLACES = Object.freeze({
  Clara: 'Morrill Hall',
  Devon: QUAD_PLACE,
  Hector: QUAD_PLACE,
  Maya: QUAD_PLACE,
  Nadia: QUAD_PLACE,
  Sam: QUAD_PLACE,
  Jordan: QUAD_PLACE,
  Tessa: QUAD_PLACE,
  Kenji: QUAD_PLACE,
  Marcus: QUAD_PLACE,
});

/**
 * Rewritten story lines for src/mmo/story/data.js while the Quad market is active, keyed identically to
 * HAND_IN, STORY_CRANES and STORY_QUESTS (by quest id). Every entry carries complete arrays so a caller can
 * either replace or shallow-merge by key.
 */
export const HUB_STORY_LINES = Object.freeze({
  handIn: Object.freeze({
    advising: Object.freeze({
      before: Object.freeze(['Now you know where the Pennington Center door is. That alone puts you ahead of most first-years.']),
      after: Object.freeze(['When a class gets hard, go to the Pennington Center first. Nobody does college alone.']),
    }),
    library: Object.freeze({
      before: Object.freeze(['Found yourself a study spot at the Knowledge Center? Good. Go back and stay as long as you like.']),
      after: Object.freeze(['If a book is not on the shelf, ask. The robots fetch it.']),
    }),
    'the-joe': Object.freeze({
      before: Object.freeze(['You found the Joe! First drink is on me next time you stop in. Kidding. Mostly.']),
      after: Object.freeze(['Stop by the Joe any time. Everybody ends up there sooner or later.']),
    }),
    lawlor: Object.freeze({
      before: Object.freeze(['You found the arena. Good. That is where the Wolf Pack basketball teams play.']),
      after: Object.freeze(['Catch a game over there some night.']),
    }),
    planetarium: Object.freeze({
      before: Object.freeze(['You saw the planetarium! Strange shape on that roof, right?']),
      after: Object.freeze(['Go back to the planetarium some night. The projector fills the whole sky, horizon to horizon.']),
    }),
  }),

  cranes: Object.freeze({
    ask: 'Check the courtyards and doorways around central campus, pick up three Paper Cranes, then bring them back to Nadia at the Quad market.',
    remind: Object.freeze([
      'Any luck? I need three Paper Cranes.',
      'They turn up in the courtyards and doorways around central campus. Bring them back to me at the Quad market.',
    ]),
    handIn: Object.freeze([
      'Three more! Thank you. That makes forty-one on my book-return cart this month, and nobody ever claims them.',
      'Look, there is tiny writing inside this wing: "#212. The Joe, by the fire, Tuesdays." Somebody is numbering them.',
      'Sam works at the Joe and sees everyone who sits by those fireplaces. Would you ask Sam at the cocoa stall what Sam has noticed? I will keep these safe.',
    ]),
  }),

  quests: Object.freeze({
    'story-fireside': Object.freeze({
      ask: 'Nadia found a crane that says "#212. The Joe, by the fire, Tuesdays." Ask Sam at the Quad market cocoa stall what Sam has noticed.',
      handIn: Object.freeze([
        'The crane person? Everyone asks. The Joe has four fireplaces, and every Tuesday somebody takes the corner seat with a chai and a stack of square paper.',
        'Folds one, sets it on the mantel, walks off. Never says a word. Great tipper, though.',
        'Last week one was under the tip jar: "#388. Where we raced the stairs until our legs gave up."',
        'Stairs... the Wiegand Fitness Center has stadium stairs. Jordan teaches there and never forgets a face. Ask Jordan on the square.',
      ]),
    }),
    'story-stairs': Object.freeze({
      ask: 'A crane talks about racing the stairs. Ask Jordan, the fitness instructor, at the Quad market.',
      handIn: Object.freeze([
        'Stairs and paper cranes? Oh, I know exactly who you mean. Two first-years raced the stadium stairs every morning last fall.',
        'Same deal every time: whoever lost folded a paper crane. One of them lost a lot. A lot a lot.',
        'This semester only one comes in. Quiet. Leaves a crane on the indoor track rail after every run.',
        'The newest one says: "#517. Where the ducks judged us." That has to be the lake. Hector tends it every day; ask Hector at the Quad market.',
      ]),
    }),
    'story-ducks': Object.freeze({
      ask: 'The latest crane reads "#517. Where the ducks judged us." Ask Hector, the groundskeeper, at the Quad market.',
      handIn: Object.freeze([
        'Judged by ducks, eh? Sounds right. Two students had a picnic by the lake in September and the ducks took the whole sandwich. Loudest laugh I heard all year.',
        'Cranes? I fish them out of the reeds before they get soggy. Got a shoebox of them on my cart. The swans keep trying to eat them.',
        'This one came in yesterday: "#640. Where it all began for us."',
        'Where it all began... that is Morrill Hall, the first building on campus. Clara gives tours there. Clara knows everybody.',
      ]),
    }),
    'story-firsttour': Object.freeze({
      handIn: Object.freeze([
        'You are following the cranes! On my very first tour last year, two new students got lost behind Morrill Hall and found each other instead. Best friends ever since.',
        'One of them graduates early, at winter commencement in Lawlor Events Center. The other is folding a thousand paper cranes. An old story says a thousand cranes earn one wish.',
        'Each crane is numbered and left at a place they shared, a trail for the big day. Only... people keep picking them up. People like us.',
        'Tessa from Lawlor is in on the plan. Go and see her at the Quad market before the trail falls apart!',
      ]),
    }),
    'story-trail': Object.freeze({
      ask: 'Clara says Tessa from Lawlor knows the plan. Go and talk to her at the Quad market.',
      handIn: Object.freeze([
        'You are the one asking about the cranes! Thank goodness. The folder came by this morning in a total panic.',
        "Nine hundred ninety-nine cranes folded, and half the trail went missing: on Nadia's cart, in Hector's shoebox, behind Sam's tip jar.",
        'The graduate walks into Lawlor Events Center for commencement. I am saving a spot by the entrance for a box of cranes, so the wish still happens.',
        'Nadia has been keeping every crane she found. Would you ask her for them and bring them back to me at the Quad market?',
      ]),
    }),
    'story-box': Object.freeze({
      ask: 'Ask Nadia at the Quad market for the cranes she kept, then bring them to Tessa on the square.',
    }),
  }),
});
