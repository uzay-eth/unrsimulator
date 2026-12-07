// Wave 3B STORY: the quest givers' turn-in lines and a short campus storyline, "The Thousandth Crane".
// Pure data (no DOM, no Three.js). The people in the story are invented; nobody here is a real UNR student or staff
// member. Campus facts used in lines are the ones already sourced in docs/NPC-FACTS.md (section in the comment).
// Lines are short so one fits a phone screen; every line waits for Next.

/** The ten campus characters (src/npc/talkables.js ids) who give quests, by the name a quest uses as `giver`. */
export const GIVER_IDS = {
  Clara: 'morrill-tour-guide',
  Devon: 'mackay-geology-student',
  Hector: 'lake-groundskeeper',
  Maya: 'psac-peer-tutor',
  Nadia: 'kc-librarian',
  Sam: 'jcsu-barista',
  Jordan: 'wiegand-fitness-instructor',
  Tessa: 'lawlor-ticket-taker',
  Kenji: 'planetarium-volunteer',
  Marcus: 'stadium-coach',
};

/** Where each giver stands, in words, for "Return to Nadia at the Knowledge Center". */
export const GIVER_SPOTS = {
  Clara: 'Morrill Hall',
  Devon: 'the John Mackay statue',
  Hector: 'Manzanita Lake',
  Maya: 'the Pennington Center',
  Nadia: 'the Knowledge Center',
  Sam: 'the Joe',
  Jordan: 'the Wiegand Fitness Center',
  Tessa: 'Lawlor Events Center',
  Kenji: 'the Planetarium',
  Marcus: 'Mackay Stadium',
};

// What each giver says when you come back with the errand done. A quest's own `fact` (sourced) is said in between.
export const HAND_IN = {
  'first-building': {
    before: ['You found it! Morrill Hall, right on the Quad.'],
    after: ['Every tour I give starts on these steps. Now yours has too.'],
  },
  keck: {
    before: ['Back already? Did you see the minerals inside Mackay Mines?'],
    after: ['I could talk about ores all day. Thanks for humouring me.'],
  },
  advising: {
    before: ['Now you know where the Pennington Center door is. That alone puts you ahead of most first-years.'],
    after: ['When a class gets hard, come here first. Nobody does college alone.'],
  },
  'first-meal': {
    before: ['You found Pack Place! Did you eat? You look like you ate.'],
    after: ['Next time bring me a cookie. Tour guides run on cookies.'],
  },
  library: {
    before: ['Found yourself a study spot? Good. Stay as long as you like.'],
    after: ['If a book is not on the shelf, ask. The robots fetch it.'],
  },
  'the-joe': {
    before: ['Welcome to the Joe! First drink is on me. Kidding. Mostly.'],
    after: ['Come by any time. Everybody ends up here sooner or later.'],
  },
  workout: {
    before: ['You made it to the Fitness Center! Feel that? That is your legs thanking you.'],
    after: ['See you on the stairs. No excuses.'],
  },
  lawlor: {
    before: ['You found the arena. Good. This is where the Wolf Pack basketball teams play.'],
    after: ['Come back for a game some night.'],
  },
  planetarium: {
    before: ['You came! Look up at that roof. Strange shape, right?'],
    after: ['Come back some night. The projector fills the whole sky, horizon to horizon.'],
  },
  stadium: {
    before: ['Made the climb, did you? Catch your breath.'],
    after: ['The field sits 4,610 feet above sea level. No wonder you are out of breath.'],
  },
  'collect-pebbles': {
    before: ['Three Lake Pebbles, smooth ones too. Thank you.'],
    after: ['I line the flower beds with them. Next time you pass, look for yours.'],
  },
  'collect-cones': {
    before: ['Three Pine Cones! Perfect.'],
    after: ['They go on my windowsill. Geology students like a little green too.'],
  },
};

// The storyline. Quest 1 is the existing cranes quest (giver Nadia); the rest follow it in the quest line.
// kind 'talk': walk to the giver and talk (the objective is the talk itself).
// kind 'fetch': talk to `fetchFrom` first (she hands you something), then bring it to the giver.
export const CRANES_ID = 'collect-cranes';

export const STORY_CRANES = {
  title: 'Nadia needs three paper cranes',
  ask: 'Check the courtyards and doorways around central campus, pick up three Paper Cranes, then bring them back to Nadia at the Knowledge Center.',
  remind: [
    'Any luck? I need three Paper Cranes.',
    'They turn up in the courtyards and doorways around central campus. Bring them to me here.',
  ],
  handIn: [
    'Three more! Thank you. That makes forty-one on my book-return cart this month, and nobody ever claims them.',
    'Look, there is tiny writing inside this wing: "#212. The Joe, by the fire, Tuesdays." Somebody is numbering them.',
    'Sam at the Joe sees everyone who sits by those fireplaces. Would you ask what Sam has noticed? I will keep these safe.',
  ],
};

export const STORY_QUESTS = [
  {
    id: 'story-fireside', kind: 'talk', after: CRANES_ID,
    giver: 'Sam', role: 'barista', place: 'Joe Crowley Student Union', xp: 60,
    title: 'Tuesdays by the fire',
    ask: 'Nadia found a crane that says "#212. The Joe, by the fire, Tuesdays." Ask Sam, the barista at the Joe Crowley Student Union, what Sam has noticed.',
    // NPC §6: four fireplaces
    handIn: [
      'The crane person? Everyone asks. The Joe has four fireplaces, and every Tuesday somebody takes the corner seat with a chai and a stack of square paper.',
      'Folds one, sets it on the mantel, walks off. Never says a word. Great tipper, though.',
      'Last week one was under the tip jar: "#388. Where we raced the stairs until our legs gave up."',
      'Stairs... the Wiegand Fitness Center has stadium stairs. Jordan teaches there and never forgets a face.',
    ],
  },
  {
    id: 'story-stairs', kind: 'talk', after: 'story-fireside',
    giver: 'Jordan', role: 'fitness instructor', place: 'E. L. Wiegand Fitness Center', xp: 70,
    title: 'Race you to the top',
    ask: 'A crane talks about racing the stairs. Ask Jordan, the fitness instructor at the E. L. Wiegand Fitness Center.',
    // NPC §7: stadium stairs and an indoor running track
    handIn: [
      'Stairs and paper cranes? Oh, I know exactly who you mean. Two first-years raced the stadium stairs every morning last fall.',
      'Same deal every time: whoever lost folded a paper crane. One of them lost a lot. A lot a lot.',
      'This semester only one comes in. Quiet. Leaves a crane on the indoor track rail after every run.',
      'The newest one says: "#517. Where the ducks judged us." That has to be the lake. Hector is down there every day.',
    ],
  },
  {
    id: 'story-ducks', kind: 'talk', after: 'story-stairs',
    giver: 'Hector', role: 'groundskeeper', place: 'Manzanita Lake', xp: 70,
    title: 'What the ducks saw',
    ask: 'The latest crane reads "#517. Where the ducks judged us." Ask Hector, the groundskeeper at Manzanita Lake.',
    handIn: [
      'Judged by ducks, eh? Sounds right. Two students had a picnic here in September and the ducks took the whole sandwich. Loudest laugh I heard all year.',
      'Cranes? I fish them out of the reeds before they get soggy. Got a shoebox of them on my cart. The swans keep trying to eat them.',
      'This one came in yesterday: "#640. Where it all began for us."',
      'Where it all began... that is Morrill Hall, the first building on campus. Clara gives tours there. Clara knows everybody.',
    ],
  },
  {
    id: 'story-firsttour', kind: 'talk', after: 'story-ducks',
    giver: 'Clara', role: 'tour guide', place: 'Morrill Hall', xp: 80,
    title: 'Where it began for them',
    ask: '"#640. Where it all began for us." Ask Clara, the tour guide at Morrill Hall.',
    handIn: [
      'You are following the cranes! On my very first tour last year, two new students got lost behind Morrill Hall and found each other instead. Best friends ever since.',
      'One of them graduates early, at winter commencement in Lawlor Events Center. The other is folding a thousand paper cranes. An old story says a thousand cranes earn one wish.',
      'Each crane is numbered and left at a place they shared, a trail for the big day. Only... people keep picking them up. People like us.',
      'Tessa at Lawlor is in on the plan. Go and see her before the trail falls apart!',
    ],
  },
  {
    id: 'story-trail', kind: 'talk', after: 'story-firsttour',
    giver: 'Tessa', role: 'ticket-taker', place: 'Lawlor Events Center', xp: 90,
    title: 'Saving the trail',
    ask: 'Clara says Tessa at Lawlor Events Center knows the plan. Go and talk to her.',
    // NPC §8: Lawlor hosts winter commencement
    handIn: [
      'You are the one asking about the cranes! Thank goodness. The folder came by this morning in a total panic.',
      'Nine hundred ninety-nine cranes folded, and half the trail went missing: on Nadia\'s cart, in Hector\'s shoebox, behind Sam\'s tip jar.',
      'The graduate walks in through my doors for commencement. I am saving a spot by the entrance for a box of cranes, so the wish still happens.',
      'Nadia has been keeping every crane she found. Would you ask her for them and bring them here?',
    ],
  },
  {
    id: 'story-box', kind: 'fetch', after: 'story-trail',
    giver: 'Tessa', role: 'ticket-taker', place: 'Lawlor Events Center', xp: 150,
    fetchFrom: 'Nadia', fetchItem: 'Box of Paper Cranes',
    title: 'A box of cranes',
    ask: 'Ask Nadia at the Knowledge Center for the cranes she kept, then bring them to Tessa at Lawlor Events Center.',
    fetchLines: [
      'For the graduate? Of course. I knew those cranes were going somewhere important.',
      'Here: every one from my cart, plus Hector\'s shoebox and the one from Sam\'s tip jar. They all dropped theirs off this morning.',
      'Careful, the box is lighter than it looks. Off you go to Tessa, and come back and tell me how it ends!',
    ],
    handIn: [
      'You brought them! Let us count... nine hundred ninety-eight, nine hundred ninety-nine...',
      'Wait, there is one more at the bottom. No number. It says: "For whoever kept the trail going. Thank you."',
      'That makes a thousand. One wish. I would say the folder picked the right campus.',
    ],
  },
];

export const STORY_IDS = [CRANES_ID, ...STORY_QUESTS.map((q) => q.id)];
