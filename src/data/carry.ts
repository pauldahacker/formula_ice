// A SAVE CARRIED INTO ANOTHER WINDOW. On an iPhone, what the game keeps while it is played inside itch's page and what it keeps
// in a tab of its own are two separate stores (Safari's rule for frames), so "Full window" (ui/fullwindow.ts) would have taken a
// player's coins, hats and laps away. They travel in the address, after the #, which no server is sent, and are taken out of it
// before anything else runs: THIS IS main.ts's FIRST IMPORT. They are only ever put into a browser that has never played: a
// link must not be able to overwrite somebody's save, and of two saves that both went on, the window's own is kept.
import { decodeGhost, encodeGhost } from '../net/ghostcodec';

const MARK = '#carry=', OURS = 'webcube.', LAP = 'webcube.record.', PLAYED = 'webcube.lastTrack';
const STAY = ['webcube.picture', 'webcube.quality']; // measured by each window for itself
const MOST = 4000, LAP_STRIDE = 8; // characters a plain entry may have; a lap is kept at one frame in so many: it is only a ghost to race

type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>;

/** What to put after the address, or '' where there is nothing to carry. */
export function pack(from: Store): string {
  const out: Record<string, string> = {};
  for (let i = 0; i < from.length; i++) {
    const key = from.key(i) ?? '', value = from.getItem(key) ?? '';
    if (!key.startsWith(OURS) || STAY.includes(key)) continue;
    if (!key.startsWith(LAP)) {
      if (value.length <= MOST) out[key] = value;
      continue;
    }
    try {
      const lap = JSON.parse(value);
      out[key] = JSON.stringify({ timeMs: lap.timeMs, b64: encodeGhost(lap.ghost, LAP_STRIDE).b64 });
    } catch { /* unreadable: the game would not read it either */ }
  }
  return Object.keys(out).length ? MARK + encodeURIComponent(JSON.stringify(out)) : '';
}

/** Puts what `hash` carries into a store that has never been played in. True if it did. */
export function unpack(hash: string, into: Store): boolean {
  if (!hash.startsWith(MARK) || into.getItem(PLAYED) !== null) return false;
  const all = JSON.parse(decodeURIComponent(hash.slice(MARK.length))) as Record<string, unknown>;
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(OURS) || typeof value !== 'string') continue;
    if (!key.startsWith(LAP)) into.setItem(key, value);
    else {
      const lap = JSON.parse(value) as { timeMs: number; b64: string };
      into.setItem(key, JSON.stringify({ timeMs: lap.timeMs, ghost: decodeGhost(lap.b64) }));
    }
  }
  return true;
}

if (typeof location !== 'undefined' && location.hash?.startsWith(MARK)) {
  const hash = location.hash;
  history.replaceState(null, '', location.pathname + location.search);
  try { unpack(hash, localStorage); } catch { /* cut short or no storage: a new player, as it would have been */ }
}
