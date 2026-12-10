// Ten scripted talkable UNR landmark characters built with createAvatar(ctx, look).
// All facts are verified against public sources in docs/NPC-FACTS.md.
// No real persons, no likenesses, no official mascots, no UNR logos.

import * as THREE from 'three';
import { createAvatar } from '../avatar/index.js';
import { PALETTE } from '../atmosphere/palette.js';
import { angleDiff } from './rng.js';
import { isHubLocalId } from '../../shared/quad-hub-id.js';
import { restBody } from './rest.js';
import { findSafePoint, walkableY } from './graph.js';

const TALKABLE_SPECS = [
  {
    id: 'morrill-tour-guide',
    name: 'Clara',
    role: 'tour guide',
    level: 30,
    landmark: 'Morrill Hall',
    buildingId: 'w354410145',
    fallbackPos: [151.5, 574.5],
    // Stand centered on the south Quad concrete walkway right outside Morrill Hall's north veranda
    anchor(ctx, b) {
      if (b?.fp?.length) {
        let minz = Infinity, cx = 0;
        for (const [x, z] of b.fp) { cx += x; if (z < minz) minz = z; }
        cx /= b.fp.length;
        return [cx - 5.5, minz - 5.9];
      }
      return this.fallbackPos;
    },
    heading: Math.PI * 0.56, // facing NNW onto The Quad
    look: {
      skin: 0xebc29e,
      hair: 0x7b5233,
      hairStyle: 'ponytail',
      top: PALETTE.unrBlue,
      bottom: 0x7a6850,
      shoes: 0xebe8e0,
      hat: 'cap',
    },
    lines: [
      'Welcome to Morrill Hall! The university moved from Elko to Reno in 1885, and this 1885–86 building was the first one built on campus.',
      'Originally it housed the entire university: offices, classrooms, the library and living quarters for the grounds keeper. It was listed on the National Register of Historic Places on May 1, 1974.',
      'Head straight north up the tree-lined Quad and you will walk right up to the bronze John Mackay statue outside Mackay Mines.',
    ],
  },
  {
    id: 'mackay-geology-student',
    name: 'Devon',
    role: 'geology student',
    level: 24,
    landmark: 'Mackay Mines',
    buildingId: 'w354410110',
    fallbackPos: [127.6, 433.8],
    anchor(ctx) {
      const poi = ctx.findPlace?.('John Mackay');
      if (poi && Number.isFinite(poi.x) && Number.isFinite(poi.z)) {
        return [poi.x + 3.4, poi.z + 2.5];
      }
      return this.fallbackPos;
    },
    heading: -Math.PI * 0.62, // facing SSW toward Quad visitors & statue
    look: {
      skin: 0xd49c6e,
      hair: 0x452d1e,
      hairStyle: 'short',
      top: 0x2f684e,
      bottom: 0x465a73,
      shoes: 0x7a5c40,
      hat: 'none',
    },
    lines: [
      'The Mackay School of Mines building was presented to the university in June 1908 as a memorial to John Mackay, by his widow and son. His statue by Gutzon Borglum stands out front.',
      'Inside is the W. M. Keck Museum, with early Nevada mining history, minerals, ores and fossils, plus a collection of Mackay family silver made by Tiffany & Co. in 1878.',
      'Stroll southwest past the lawn toward Manzanita Lake; the groundskeeper down by the bank knows how an old irrigation ditch became the lake.',
    ],
  },
  {
    id: 'lake-groundskeeper',
    name: 'Hector',
    role: 'groundskeeper',
    level: 42,
    landmark: 'Manzanita Lake',
    fallbackPos: [47.5, 581.5],
    anchor(ctx, _b, lake) {
      if (lake) return [lake.maxx + 3.8, lake.cz - 4.0];
      return this.fallbackPos;
    },
    heading: Math.PI * 0.62, // facing NW toward the lake & approaching path walkers
    look: {
      skin: 0xb67b4d,
      hair: 0x1e1815,
      hairStyle: 'short',
      top: 0xd99b38,
      bottom: 0x4a5543,
      shoes: 0x242830,
      hat: 'beanie',
    },
    lines: [
      'Manzanita Lake was formed when the Orr irrigation ditch was dammed on Nov. 25, 1911. Today swans, ducks and even some turtles like to call it home.',
      'Manzanita Bowl, south of the ditch, is landfill that was brought in for the dam. For many years, people also enjoyed ice skating on this lake.',
      'Follow the footpaths north from the lake up to the Pennington Student Achievement Center, where student tutoring and advising services are found.',
    ],
  },
  {
    id: 'psac-peer-tutor',
    name: 'Maya',
    role: 'peer tutor',
    level: 26,
    landmark: 'Pennington Student Achievement Center',
    buildingId: 'w404106339',
    fallbackPos: [53.2, 353.0],
    anchor(ctx, b) {
      if (b?.fp?.length) {
        let maxx = -Infinity, cz = 0;
        for (const [x, z] of b.fp) { cz += z; if (x > maxx) maxx = x; }
        cz /= b.fp.length;
        return [maxx + 7.5, cz - 2.0];
      }
      return this.fallbackPos;
    },
    heading: -0.18, // facing ESE onto central campus plaza
    look: {
      skin: 0x8a5430,
      hair: 0x1e1815,
      hairStyle: 'curly',
      top: 0x5d4777,
      bottom: 0x2b394a,
      shoes: 0xebe8e0,
      hat: 'none',
    },
    lines: [
      'The William N. Pennington Student Achievement Center opened in mid-February 2016. Its 78,000-square-foot building stands on the site of the former Getchell Building.',
      'Services here include the Writing Center, Math Center, Tutoring Center, Career Studio, Advising Center and Disability Resource Center.',
      'Keep walking north to the Mathewson-IGT Knowledge Center — the librarian outside loves talking about the book robots inside.',
    ],
  },
  {
    id: 'kc-librarian',
    name: 'Nadia',
    role: 'librarian',
    level: 38,
    landmark: 'Mathewson-IGT Knowledge Center',
    buildingId: 'w354410128',
    fallbackPos: [-11.0, -37.2],
    // On the open plaza in front of the library's raised terrace, about 7 m out along the way she faces: the spot used
    // before (minx + 5.5, cz + 25) is inside the terrace's plinth, so only her name tag showed above it (wave 3B story,
    // she is the first quest giver players walk back to). server/year/campus.js 'kc' keeps the same spot.
    anchor(ctx, b) {
      if (b?.fp?.length) {
        let minx = Infinity, cz = 0;
        for (const [x, z] of b.fp) { cz += z; if (x < minx) minx = x; }
        cz /= b.fp.length;
        return [minx + 5.5 - 6.5, cz + 25.0 + 2.6];
      }
      return this.fallbackPos;
    },
    heading: -Math.PI * 0.88, // facing WSW across the library plaza
    look: {
      skin: 0xf7d7bd,
      hair: 0x993d24,
      hairStyle: 'bun',
      top: 0xa63a2b,
      bottom: 0x2c2e33,
      shoes: 0x242830,
      hat: 'none',
    },
    lines: [
      'The Mathewson-IGT Knowledge Center opened in August 2008. It is a five-story, 295,000-square-foot building named for the Mathewson family and International Game Technology.',
      'Behind the scenes, MARS — the Mathewson Automated Retrieval System — is a three-story storage space holding more than 800,000 items, fetched by robotic arms.',
      'Step just northwest across the plaza to the Joe Crowley Student Union — say hi to the barista out front.',
    ],
  },
  {
    id: 'jcsu-barista',
    name: 'Sam',
    role: 'barista',
    level: 22,
    landmark: 'Joe Crowley Student Union',
    buildingId: 'w354410080',
    fallbackPos: [3.2, -129.2],
    anchor(ctx, b) {
      if (b?.fp?.length) {
        let maxz = -Infinity, cx = 0;
        for (const [x, z] of b.fp) { cx += x; if (z > maxz) maxz = z; }
        cx /= b.fp.length;
        return [cx, maxz + 8.0];
      }
      return this.fallbackPos;
    },
    heading: -Math.PI * 0.5, // facing south toward KC plaza
    look: {
      skin: 0xd49c6e,
      hair: 0x452d1e,
      hairStyle: 'long',
      top: 0x262b33,
      bottom: 0x465a73,
      shoes: 0xebe8e0,
      hat: 'beanie',
    },
    lines: [
      'The Joe Crowley Student Union opened on November 16, 2007. It serves as the living room of campus, with cultural, educational, social and recreational programs.',
      'It is LEED Silver certified, has lounge seating with four fireplaces, and offers 30,000+ square feet of conference and reception space.',
      'Walk southwest across the plaza to the E. L. Wiegand Fitness Center — the instructor out front can tell you about its stadium stairs and indoor track.',
    ],
  },
  {
    id: 'wiegand-fitness-instructor',
    name: 'Jordan',
    role: 'fitness instructor',
    level: 32,
    landmark: 'E. L. Wiegand Fitness Center',
    buildingId: 'w499407239',
    fallbackPos: [-85.5, -92.5],
    anchor() {
      return this.fallbackPos;
    },
    heading: 0.68, // facing NE toward Student Union walkway
    look: {
      skin: 0x5c3720,
      hair: 0x1e1815,
      hairStyle: 'short',
      top: 0x1e5288,
      bottom: 0x2c2e33,
      shoes: 0x9e382b,
      hat: 'none',
    },
    lines: [
      'The E. L. Wiegand Fitness Center opened in February 2017. The 108,000-square-foot building has four floors and cost $46 million.',
      'Inside are a gym with three basketball courts, plus areas for weightlifting, cardio training, fitness classes, stadium stairs and an indoor running track.',
      'Head northwest up the hill past Virginia Street to the Lawlor Events Center, where basketball games and concerts fill the arena.',
    ],
  },
  {
    id: 'lawlor-ticket-taker',
    name: 'Tessa',
    role: 'ticket-taker',
    level: 28,
    landmark: 'Lawlor Events Center',
    buildingId: 'w354410094',
    fallbackPos: [-141.5, -196.5],
    anchor() {
      return this.fallbackPos;
    },
    heading: -0.72, // facing ESE toward approach footpaths
    look: {
      skin: 0xebc29e,
      hair: 0xd9b878,
      hairStyle: 'long',
      top: PALETTE.unrSilver,
      bottom: 0x2b394a,
      shoes: PALETTE.unrBlue,
      hat: 'cap',
    },
    lines: [
      'Lawlor Events Center opened on November 4, 1983. It is northern Nevada\'s largest multi-purpose arena and home to the university\'s basketball teams.',
      'Its capacity is 12,000, including 11,536 multi-purpose seats. Besides basketball it hosts concerts, rodeos, conferences and winter commencement.',
      'Keep climbing northwest up the hillside to Fleischmann Planetarium — the volunteer outside has a story about its hyperbolic-paraboloid building.',
    ],
  },
  {
    id: 'planetarium-volunteer',
    name: 'Kenji',
    role: 'astronomy volunteer',
    level: 35,
    landmark: 'Fleischmann Planetarium',
    buildingId: 'w354410066',
    fallbackPos: [-289.5, -303.5],
    anchor() {
      return this.fallbackPos;
    },
    heading: -Math.PI * 0.58, // facing SSW along approach path
    look: {
      skin: 0xf7d7bd,
      hair: 0x1e1815,
      hairStyle: 'short',
      top: 0x262b33,
      bottom: 0x8f7d65,
      shoes: 0x242830,
      hat: 'none',
    },
    lines: [
      'Fleischmann Planetarium was built in 1963 as the Fleischmann Atmospherium-Planetarium, the first planetarium in the U.S. with a 360-degree projector.',
      'Its building is a hyperbolic paraboloid designed by a Reno architect, and it is listed on the National Register of Historic Places.',
      'Follow the path northeast across the ridge to Mackay Stadium.',
    ],
  },
  {
    id: 'stadium-coach',
    name: 'Marcus',
    role: 'coach',
    level: 45,
    landmark: 'Mackay Stadium',
    fallbackPos: [-151.0, -349.5],
    anchor() {
      return this.fallbackPos;
    },
    heading: -Math.PI * 0.48, // facing SSE toward campus approach
    look: {
      skin: 0x8a5430,
      hair: 0xc8cdd4,
      hairStyle: 'short',
      top: PALETTE.unrBlue,
      bottom: 0x7a6850,
      shoes: 0xebe8e0,
      hat: 'cap',
    },
    lines: [
      'Mackay Stadium opened on Oct. 1, 1966, on the northern part of campus, with 7,500 seats. It replaced the original Mackay Stadium, which stood in the bowl by Hilliard Plaza.',
      'The field sits at an elevation of 4,610 feet above sea level, and the stadium has been expanded several times since 1966.',
      'Ready to loop back to where the Reno campus started? Head south down the paths to The Quad and Morrill Hall.',
    ],
  },
];

const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);

export class TalkableManager {
  constructor(ctx, graph) {
    this.ctx = ctx;
    this.items = [];
    this.anchors = [];
    this._tagList = []; // cached [{ x, y, z, name, role, level }] for talkables()
    this._time = 0;

    const waterAt = graph.waterAt;
    for (const spec of TALKABLE_SPECS) {
      const b = spec.buildingId ? ctx.building?.(spec.buildingId) : null;
      const raw = spec.anchor(ctx, b, graph.lake) || spec.fallbackPos;
      const [x, z] = findSafePoint(ctx, waterAt, raw[0], raw[1], 16, false);
      this._add(spec, x, z);
    }
  }

  // one person: the body, the name tag, the record a talk hands out
  _add(spec, x, z, avatarOpts) {
    const ctx = this.ctx;
    const y0 = walkableY(ctx, x, z);
    const y = Number.isFinite(y0) ? y0 : 0; // never let a NaN height reach the avatar or its tag

    const avatar = createAvatar(ctx, spec.look, avatarOpts);
    avatar.object.name = `npc:talkable:${spec.id}`;
    // the name a player reads and the MMO shell keys this person by ('npc:<name>'): other modules that find this
    // object in the scene (snow) must be able to tell who it is
    avatar.object.userData.npcName = spec.name;
    avatar.object.userData.npcId = spec.id;
    avatar.object.position.set(x, y, z);
    avatar.object.rotation.y = spec.heading - Math.PI * 0.5;
    ctx.scene.add(avatar.object);

    const headTop = (avatar.height || 1.75) + 0.4;
    const tagEntry = {
      x,
      y: y + headTop,
      z,
      name: spec.name,
      role: spec.role,
      level: spec.level,
    };
    // A character who lives only on this device is known by id wherever the entry travels: a click on them reaches
    // the talk through this entry, and their name alone would be taken for a campus character's (a first-talk deed,
    // a message to the server). The campus characters' entries stay as they were.
    if (isHubLocalId(spec.id)) tagEntry.id = spec.id;

    const publicRecord = {
      id: spec.id,
      name: spec.name,
      role: spec.role,
      lines: spec.lines,
      look: spec.look, // the colours of the body, for a portrait
    };

    const item = {
      id: spec.id,
      name: spec.name,
      role: spec.role,
      level: spec.level,
      landmark: spec.landmark,
      x, y, z,
      homeX: x, homeZ: z,
      drive: null,   // { x, z, heading, speed } while another module steers this person (a snowball duel)
      away: false,   // not at its place: walks back when nobody steers it
      headTop,
      baseHeading: spec.heading,
      heading: spec.heading,
      avatar,
      publicRecord,
      tagEntry,
      greeted: false,
      waveT: 0,
      visible: false,
    };
    this.items.push(item);
    this.anchors.push({ x, z });
    this._tagList.push(tagEntry);
    return item;
  }

  // ---- The Quad market (src/quadhub): people who stand on the square ----

  /**
   * Give a campus character its place on the square: { x, z, heading }. The plan's spot is exact, so there is no
   * search for a safe point. `tag`: extra fields for its name tag (the tag range and group). -> false: unknown id.
   */
  placeOnHub(id, spot, tag = null) {
    const t = this.items.find((it) => it.id === id);
    if (!t || !spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
    t.homeX = spot.x; t.homeZ = spot.z;
    if (Number.isFinite(spot.heading)) t.baseHeading = spot.heading;
    if (!t.drive && !t.away) {
      t.x = spot.x; t.z = spot.z; t.heading = t.baseHeading;
      const gy = walkableY(this.ctx, t.x, t.z);
      t.y = Number.isFinite(gy) ? gy : t.y;
      t.avatar.object.position.set(t.x, t.y, t.z);
      t.avatar.object.rotation.y = t.heading - Math.PI * 0.5;
    }
    t.tagEntry.x = t.x; t.tagEntry.y = t.y + t.headTop; t.tagEntry.z = t.z;
    const a = this.anchors[this.items.indexOf(t)];
    if (a) { a.x = t.homeX; a.z = t.homeZ; }
    if (tag) Object.assign(t.tagEntry, tag);
    t.hub = true; t.greeted = false;
    t.avatar.setBackpack?.(false); // nobody on the square carries a pack (one draw call less per body)
    return true;
  }

  /**
   * Add a character that exists only on the square: { id, name, role, level, look, lines?, x, z, heading, tag? }.
   * The same body, name tag, talk range and click handling as the ten campus characters. -> false: bad spec or a
   * known id.
   */
  addHubPerson(spec) {
    if (!spec || typeof spec.id !== 'string' || !spec.id || typeof spec.name !== 'string' || !spec.name) return false;
    if (!Number.isFinite(spec.x) || !Number.isFinite(spec.z) || this.items.some((it) => it.id === spec.id || it.name === spec.name)) return false;
    const heading = Number.isFinite(spec.heading) ? spec.heading : 0;
    const t = this._add({ id: spec.id, name: spec.name, role: String(spec.role || ''), level: Number(spec.level) || 1, landmark: 'The Quad', look: spec.look, lines: Array.isArray(spec.lines) ? spec.lines : [], heading },
      spec.x, spec.z, { backpack: false });
    if (spec.tag) Object.assign(t.tagEntry, spec.tag);
    t.hub = true; t.local = true;
    return true;
  }

  /**
   * Add a character that stands at a fixed campus spot outside the square (the five professors, src/errands):
   * { id, name, role, level, look, lines?, x, z, heading, landmark? }. The spot is exact, so there is no search for a
   * safe point; the body stands on the walkable ground there (walkableY). The same realistic avatar, name tag,
   * talkable record (talkableNear, the E prompt, click-to-talk), 175 m culling and bone rest as the ten campus
   * characters — no Quad-ring placement, no card, no tag throttling. -> false: bad spec or a known id or name.
   */
  addCampusPerson(spec) {
    if (!spec || typeof spec.id !== 'string' || !spec.id || typeof spec.name !== 'string' || !spec.name) return false;
    if (!Number.isFinite(spec.x) || !Number.isFinite(spec.z) || this.items.some((it) => it.id === spec.id || it.name === spec.name)) return false;
    const heading = Number.isFinite(spec.heading) ? spec.heading : 0;
    this._add({
      id: spec.id,
      name: spec.name,
      role: String(spec.role || ''),
      level: Number(spec.level) || 1,
      landmark: typeof spec.landmark === 'string' && spec.landmark ? spec.landmark : null,
      look: spec.look,
      lines: Array.isArray(spec.lines) ? spec.lines : [],
      heading,
    }, spec.x, spec.z, { backpack: false });
    return true;
  }

  /**
   * Take a person added by addHubPerson or addCampusPerson off the campus again (src/campusguide: the server's switch
   * went off). The record, its anchor, its name tag and its body go; the id and the name are free again.
   * -> false: unknown id.
   */
  removePerson(id) {
    const i = this.items.findIndex((it) => it.id === id);
    if (i < 0) return false;
    const t = this.items[i];
    this.items.splice(i, 1);
    this.anchors.splice(i, 1);
    const k = this._tagList.indexOf(t.tagEntry);
    if (k >= 0) this._tagList.splice(k, 1);
    this.ctx.scene.remove(t.avatar.object);
    t.avatar.dispose?.();
    return true;
  }

  /** Replace what a campus character says (three lines): on the square they no longer speak from their building. */
  setLines(id, lines) {
    const t = this.items.find((it) => it.id === id);
    if (!t || !Array.isArray(lines) || !lines.length || !lines.every((l) => typeof l === 'string' && l)) return false;
    t.publicRecord.lines = lines;
    return true;
  }

  /**
   * The people of the square, for the module that draws the far ones as flat cards:
   * [{ id, x, y, z, heading, avatar, busy }]. `busy`: another module steers the person, or they are walking home.
   * The array and its records are reused between calls: copy what must outlive the next call.
   */
  standers() {
    // read every frame by the card layer: the same array and the same records each time, refreshed in place
    const out = this._standers || (this._standers = []);
    let n = 0;
    for (const t of this.items) {
      if (!t.hub) continue;
      let r = out[n];
      if (!r || r.id !== t.id) r = out[n] = { id: t.id, x: 0, y: 0, z: 0, heading: 0, avatar: null, busy: false };
      r.x = t.x; r.y = t.y; r.z = t.z; r.heading = t.heading; r.avatar = t.avatar; r.busy = !!(t.drive || t.away);
      n++;
    }
    out.length = n;
    return out;
  }

  /** Draw this person as a card: its body is hidden and its animation stops while `on` and the person is not busy. */
  setCarded(id, on) {
    const t = this.items.find((it) => it.id === id);
    if (!t || !t.hub) return false;
    t.carded = !!on;
    return true;
  }

  /** Cached array of [{ x, y, z, name, role, level }] (y = head height + 0.4) for name tags. */
  talkables() {
    return this._tagList;
  }

  /** Fast O(10) lookup returning nearest talkable record within `radius` m, or null. */
  talkableNear(x, z, radius = 3.5) {
    const r2 = radius * radius;
    let best = null;
    let bestD2 = r2;
    for (let i = 0; i < this.items.length; i++) {
      const t = this.items[i];
      const dx = t.x - x;
      const dz = t.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = t.publicRecord;
      }
    }
    return best;
  }

  /**
   * Steer a campus character for a while (a snowball duel). Call it every frame with where the person is now
   * ({ x, z, heading, speed }: the caller keeps the point on open ground; speed drives the walk cycle), and with
   * null when done: the person then walks back to its place by itself. -> false for an unknown name or id.
   */
  drive(nameOrId, m) {
    const t = this.items.find((it) => it.name === nameOrId || it.id === nameOrId);
    if (!t) return false;
    if (m && Number.isFinite(m.x) && Number.isFinite(m.z)) {
      t.drive = { x: m.x, z: m.z, heading: Number.isFinite(m.heading) ? m.heading : t.heading, speed: Math.max(0, Number(m.speed) || 0) };
      t.away = true;
    } else {
      t.drive = null;
    }
    return true;
  }

  /** Where a campus character stands when nobody steers it, and where it is now. */
  placeOf(nameOrId) {
    const t = this.items.find((it) => it.name === nameOrId || it.id === nameOrId);
    return t ? { x: t.x, z: t.z, homeX: t.homeX, homeZ: t.homeZ, heading: t.heading } : null;
  }

  /** Update visible talkable avatars (distance + frustum culled) and refresh cached tag positions. */
  update(dt, camera, player) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    this._time += safeDt;

    let hasFrustum = false;
    if (camera && camera.projectionMatrix && camera.matrixWorldInverse) {
      _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      hasFrustum = true;
    }

    const cx = camera?.position ? camera.position.x : (player?.x ?? 0);
    const cz = camera?.position ? camera.position.z : (player?.z ?? 0);
    const px = player?.x ?? 1e9;
    const pz = player?.z ?? 1e9;

    const MAX_VIS_SQ = 175 * 175;

    for (let i = 0; i < this.items.length; i++) {
      const t = this.items[i];
      // steered (a snowball duel), or walking back to its place afterwards; also while out of view
      let moveSpeed = 0;
      let moveHeading = null;
      if (t.drive) {
        t.x = t.drive.x; t.z = t.drive.z;
        moveSpeed = t.drive.speed; moveHeading = t.drive.heading;
      } else if (t.away) {
        const hx = t.homeX - t.x, hz = t.homeZ - t.z;
        const hd = Math.hypot(hx, hz);
        if (hd < 0.06) { t.x = t.homeX; t.z = t.homeZ; t.away = false; }
        else {
          const stepM = Math.min(hd, 1.8 * safeDt);
          t.x += (hx / hd) * stepM; t.z += (hz / hd) * stepM;
          moveSpeed = 1.8; moveHeading = Math.atan2(-hz, hx);
        }
      }
      if (t.drive || t.away || t.moved) {
        const gy = walkableY(this.ctx, t.x, t.z);
        if (Number.isFinite(gy)) t.y = gy;
        t.avatar.object.position.set(t.x, t.y, t.z);
        t.moved = t.away; // one more frame after arriving, so the last position is written
      }
      // Update cached tag entry in place (cheap, zero allocations)
      t.tagEntry.x = t.x;
      t.tagEntry.y = t.y + t.headTop;
      t.tagEntry.z = t.z;

      const dcx = t.x - cx, dcz = t.z - cz;
      const camD2 = dcx * dcx + dcz * dcz;

      let vis = camD2 <= MAX_VIS_SQ;
      if (vis && hasFrustum) {
        _sphere.center.set(t.x, t.y + 0.9, t.z);
        vis = _frustum.intersectsSphere(_sphere);
      }

      // drawn as a card by the square while it stands still (setCarded): no body, no animation
      if (vis && t.carded && !t.drive && !t.away) vis = false;
      t.visible = vis;
      t.avatar.object.visible = vis;
      // hidden and standing still: its bones are not walked every frame (rest.js); steered or walking home it stays awake
      restBody(t.avatar.object, !vis && !t.drive && !t.away && !t.moved);

      if (!vis) continue;

      const dpx = t.x - px, dpz = t.z - pz;
      const plD2 = dpx * dpx + dpz * dpz;

      // Turn warmly toward nearby player; wave once on approach
      let targetHeading = t.baseHeading;
      if (plD2 < 64) { // within 8 m
        targetHeading = Math.atan2(-(pz - t.z), px - t.x);
        if (plD2 < 30 && !t.greeted) {
          t.greeted = true;
          t.waveT = 2.0;
        }
      } else if (plD2 > 144) {
        t.greeted = false;
      }

      if (t.waveT > 0) t.waveT = Math.max(0, t.waveT - safeDt);
      if (moveHeading !== null) { targetHeading = moveHeading; t.waveT = 0; }
      t.heading += angleDiff(targetHeading, t.heading) * (1 - Math.exp(-safeDt * (moveHeading !== null ? 11 : 6)));
      t.avatar.object.rotation.y = t.heading - Math.PI * 0.5;

      t.avatar.update(safeDt, {
        speed: moveSpeed,
        vy: 0,
        grounded: true,
        mode: 'walk',
        running: moveSpeed > 2.6,
        t: this._time + i * 1.7,
        emote: t.waveT > 0 ? 'wave' : null,
        emoteT: 2.0 - t.waveT,
      });
    }
  }

  visibleCount() {
    let n = 0;
    for (let i = 0; i < this.items.length; i++) if (this.items[i].visible) n++;
    return n;
  }

  dispose() {
    for (const t of this.items) {
      this.ctx.scene.remove(t.avatar.object);
      t.avatar.dispose?.();
    }
    this.items.length = 0;
  }
}
