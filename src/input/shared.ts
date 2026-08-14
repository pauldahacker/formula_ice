// The one place keyboard and touch meet. Both halves write `moveInput`; the
// physics reads it once per step and never asks which produced it.
//
// The flags below are shared because the two halves genuinely interact: touch
// forces full throttle as its neutral state, and the keyboard's recompute has to
// respect that or a resting thumb would coast. Keeping them here (rather than
// letting keyboard.ts and touch.ts reach into each other) is what stops the two
// modules forming an import cycle.

export type MoveInput = {
  forward: number; // -1..1
  turn: number; // -1..1
  drift: boolean;
};

export const moveInput: MoveInput = { forward: 0, turn: 0, drift: false };

// Keys are matched BOTH by KeyboardEvent.code (physical position, prefixed
// bare - so WASD-position keys work labeled ZQSD on AZERTY, per CrazyGames'
// layout guideline) AND by the typed character ('ch:' prefix - so players who
// learned the LABELED w/a/s/d keys on a non-QWERTY layout keep their hands).
// The two never collide: a key matches by its own code or its own character.

// Set by touch.ts, read by keyboard.ts's recompute.
export const touchState = {
  // A thumb is on the stick right now, so the keyboard must not fight it.
  active: false,
  // Armed by the first driving touch: full throttle is the neutral state on
  // touch, so the run starts on first contact and the stick eases off from there.
  driving: false,
  // A finger is held on the drift half.
  driftHeld: false,
};
