// How sharp the picture is drawn on a phone (the "low" quality level, which has no anti-aliasing).
// A phone's screen has two to three device pixels per CSS pixel. Drawn at one pixel per CSS pixel, every edge is a
// staircase of 3 x 3 blocks; drawn at 1.5, the picture has 2.25 times the pixels. What a phone can afford differs from
// phone to phone, so the picture starts at the sharpest step and comes down one step at a time, and only down, on a
// phone that keeps missing its frames with it: the last step is the one every phone had before (1).
// No DOM and no renderer here: the engine feeds it the frame times and applies the step it returns.
export const PHONE_RATIOS = [1.5, 1.25, 1]; // pixels drawn per CSS pixel (never more than the screen has), sharpest first
export const PHONE_SLOW_MS = 20;     // a frame longer than this missed the screen's 60 Hz beat
export const PHONE_GRACE_S = 8;      // the first seconds of play build the campus around the player: not counted
export const PHONE_SLOW_FOR_S = 2;   // slow frames must outweigh fast ones two to one for this long
export const PHONE_SETTLE_S = 3;     // after a step, the new size gets this long before frames are counted again

export function createPhoneRes({ ratios = PHONE_RATIOS } = {}) {
  let i = 0, played = 0, slow = 0;
  return {
    get ratio() { return ratios[i]; },
    get atFloor() { return i >= ratios.length - 1; },
    /** One frame while the game is playing and the page is visible; rawDt in seconds. -> the new ratio when the picture
     *  steps down with this frame, else null. A gap of half a second or more (the tab was away, a long load) is not a
     *  frame. */
    frame(rawDt) {
      if (i >= ratios.length - 1 || !(rawDt > 0) || rawDt >= 0.5) return null;
      played += rawDt;
      if (played < PHONE_GRACE_S) return null;
      slow = rawDt * 1000 > PHONE_SLOW_MS ? slow + rawDt : Math.max(0, slow - rawDt * 2);
      if (slow <= PHONE_SLOW_FOR_S) return null;
      slow = 0; played = PHONE_GRACE_S - PHONE_SETTLE_S;
      i++;
      return ratios[i];
    },
  };
}
