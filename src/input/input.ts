// The input barrel. Importers ask for `moveInput` and the setters and do not
// care which half of this folder answers - which is the point, since the game
// runs identically on a keyboard and on a phone.
import { touchState } from './shared';
import { updateFromKeys, resetKeyArm } from './keyboard';
import { resetTouchDrive } from './touch';

export { moveInput } from './shared';
export type { MoveInput } from './shared';
export { applyKeyBindings, setKeyAutoAccel } from './keyboard';

// Disarm auto-accelerate (on race restart) so the run starts on the next input.
export function resetAutoDrive(): void {
  resetKeyArm();
  resetTouchDrive();
  // Only recompute when no thumb is on the stick - touch owns moveInput while
  // it is being held, and recomputing would overwrite the stick's demand.
  if (!touchState.active) updateFromKeys();
}
