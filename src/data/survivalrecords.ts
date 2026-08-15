// Best distance per track in survival. Its own key namespace, deliberately.
//
// Time trial's records live under `webcube.record.v1.<mapUrl>` and are a lap TIME
// plus a ghost. Survival's are a DISTANCE. Sharing a key would mean one mode
// reading the other's number as if it were its own, so they never touch - and
// nothing here can corrupt a personal best or a ghost that already exists.
const KEY = (mapUrl: string) => `webcube.survivalBest.v1.${mapUrl}`;

export function loadSurvivalBest(mapUrl: string): number {
  try {
    return Number(localStorage.getItem(KEY(mapUrl))) || 0;
  } catch {
    return 0;
  }
}

/** Stores the run if it beat the stored best. Returns true when it did. */
export function saveSurvivalBest(mapUrl: string, metres: number): boolean {
  const best = loadSurvivalBest(mapUrl);
  if (metres <= best) return false;
  try {
    localStorage.setItem(KEY(mapUrl), String(Math.round(metres)));
  } catch {
    // unsaved, but the run still counted on screen
  }
  return true;
}
