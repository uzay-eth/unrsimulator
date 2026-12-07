// Loads the image files of the photographed materials as three.js textures (docs/wave2/speed).
//
// An <img> texture is decoded by the browser at the moment three.js uploads it: on the main thread, inside a frame of
// play. Measured on an Apple M2 Ultra (Chromium 159, Metal): 14 to 22 ms per megapixel, so 60 to 90 ms for one
// 2048x2048 colour map. createImageBitmap() decodes in the browser's own threads before its promise resolves, and
// uploading the finished bitmap takes a few milliseconds. Same pixels on the GPU: the bitmap is made with
// imageOrientation 'flipY' (what UNPACK_FLIP_Y does for an <img>; WebGL ignores that flag for a bitmap, hence
// texture.flipY = false), no premultiplied alpha, no colour conversion, exactly what three.js asks for an <img>.
//
// A decoded bitmap holds width x height x 4 bytes (440 MB for all the high-quality maps), so it is closed as soon as
// the texture is on the GPU. A closed bitmap cannot be uploaded a second time, which three.js does after a lost
// graphics context comes back; restore() therefore puts every such texture back into the state of a texture whose
// picture has not arrived yet (no image, version 0: three.js uploads nothing for it and draws black, as it does for
// its own TextureLoader's textures while they load) and decodes its file again (from the browser's cache), in place:
// whoever holds the texture object, a material or a copy of a material, gets the picture back.
//
// Browsers: the bitmap path is used where three.js's own GLTFLoader uses it (not Safari before 17, not Firefox before
// 98), and only after this browser has shown, once, on the game's own WebGL context, that it gives the same texture:
// three 16x16 test pictures (a lossy WebP without alpha, as every material image is; a lossy one with alpha and a
// lossless one with alpha, as the people's images are) are uploaded as an <img> and as a bitmap, the way three.js
// uploads them, turned and not turned, both are read back, and every byte must be equal. Anywhere else, and on any
// failure, the texture is loaded through THREE.TextureLoader as before.
//
// load(url) gives a texture for a material that expects the image turned upside down at upload (three.js's default,
// flipY); load(url, { flip: false }) one for a model's UV layout (glTF: not turned).

export const BITMAP_OPTIONS = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
export const BITMAP_OPTIONS_UPRIGHT = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };

// The test pictures, 16x16, none the same upside down: lossy without alpha (174 bytes), lossy with alpha (260),
// lossless with alpha (908). No colour profile in any, as in the game's images.
export const TEST_PICTURES = [
  'UklGRqYAAABXRUJQVlA4IJoAAAAQAwCdASoQABAAAUAmJbACdLoB+AH4gIIfIhAvxkgnffAA/kmr6taeN5e6hy0trld6iWJZx2FiPQfn+pc6ry3PqCneYzf8Cojf6StB+/0J3Dbky5W5t8YN7Yr6YAeCvB5CZL+bOC4P/5/PGE3aDHafNfBHd7h0dN/GahdJh5/+hX7cTx1YcIcQRd41PvtgpoD44tpZUGAYAAAA',
  'UklGRvwAAABXRUJQVlA4WAoAAAAQAAAADwAADwAAQUxQSCkAAAAFL6AQAAIkiTyyzPk8IiKQU4aaAEiYLKD+s386PgpE9H8C/nTbFDVsAABWUDggrAAAALADAJ0BKhAAEAABQCYlsAJ0Pf/yRX9nSZm+IJxAOCv5/bjdC1QAAM4rprny7uQ+04n/Z7zurJlQXZpnCTrYt6axTltKrjYcF9LbIis0vr5hrPujZcgp3uAH6o+Z5heyHShEyiFuxRlj6d+9uy9we/CN/z5jaaAvl//my1fT7/6aK07xT60LC7fcn0EgnSNUM///gzOPy+Aslmf5nI9YX/tIYDaFOv4Dz7n04AA=',
  'UklGRoQDAABXRUJQVlA4THcDAAAvD8ADEP8Hx9a2xUmwSZf53m/6ifyzEGw/UBKvcCl1BU6XCnfpoeXke3/cnR4WAdW2tmXKIU6b93lwd4dI1Er0yA25QyOSiEQS0V3izDvcgcNaUGzbep58Ud+778t3v19nAAmMgOA6ksUAenXo3sFWVyULhy7pzTEEZMIAePEsM23bJi1F6jVIy97r4oMICABAAAACwPR/+5Qgg6coxQOBEmTwfh9X91JV21r3K0VFQAgoEAIKKHB5V+iukBV8uTo+/qNpq+VbjhZBKEoQQhAhBLH/NlHwmcsHJWkxKPh0NZ081L+LaQEqAgQPKAEANC7mM5GrWBRRkStZvjqTpGURmSsC/wCQowMAECAAAkDjbDs6j8WawvtsXhVJzmVRURQt3Y5Hfyoq09fRo6gQL0uX4gEFlOLNnI/lg1z+RSUlJws3/aikqLypd6sYSW30gwIKxHQoIAgAAoyezlQSmWn5bhCLVDRNpFUSTeawoiKK5gfuKQooRWRpEZQgFDV2vFixOmJQIS1vmixZRUdmWr75bcCJVzQ/dgiAAgIAiGmJUAK0n5xlQa5iXUVkruq8K0cRVeFyLrpiaboNAAAAALK0AQXE59Ft9BeKOu/L+ahoipK0vKiQFiOik8PxF4oACgAAQeVoUeBzZyGLxJtcWl5UyGEUUdR518+LTHQxc01QCiggABBZOgCcHO5EkytbFJmo624QRRS5tKjkfGkXEAoIAAAAgJi2s5WrKKIoSctErmzRUfozl6nibfYNgP/rm2sxKoIvV/DpMlH609Wy/ADAHxBATe2NVi+w/k/XIBwUAgBA2LZt27Zt27Zt27Zt27Zt29qI6H8AQCAR0AupWfgkFLVN7py9AEIiEzIIq1v6Jha3T62evwJBoRAximhY+SWVNAyvXbwBQ6MSM4lqWvtH5zaOrF++g8CgkTCLadl4xOQ1jW5cfYDCopOyiCubesbmN49tXn+CwWGQsQqomHnFFbSMb918gcNj4tMJqpp7xxe2Tmzffv//Pp3uz/fXl6eHu9vry/P/Pd8fLg11VWVFBTkZKUlx/Twcr8z01OSkhLiY6Mjw0D6e7M311ZWlhbnZ6cnxsVPeHSwOdlZmRgY6GipKclLjHS1Pd1dnJwc7G2tLc9OQY+/O9taWpoa62urK8rJR4CAuDHRUZEQEOBgoSHBQ4WIhAAA=',
];

/** The user-agent rule of three.js's GLTFLoader (r170) for handing bitmaps to WebGL. */
export function bitmapsAllowed(userAgent, hasCreateImageBitmap) {
  if (!hasCreateImageBitmap || typeof userAgent !== 'string') return false;
  const isSafari = /^((?!chrome|android).)*safari/i.test(userAgent);
  const safariVersion = isSafari ? Number(userAgent.match(/Version\/(\d+)/)?.[1] ?? -1) : -1;
  const firefoxVersion = Number(userAgent.match(/Firefox\/([0-9]+)\./)?.[1] ?? -1);
  if (isSafari && safariVersion < 17) return false;
  if (userAgent.includes('Firefox') && firefoxVersion < 98) return false;
  return true;
}

/**
 * Uploads `image` (an <img>, as three.js does for a texture with flipY = `flip`) and `bitmap` (made with
 * BITMAP_OPTIONS when `flip`, BITMAP_OPTIONS_UPRIGHT when not; never turned at upload) to two textures of this
 * WebGL 2 context, reads both back and says whether every byte is the same. Also false when the picture read back is
 * the same turned the other way (then the check proves nothing) or the context is lost. Leaves the context's bindings
 * and pixel-store settings as they were.
 */
export function sameOnGpu(gl, image, bitmap, flip = true) {
  if (!gl || typeof gl.texStorage2D !== 'function' || gl.isContextLost?.()) return false;
  const w = image?.width, h = image?.height;
  if (!w || !h || bitmap?.width !== w || bitmap?.height !== h) return false;
  const was = {
    texture: gl.getParameter(gl.TEXTURE_BINDING_2D), draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    flip: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL), premultiply: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
    convert: gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL), align: gl.getParameter(gl.UNPACK_ALIGNMENT),
  };
  const frame = gl.createFramebuffer(), textures = [];
  // as three.js r170 uploads a 2D texture: its pixel-store flags, texStorage2D, texSubImage2D
  const onGpu = (source, flipY) => {
    const texture = gl.createTexture();
    textures.push(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const bytes = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    return bytes;
  };
  const equal = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
  try {
    const want = onGpu(image, flip), got = onGpu(bitmap, false), otherWay = onGpu(image, !flip);
    return !gl.isContextLost?.() && equal(want, got) && !equal(want, otherWay);
  } catch {
    return false;
  } finally {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, was.draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was.read);
    gl.bindTexture(gl.TEXTURE_2D, was.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, was.flip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, was.premultiply);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, was.convert);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, was.align);
    gl.deleteFramebuffer(frame);
    for (const t of textures) gl.deleteTexture(t);
  }
}

/** Does this browser, on this context, give the same texture from a bitmap as from an <img>? Never throws. */
export async function sameAsImage(env, gl) {
  try {
    for (const picture of TEST_PICTURES) {
      const text = env.atob(picture), bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      const blob = new env.Blob([bytes], { type: 'image/webp' });
      const image = await env.image(blob);
      for (const flip of [true, false]) {
        const bitmap = await env.createImageBitmap(blob, flip ? BITMAP_OPTIONS : BITMAP_OPTIONS_UPRIGHT);
        try { if (!sameOnGpu(gl, image, bitmap, flip)) return false; } finally { bitmap.close?.(); }
      }
    }
    return true;
  } catch {
    return false;
  }
}

function browserEnv() {
  const g = globalThis;
  if (typeof g.createImageBitmap !== 'function' || typeof g.fetch !== 'function' || typeof g.Blob !== 'function') return null;
  if (typeof g.Image !== 'function' || typeof g.URL?.createObjectURL !== 'function' || typeof g.atob !== 'function') return null;
  const image = (blob) => new Promise((resolve, reject) => {
    const url = g.URL.createObjectURL(blob), img = new g.Image();
    img.onload = () => { g.URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { g.URL.revokeObjectURL(url); reject(new Error('test picture')); };
    img.src = url;
  });
  return { createImageBitmap: g.createImageBitmap.bind(g), fetch: g.fetch.bind(g), Blob: g.Blob, atob: g.atob.bind(g), image, userAgent: g.navigator?.userAgent };
}

function imageTexture(THREE, url) {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.load(url, resolve, undefined, (err) => reject(err instanceof Error ? err : new Error(`Texture load failed: ${url}`)));
  });
}

/**
 * @param {typeof import('three')} THREE
 * @param {() => (WebGL2RenderingContext|null|undefined)} [getGl] the game's WebGL context, asked for at the first load;
 *   without one every texture comes through <img>
 * @param {object|null} [env] the browser pieces used (tests pass their own); null or missing pieces: images only
 * @returns {{ load(url: string, opts?: { flip?: boolean }): Promise<import('three').Texture>, restore(onPicture?: (texture: import('three').Texture, stillWanted: () => boolean) => void): number, usesBitmaps(): Promise<boolean>, live(): number }}
 */
export function createTextureLoading(THREE, getGl = null, env = browserEnv()) {
  // asked once, at the first load: the renderer exists by then
  let answer = null;
  const usesBitmaps = () => (answer ||= (env && getGl && bitmapsAllowed(env.userAgent, true)
    ? Promise.resolve().then(() => sameAsImage(env, getGl())).catch(() => false)
    : Promise.resolve(false)));
  // textures made from a bitmap that are still in use: texture -> { url, closed }
  const made = new Map();

  async function decode(url, flip) {
    const res = await env.fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return env.createImageBitmap(await res.blob(), flip ? BITMAP_OPTIONS : BITMAP_OPTIONS_UPRIGHT);
  }

  const contextLost = () => { try { return !!getGl?.()?.isContextLost?.(); } catch { return false; } };

  // the texture takes this bitmap; once three.js has uploaded it, the decoded copy goes
  function give(tex, state, bitmap) {
    state.closed = false;
    tex.image = bitmap;
    tex.onUpdate = () => {
      if (tex.image !== bitmap) return;
      // an "upload" on a lost graphics context put nothing on the GPU: the picture is kept for the upload that
      // three.js does again once the context is back
      if (contextLost()) return;
      tex.onUpdate = null;
      state.closed = true;
      bitmap.close?.();
    };
  }

  async function bitmapTexture(url, flip) {
    const bitmap = await decode(url, flip);
    const tex = new THREE.Texture();
    tex.flipY = false; // the bitmap is already the right way up for its use
    const state = { url, flip, closed: false, again: 0 };
    give(tex, state, bitmap);
    tex.needsUpdate = true; // as THREE.TextureLoader does: a caller that changes nothing on it still gets it uploaded
    made.set(tex, state);
    tex.addEventListener('dispose', () => {
      made.delete(tex);
      tex.onUpdate = null;
      if (!state.closed) { state.closed = true; tex.image?.close?.(); }
    });
    return tex;
  }

  return {
    /** flip: true (default) for a texture three.js would turn at upload (flipY), false for a model's UV layout. */
    async load(url, { flip = true } = {}) {
      if (await usesBitmaps()) {
        try { return await bitmapTexture(url, flip); } catch { /* the image path below, as before */ }
      }
      const tex = await imageTexture(THREE, url);
      if (!flip) tex.flipY = false;
      return tex;
    },
    /**
     * After a lost graphics context came back. Returns how many textures are being decoded again. onPicture(texture,
     * stillWanted) is called for each when its picture is back; stillWanted() says whether it is still in use then.
     */
    restore(onPicture) {
      let n = 0;
      for (const [tex, state] of made) {
        if (!state.closed) continue; // not uploaded yet: its bitmap is still there
        n++;
        tex.onUpdate = null;
        tex.image = null;
        tex.version = 0; // "no picture yet": nothing is uploaded for it until needsUpdate below
        const turn = ++state.again;
        decode(state.url, state.flip).then((bitmap) => {
          if (!made.has(tex) || state.again !== turn) { bitmap.close?.(); return; }
          give(tex, state, bitmap);
          tex.needsUpdate = true;
          onPicture?.(tex, () => made.has(tex) && state.again === turn && tex.image === bitmap);
        }, () => { /* it stays without a picture; the next quality change or reload brings it back */ });
      }
      return n;
    },
    usesBitmaps,
    live: () => made.size,
  };
}
