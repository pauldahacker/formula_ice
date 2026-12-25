// A STAGE'S OPPONENTS SHIP WITH THE GAME (sim/stages.ts): one static file per stage,
// public/packs/stage-<n>.json, made by scripts/makestagepacks.mjs. No search, so a stage
// is the same race for everyone and its medals mean one thing. Stage one was the newcomer
// pack until it became one lap: that pack's leader answers on lap two, which is not run.
// Fails soft like the starter pack: no file, or one made for another version of the track
// or another lap count, is an empty grid, and the caller decides what to do without one.
import { decodeGhost } from './ghostcodec';
import { STAGES } from '../sim/stages';
import type { FieldEntry } from '../sim/meltrace';
import type { TrackDef } from '../data/tracks';

type Stored = { stage: number; track: string; version: number; laps: number; entries: { name: string; timeMs: number; recording: string; flying?: string; dealt?: string[] }[] };

/** `n` is 1-based. */
export function fetchStagePack(n: number, track: TrackDef): Promise<FieldEntry[]> {
  const stage = STAGES[n - 1];
  if (!stage) return Promise.resolve([]);
  return fetch(`packs/stage-${n}.json`)
    .then((res) => (res.ok ? (res.json() as Promise<Stored>) : null))
    .then((pack) => {
      if (!pack || pack.track !== track.url || pack.version !== (track.version ?? 1) || pack.laps !== stage.laps) return [];
      return pack.entries
        .map((e): FieldEntry => ({ name: e.name, timeMs: e.timeMs, recording: decodeGhost(e.recording), flying: e.flying ? decodeGhost(e.flying) : undefined, dealt: e.dealt?.map(decodeGhost) }))
        .filter((e) => e.recording.frames.length > 0);
    })
    .catch(() => [] as FieldEntry[]);
}

/** One racer of a stage's fixed grid: the name, and the race time the recording finishes in. */
export type StageRacer = { name: string; ms: number };
let fields: Promise<StageRacer[][]> | null = null;
/** Every stage's grid, fastest first, for the menu: a 1KB summary the pack script writes beside the packs (the packs are 140-380KB each). */
export function fetchStageFields(): Promise<StageRacer[][]> {
  return (fields ??= fetch('packs/stage-fields.json')
    .then((res) => (res.ok ? (res.json() as Promise<StageRacer[][]>) : []))
    .catch(() => [] as StageRacer[][]));
}
