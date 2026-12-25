// WHEN THE BOOST WHOOSH STARTS. Keyed to the same gate as the contrail (render/contrail.ts): boost banked AND the slide
// hooked up, so mist and sound begin together. It used to be armed again only once the bar had run dry, so a drift
// CHAINED onto a boost still running surged in silence, in every mode (Paul, 2026-12-21: "the drift not playing sound
// when chained to a previous drift with boost still in tank"). Now a drift let go that BOUGHT boost arms it again; one
// that bought nothing does not, so twitching the key under a running boost stays quiet.
import { boostEarned } from '../sim/player';

type Cube = { boost: number; isSliding: boolean; wasDrifting: boolean; driftHeld: number; driftWork: number };

/** Call once a frame. True on the frame the whoosh should start, sized by the caller to the boost then left. */
export function createBoostCue(): (p: Cube) => boolean {
  let sounded = false, held = false;
  return (p) => {
    if (p.boost <= 0 || (held && !p.wasDrifting && boostEarned(p.driftHeld, p.driftWork) > 0)) sounded = false;
    held = p.wasDrifting;
    if (sounded || p.boost <= 0 || p.isSliding) return false;
    return (sounded = true);
  };
}
