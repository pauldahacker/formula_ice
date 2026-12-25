// SOLID GHOSTS, A PROTOTYPE (Paul, 2026-12-17: "using the ghosts as the base, and add
// collisions"; dev only, race.html?solid=1). Each opponent is still a recording, on a LEASH:
// its plan is the recorded frame, and a body rides on it that the player can hit.
//   - Pushed BACK (it ran into you), it loses TIME: `delay`, in steps, and it runs that late
//     from then on. A ghost can only ever finish later than recorded, so the pack that was
//     picked, the rival and the dealt laps still mean what they meant.
//   - Pushed SIDEWAYS, it is off its line by `lat` and springs back.
//   - Held up behind you for 0.4s, it PULLS OUT to the side with room (`side`), passes, and
//     returns to its line. With `dodge` (?solid=dodge) it pulls out BEFORE it reaches you;
//     without, it holds its line and hits you first, which is what Paul asked to feel.
//   - Contact is BOX against BOX, each turned to its own heading: as circles, two cubes'
//     corners passed through each other ("sometimes i should hit cubes but i dont").
//   - Pinched against a wall, the player does not move: the ghost gives way.
// Ghosts still pass through each other, as recordings always have.
// Pure and three-free, like everything in sim/. Every number here is a first guess: this is
// feel, and nobody has driven it yet.
export type SolidBody = { delay: number; lat: number; vlat: number; lon: number; vlon: number; side: number; held: number; slow: number };
export const freshBody = (): SolidBody => ({ delay: 0, lat: 0, vlat: 0, lon: 0, vlon: 0, side: 0, held: 0, slow: 0 });

/** Where a recording means to be: position, unit direction of travel, speed in m/s. */
export type Plan = { x: number; z: number; tx: number; tz: number; speed: number; heading: number };
type Frame = { x: number; z: number; heading: number };
type Hit = { x: number; z: number; heading: number; vx: number; vz: number; touchingWall: boolean; wallNx: number; wallNz: number };

export const CONTACT_M = 1.15; // how far apart two cubes' lines must be for one to pass the other
const HALF = 0.5; // half a cube's side (PLAYER_SIZE is 1)
const BOUNCE = 0.15;
const LAT_K = 40, LAT_C = 12; // the sideways spring: back on its line in about half a second
const LON_K = 18; // pushed ahead of its recording, it eases back
const RECOVER_S = 0.4; // free of you, how long it takes to be back at its recorded speed
const HELD_STEPS = 48; // 0.4s behind you before it pulls out
const SEES_M = 4, CLOSING = 1, LOOK_S = 0.9; // or sooner: you are ahead on its line, it is closing, and contact is under a second off
const PASS_GAP = 0.25, WALL_MARGIN = 0.7;

/** The plan at a playback head (fractional), read off the frames around it. */
export function planAt(frames: Frame[], head: number, stepsPerS = 120): Plan {
  const h = Math.max(0, Math.min(frames.length - 1, head));
  const i = Math.min(Math.floor(h), frames.length - 2), t = h - i;
  const a = frames[Math.max(0, i)], b = frames[Math.max(0, i) + 1] ?? a;
  const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
  // Standing still (the grid) there is no direction to read: the nose says it (player.ts convention).
  const tx = d > 1e-4 ? dx / d : -Math.sin(a.heading), tz = d > 1e-4 ? dz / d : -Math.cos(a.heading);
  return { x: a.x + dx * t, z: a.z + dz * t, tx, tz, speed: d * stepsPerS, heading: a.heading };
}

/** Where the body actually is: its plan, moved by what it has been pushed. `lat` is along (-tz, tx). */
export const bodyAt = (p: Plan, b: SolidBody): { x: number; z: number } => ({ x: p.x - p.tz * b.lat + p.tx * b.lon, z: p.z + p.tx * b.lat + p.tz * b.lon });

/** Room either side of a plan, in `lat`'s own sign, from the road sample under it. */
export function roomFor(p: Plan, s: { x: number; z: number; right: { x: number; z: number }; width: number }): { pos: number; neg: number } {
  const c = (p.x - s.x) * s.right.x + (p.z - s.z) * s.right.z;
  const toRight = Math.max(0, s.width / 2 - WALL_MARGIN - c), toLeft = Math.max(0, s.width / 2 - WALL_MARGIN + c);
  return -p.tz * s.right.x + p.tx * s.right.z >= 0 ? { pos: toRight, neg: toLeft } : { pos: toLeft, neg: toRight };
}

/** Two cubes as squares, each at its heading: how deep they overlap and which way to part them (from the first to the second), or null. */
export function boxOverlap(ax: number, az: number, ah: number, bx: number, bz: number, bh: number): { pen: number; nx: number; nz: number } | null {
  const dx = bx - ax, dz = bz - az;
  const axes = [[-Math.sin(ah), -Math.cos(ah)], [Math.cos(ah), -Math.sin(ah)], [-Math.sin(bh), -Math.cos(bh)], [Math.cos(bh), -Math.sin(bh)]];
  let best: { pen: number; nx: number; nz: number } | null = null;
  for (const [ux, uz] of axes) {
    let reach = 0;
    for (const [vx, vz] of axes) reach += HALF * Math.abs(ux * vx + uz * vz); // both squares' half-widths along this axis
    const gap = dx * ux + dz * uz, pen = reach - Math.abs(gap);
    if (pen <= 0) return null; // a line runs between them: they do not touch
    if (!best || pen < best.pen) best = { pen, nx: gap >= 0 ? ux : -ux, nz: gap >= 0 ? uz : -uz };
  }
  return best;
}

/** One physics step of one body against the player, who is moved too. Returns the knock, in m/s, for the sound. */
export function stepSolid(player: Hit, b: SolidBody, p: Plan, room: { pos: number; neg: number }, dt: number, dodge = false): number {
  const nx = -p.tz, nz = p.tx; // lat's direction
  const at = bodyAt(p, b);
  const gvx = p.tx * (p.speed * (1 - b.slow) + b.vlon) + nx * b.vlat, gvz = p.tz * (p.speed * (1 - b.slow) + b.vlon) + nz * b.vlat;
  const dx = player.x - at.x, dz = player.z - at.z;
  const along = dx * p.tx + dz * p.tz, across = dx * nx + dz * nz; // the player, seen from the ghost
  let knock = 0, blocked = false;
  const touch = boxOverlap(at.x, at.z, p.heading, player.x, player.z, player.heading);
  if (touch) {
    const cx = touch.nx, cz = touch.nz;
    // wallN points INTO the wall (player.ts): pushed that way, the player has nowhere to go.
    const pinned = player.touchingWall && cx * player.wallNx + cz * player.wallNz > 0.3;
    const mine = pinned ? 0 : 0.5, its = 1 - mine;
    const vrel = (player.vx - gvx) * cx + (player.vz - gvz) * cz;
    if (vrel < 0) {
      knock = -(1 + BOUNCE) * vrel;
      player.vx += cx * knock * mine;
      player.vz += cz * knock * mine;
      b.vlon -= knock * its * (cx * p.tx + cz * p.tz);
      b.vlat -= knock * its * (cx * nx + cz * nz);
    }
    const pen = touch.pen;
    player.x += cx * pen * mine;
    player.z += cz * pen * mine;
    b.lon -= pen * its * (cx * p.tx + cz * p.tz);
    b.lat -= pen * its * (cx * nx + cz * nz);
    blocked = along > 0;
  }
  // PULLING OUT: held up behind you, or about to be. To the side away from you if there is room, else the other.
  b.held = blocked ? Math.min(240, b.held + 1) : Math.max(0, b.held - 1);
  const closing = (gvx - player.vx) * p.tx + (gvz - player.vz) * p.tz;
  const seesYou = dodge && along > 0 && along < Math.max(SEES_M, closing * LOOK_S) && Math.abs(across) < CONTACT_M && closing > CLOSING;
  if (b.side === 0 && (b.held > HELD_STEPS || seesYou)) {
    const you = b.lat + across, gap = CONTACT_M + PASS_GAP, first = across >= 0 ? -1 : 1;
    for (const s of [first, -first]) {
      const want = you + s * gap;
      if (want <= room.pos && want >= -room.neg && b.side === 0 && want !== 0) b.side = want;
    }
  }
  if (b.side !== 0 && (along < -2.5 || along > 12 || Math.abs(across) > 6)) b.side = 0; // past you, or you are gone: back to its line
  // Sideways: a spring to its line, or to the passing line, never through a wall.
  const rest = Math.max(-room.neg, Math.min(room.pos, b.side));
  b.vlat += (LAT_K * (rest - b.lat) - LAT_C * b.vlat) * dt;
  b.lat += b.vlat * dt;
  if (b.lat > room.pos && b.lat > 0) { b.lat = Math.max(0, room.pos); b.vlat = Math.min(0, b.vlat); }
  if (b.lat < -room.neg && b.lat < 0) { b.lat = Math.min(0, -room.neg); b.vlat = Math.max(0, b.vlat); }
  // Along the road: ahead of its recording it eases back; behind it, the distance becomes TIME.
  if (!blocked) b.vlon -= b.vlon * Math.min(1, dt / RECOVER_S);
  if (b.lon > 0) b.vlon -= LON_K * b.lon * dt;
  b.lon += b.vlon * dt;
  b.slow = 0;
  if (b.lon < 0) {
    b.slow = Math.min(1, -b.lon / Math.max(1e-6, p.speed * dt)); // at most stopped: it never reverses
    b.delay += b.slow;
    b.lon = 0;
    if (b.slow >= 1) b.vlon = Math.max(b.vlon, -p.speed);
  }
  return knock;
}
