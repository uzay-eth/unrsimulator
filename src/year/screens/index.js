// Public entry for First Year screens (docs/year/CONTRACT.md).
// Loaded only when FIRST_YEAR (FIRST_YEAR=1) is enabled.
import './screens.css';
import './september.css'; // @september
import '../../paintn/paintn.css'; // @october
import './october.css'; // @october
import { halls as chapterHalls, colleges as chapterColleges, text as chapterText } from '../chapter/index.js';
import { createScreens } from './screens.js';

export function mountDoors(foot, opts = {}) {
  return createScreens(foot, {
    halls: chapterHalls,
    colleges: chapterColleges,
    text: chapterText,
    ...opts,
  });
}
