// Two clocks over one visibility state.
// activeMs  - CrazyGames' gameplay window: between gameplayStart and gameplayStop,
//             page visible. Menu, pauses and tabbed-away time are all out.
// visibleMs - every visible millisecond of the visit, menu and loading included.
//             The looser reading, kept because nobody outside CrazyGames knows
//             which of the two their own "time played per play" matches.
let gameplay = false;
let visible = document.visibilityState === 'visible';
// 0 rather than performance.now(): the origin is navigation start, so a visit
// counts the seconds it spent loading, same as a player would.
let seenSince: number | null = visible ? 0 : null;
let playSince: number | null = null;
let seenBanked = 0;
let playBanked = 0;

// Read on every event rather than flushed, so a visit killed without pagehide
// still reports whatever its last row carried.
export function activeMs(): number {
  return Math.round(playBanked + (playSince === null ? 0 : performance.now() - playSince));
}

export function visibleMs(): number {
  return Math.round(seenBanked + (seenSince === null ? 0 : performance.now() - seenSince));
}

function sync(): void {
  const playing = gameplay && visible;
  if (playing && playSince === null) playSince = performance.now();
  else if (!playing && playSince !== null) {
    playBanked += performance.now() - playSince;
    playSince = null;
  }
  if (visible && seenSince === null) seenSince = performance.now();
  else if (!visible && seenSince !== null) {
    seenBanked += performance.now() - seenSince;
    seenSince = null;
  }
}

export function setGameplay(on: boolean): void {
  gameplay = on;
  sync();
}

addEventListener('visibilitychange', () => {
  visible = document.visibilityState === 'visible';
  sync();
});
