// WHICH WORLD the endless road is in, by distance alone (render/roadworlds.ts has what each one looks like). Paul,
// 2026-12-21: "when the track sequence repeats itself, the world does not change that much, and you can feel like you
// are just repeating the race you just did... I want changes in sequences to feel like we have entered new worlds",
// and gradually. The sky used to swing from morning to night and back over 12km, and everything else stayed as it was.
// Now the run crosses a new world every WORLD_M, the last FADE_M of each turning into the next. SEVEN WORLDS AGAINST A
// ROAD OF THREE: one sequence of the road is about three worlds long (7,969m), so each pass of it starts three worlds
// further on, and the same stretch of road is not seen in the same world again for seven passes. Pure, and tested.
export const WORLD_M = 2650, FADE_M = 700, WORLDS = 7; // 2,400 while the road was 7,280m; it is 7,969m with the crests before its jumps

/** Where a run `metres` in stands: in world `a`, turned `mix` of the way (0 to 1, eased) into world `b`. */
export function worldAt(metres: number): { a: number; b: number; mix: number } {
  const w = Math.max(0, metres) / WORLD_M, a = Math.floor(w);
  const t = Math.max(0, ((w - a) * WORLD_M - (WORLD_M - FADE_M)) / FADE_M);
  return { a: a % WORLDS, b: (a + 1) % WORLDS, mix: t * t * (3 - 2 * t) };
}
