// The climb: the survival board re-enacting the place the run just took.
//
// Its own file because it is one effect with its own geometry and timing, and
// survivalresult.ts is a panel - it decides what the screen says, not how a row
// travels. Nothing here reads the game: it is handed an element and two ranks.
// THE CLIMB, AS THE BOARD ITSELF MOVING. The rows arrive in their finished
// order; this puts the affected ones back where they were an instant ago and
// lets them travel - the player's row up from its old rank, and every row it
// overtook down by one place, which is the half that makes it read as passing
// people rather than as one number sliding around.
//
// A FLIP: invert first, then play. Measuring a real before-layout would mean
// rendering the board twice, and the geometry here is known - one row moves n
// places up, n rows move one place down - so the inverse can just be written.
import { playSoundFor } from '../audio/oneshots';

// How long the rows travel. Named because the sound has to agree with it: the
// scroll sample is 1.01s and would otherwise still be playing after they land.
const CLIMB_MS = 700;

export function playClimb(boardEl: HTMLElement, from: number | null, to: number) {
  if (from === null || from <= to) return; // no ground gained, nothing to show
  const rows = [...boardEl.querySelectorAll<HTMLElement>('.tov-row')];
  const mine = rows.find((r) => r.classList.contains('me'));
  if (!mine) return; // ranked below the window - the rank line says it instead
  const h = mine.offsetHeight;
  if (!h) return;
  const now = rows.indexOf(mine);
  // Clamped to the list: a climb from outside the window travels in from its
  // bottom edge, which is honest about the direction without pretending to
  // know where off-screen they were.
  const was = Math.min(rows.length - 1, now + (from - to));
  for (let i = now + 1; i <= was; i++) rows[i].style.transform = `translateY(${-h}px)`;
  mine.style.transform = `translateY(${(was - now) * h}px)`;
  // Next frame, or the browser coalesces the two transforms and nothing moves.
  requestAnimationFrame(() => {
    for (const r of rows) {
      r.style.transition = `transform ${CLIMB_MS}ms cubic-bezier(0.2, 0.7, 0.2, 1)`;
      r.style.transform = 'translateY(0)';
    }
    playSoundFor('scroll', CLIMB_MS);
  });
}
