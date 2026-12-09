// Talk lines for the ten campus characters while the Quad market is active. Pure data (no DOM, no three.js).
// Nine characters stand on the square, so lines 1 and 2 keep their sourced building facts from docs/NPC-FACTS.md
// without speaking from inside the building ("here" / "this"), and line 3 recommends the building to visit.
// Clara stays at Morrill Hall: lines 1 and 2 are unchanged, and line 3 points to the Quad market north of her steps.

const lines = (a, b, c) => Object.freeze([a, b, c]);

/** Three Talk lines per campus character id (src/npc/talkables.js). */
export const HUB_LINES = Object.freeze({
  'morrill-tour-guide': lines(
    'Welcome to Morrill Hall! The university moved from Elko to Reno in 1885, and this 1885–86 building was the first one built on campus.',
    'Originally it housed the entire university: offices, classrooms, the library and living quarters for the grounds keeper. It was listed on the National Register of Historic Places on May 1, 1974.',
    'Step north onto the tree-lined Quad to browse the Quad market, or keep walking north to the bronze John Mackay statue outside Mackay Mines.',
  ),
  'mackay-geology-student': lines(
    'The Mackay School of Mines building was presented to the university in June 1908 as a memorial to John Mackay, by his widow and son. His statue by Gutzon Borglum stands in front of it.',
    'Inside Mackay Mines is the W. M. Keck Museum, with early Nevada mining history, minerals, ores and fossils, plus a collection of Mackay family silver made by Tiffany & Co. in 1878.',
    'Walk north to the far end of the Quad to visit Mackay Mines and see the bronze John Mackay statue out front.',
  ),
  'lake-groundskeeper': lines(
    'Manzanita Lake was formed when the Orr irrigation ditch was dammed on Nov. 25, 1911. Today swans, ducks and even some turtles like to call it home.',
    'Manzanita Bowl, south of the ditch, is landfill that was brought in for the dam. For many years, people also enjoyed ice skating on Manzanita Lake.',
    'Take a stroll west from the Quad to visit Manzanita Lake and walk along the bank to spot the swans and ducks.',
  ),
  'psac-peer-tutor': lines(
    'The William N. Pennington Student Achievement Center opened in mid-February 2016. Its 78,000-square-foot building stands on the site of the former Getchell Building.',
    'Services inside the center include the Writing Center, Math Center, Tutoring Center, Career Studio, Advising Center and Disability Resource Center.',
    'Walk northwest from the Quad to visit the Pennington Student Achievement Center; the Tutoring Center is inside.',
  ),
  'kc-librarian': lines(
    'The Mathewson-IGT Knowledge Center opened in August 2008. It is a five-story, 295,000-square-foot building named for the Mathewson family and International Game Technology.',
    'Behind the scenes at the Knowledge Center, MARS, the Mathewson Automated Retrieval System, is a three-story storage space holding more than 800,000 items, fetched by robotic arms.',
    'Head north to visit the Mathewson-IGT Knowledge Center, explore its five stories and learn about the book robots inside.',
  ),
  'jcsu-barista': lines(
    'The Joe Crowley Student Union opened on November 16, 2007. It serves as the living room of campus, with cultural, educational, social and recreational programs.',
    'The Joe is LEED Silver certified, has lounge seating with four fireplaces, and offers 30,000+ square feet of conference and reception space.',
    'Head north past the Knowledge Center to visit the Joe Crowley Student Union and warm up by one of its four fireplaces.',
  ),
  'wiegand-fitness-instructor': lines(
    'The E. L. Wiegand Fitness Center opened in February 2017. The 108,000-square-foot building has four floors and cost $46 million.',
    'Inside the Fitness Center are a gym with three basketball courts, plus areas for weightlifting, cardio training, fitness classes, stadium stairs and an indoor running track.',
    'Head northwest to visit the E. L. Wiegand Fitness Center and check out its stadium stairs and indoor running track.',
  ),
  'lawlor-ticket-taker': lines(
    "Lawlor Events Center opened on November 4, 1983. It is northern Nevada's largest multi-purpose arena and home to the university's basketball teams.",
    'Its capacity is 12,000, including 11,536 multi-purpose seats. Besides basketball it hosts concerts, rodeos, conferences and winter commencement.',
    'Walk northwest up the hill to visit Lawlor Events Center and see the arena where basketball games and concerts take place.',
  ),
  'planetarium-volunteer': lines(
    'Fleischmann Planetarium was built in 1963 as the Fleischmann Atmospherium-Planetarium, the first planetarium in the U.S. with a 360-degree projector.',
    'Its building is a hyperbolic paraboloid designed by a Reno architect, and it is listed on the National Register of Historic Places.',
    'Climb northwest up the hillside to visit Fleischmann Planetarium and see its hyperbolic-paraboloid building up close.',
  ),
  'stadium-coach': lines(
    'Mackay Stadium opened on Oct. 1, 1966, on the northern part of campus, with 7,500 seats. It replaced the original Mackay Stadium, which stood in the bowl by Hilliard Plaza.',
    'The field sits at an elevation of 4,610 feet above sea level, and the stadium has been expanded several times since 1966.',
    'Walk up to the north end of campus to visit Mackay Stadium and take in the view of the field.',
  ),
});
