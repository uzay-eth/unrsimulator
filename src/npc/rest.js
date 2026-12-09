// A hidden body costs time every frame: the renderer brings the world matrix of every object in the scene up to
// date, bone by bone, whether it is drawn or not. A character who stands hidden (out of view, or shown as a flat
// picture on the Quad) is put to rest instead: its matrices are brought up to date once, then left alone until it
// is shown again, moves, or is needed for a picture.
const REST = function restingBody() {};

/** Put a body to rest (true) or wake it (false). Waking brings every matrix under it up to date at once. */
export function restBody(obj, rest) {
  if (!obj || typeof obj.updateMatrixWorld !== 'function') return;
  if (rest) {
    if (obj.updateMatrixWorld === REST) return;
    obj.updateMatrixWorld(true);
    obj.updateMatrixWorld = REST;
  } else if (obj.updateMatrixWorld === REST) {
    delete obj.updateMatrixWorld;
    obj.updateMatrixWorld(true);
  }
}

export function bodyRests(obj) {
  return !!obj && obj.updateMatrixWorld === REST;
}
