// Where the academic advisor stands, in words. Her desk is at the Pennington Student Achievement Center. Another
// module may give her a place somewhere else (src/npc/places.js) together with the words for it; then every text that
// sends a player to her uses those words. Without a given place each text reads exactly as before.
import { npcPlace } from '../../../npc/places.js';
import { ADVISOR_NPC } from '../../../../shared/advisor.js';

const CENTER = 'Pennington Student Achievement Center';
// words of a given place: { where: 'the … stall on …', pin: short place of the map pin, desk: the line under her
// name, welcome: how she opens }
const word = (key) => { const w = npcPlace(ADVISOR_NPC.id)?.words?.[key]; return typeof w === 'string' && w ? w : null; };

/** Does she stand somewhere other than her desk right now? */
export const advisorMoved = () => !!npcPlace(ADVISOR_NPC.id);
/** "the Pennington Student Achievement Center" (`the: false` leaves the article out), or the given place. */
export const advisorWhere = ({ the = true } = {}) => word('where') || (the ? `the ${CENTER}` : CENTER);
/** The short place of her map pin and tracker. */
export const advisorPinPlace = () => word('pin') || 'PSAC';
/** The line under her name in the advising window. */
export const advisorDeskLine = () => `Exploratory & Pre-Professional Advising · ${word('desk') || CENTER}`;
/** How she opens. */
export const advisorWelcome = () => word('welcome') || `Welcome to Advising at the ${CENTER}!`;
