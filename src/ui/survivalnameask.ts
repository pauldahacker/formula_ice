// The name ask on the melted screen: one field, one Save, only for the unnamed.
//
// Measured before the mid-race prompt came back to time trial: 6.78% of players
// ever named themselves unprompted, and survival - now the default mode - had
// NO ask at all, so its board was headed for a wall of Guest-#####. The result
// screen has just shown the player their row; this field asks whose name should
// be on it. Its own module for the same reason the retry latch is: it is a
// behaviour with rules (commit discipline, latch safety), not panel layout.
import { playerName, setPlayerName, isAutoGuestName } from '../net/identity';
import { submitName } from '../net/leaderboard';

export type NameAsk = {
  /** The row, for the panel to place and for the retry latch to exempt. */
  el: HTMLElement;
  /** Called at show(): visible only while the player is an auto-guest, and the
   *  field never holds a stale draft over from an earlier death. */
  sync(): void;
};

export function createNameAsk(): NameAsk {
  const el = document.createElement('p');
  el.className = 'sv-name-ask hidden';
  // pause-name-input as well as its own class: the field is the pause panel's,
  // restyled by every theme override that targets it, and the extra class is
  // only the hook for this row's layout. Typing is latch-safe: the retry latch
  // ignores keydowns from inputs, and the panel exempts this row from taps.
  el.innerHTML =
    `<input class="pause-name-input sv-name-input" type="text" maxlength="24" spellcheck="false"` +
    ` placeholder="Nickname" enterkeyhint="done" autocomplete="off">` +
    `<button class="ice-btn sv-name-save">Save</button>`;
  const input = el.querySelector('.sv-name-input') as HTMLInputElement;
  const save = el.querySelector('.sv-name-save') as HTMLButtonElement;

  // The same commit discipline as the pause panel's field (ui.ts commitName):
  // idempotent against the current value, so a double commit can't drop the
  // name and mint a fresh guest id out from under the row on screen.
  function commit() {
    const typed = input.value.trim();
    if (typed === '' || typed === playerName()) return;
    setPlayerName(typed);
    void submitName(playerName()); // no-ops offline
    // Acknowledged in place; the boards pick the rename up on their next load.
    el.classList.add('hidden');
  }
  save.addEventListener('click', () => {
    commit();
    input.blur();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    commit();
    input.blur();
  });

  return {
    el,
    sync() {
      if (isAutoGuestName(playerName())) {
        input.value = '';
        el.classList.remove('hidden');
      } else el.classList.add('hidden');
    },
  };
}
