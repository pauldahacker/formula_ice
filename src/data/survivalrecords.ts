// Best run per track in survival. Its own key namespace, deliberately.
//
// Time trial's records live under `webcube.record.v1.<mapUrl>` and are a lap TIME
// plus a ghost. Survival's are a DISTANCE and a LAP COUNT. Sharing a key would
// mean one mode reading the other's number as if it were its own, so they never
// touch - and nothing here can corrupt a personal best or a ghost that exists.
const KEY = (mapUrl: string) => `webcube.survivalBest.v1.${mapUrl}`;

/** Distance is the score; laps are the level you reached with it. */
export type SurvivalBest = { metres: number; laps: number };

export function loadSurvivalBest(mapUrl: string): SurvivalBest {
  try {
    const raw = localStorage.getItem(KEY(mapUrl));
    if (!raw) return { metres: 0, laps: 0 };
    // Runs stored before laps were tracked are a bare number. Read them rather
    // than throwing away someone's best because the shape changed.
    const value: unknown = raw.startsWith('{') ? JSON.parse(raw) : Number(raw);
    if (typeof value === 'number') return { metres: value || 0, laps: 0 };
    const o = value as Partial<SurvivalBest>;
    return { metres: Number(o.metres) || 0, laps: Number(o.laps) || 0 };
  } catch {
    return { metres: 0, laps: 0 };
  }
}

/** Stores the run if it beat the stored best. Returns true when it did. */
export function saveSurvivalBest(mapUrl: string, run: SurvivalBest): boolean {
  const best = loadSurvivalBest(mapUrl);
  // Distance decides, because it is the finer-grained of the two: two runs that
  // died on lap three are still separated by how far into it they got.
  if (run.metres <= best.metres) return false;
  try {
    localStorage.setItem(
      KEY(mapUrl),
      JSON.stringify({ metres: Math.round(run.metres), laps: run.laps })
    );
  } catch {
    // unsaved, but the run still counted on screen
  }
  return true;
}
