// The title screen's own buttons that the calm start panel presses (src/ui/title.js builds them). The help button
// carries `title-about` too (it shares that button's style), so the About selector must leave it out: with a plain
// `.title-about` the first match in the page is the help button, and "About this project" opened the help (fix job B).
export const TITLE_PLAY = '.btn-play';
export const TITLE_HELP = '.title-help';
export const TITLE_ABOUT = '.title-about:not(.title-help)';
