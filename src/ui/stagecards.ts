// THE ROAD ON THE MENU, BOTH MODES (Paul, 2026-12-17): Grand Prix is a row of numbered stage
// cards, one in view, an arrow either side. A card says which stage it is, where, what it
// asks (laps, melting), the four medals with the ones won lit, the one thing to know, and
// Play. It opens on the stage to play next (data/stageprogress.ts currentStage), so a
// newcomer sees ONE card and one button. Locked cards can be looked at: seeing what is
// next is the point. Translucent-dark panel, ice buttons (the menu's rule).
// RACE STANDS BESIDE THE CUBE on a wide window (Paul, 2026-12-17), out of the band, which
// is then the stage selector alone, centred: in the middle of the space between the cube and
// the right edge, and UNLIKE the other buttons (a play triangle, a paler ice, a size up).
// There are two Race buttons for it, the band's and the cube's, and the stylesheet shows
// one: beside the cube needs the room.
import { STAGES, MEDALS, reaches } from '../sim/stages';
import { loadProgress, roadOpen, currentStage, stagePath } from '../data/stageprogress';
import { TRACKS, displayName } from '../data/tracks';
import { menuMode, ENDLESS_OPEN } from '../data/mode';
import { endlessRoad } from './endlessmenu';
import { stageGoal, iceTimeOf, clockText, MEDAL_ASKS } from './stagetext';
import { createLocker } from './locker';
import { trackRoad } from './trackroad';
import type { Road } from './trackroad';
import type { MenuBackground } from '../render/menubg';

/** Grand Prix's road: the seven stages. Time trial's is ui/trackroad.ts, the six tracks. */
function stageRoad(): Road {
  const p = loadProgress();
  return {
    length: STAGES.length,
    start: currentStage(),
    dot: (i) => ({ done: !!p.medals[i], locked: !roadOpen(i, p) }),
    item(i) {
      const no = i + 1;
      const open = roadOpen(i, p);
      const best = p.medals[i];
      const ice = iceTimeOf(no);
      const medals = MEDALS.filter((m) => m !== 'ice' || ice !== null)
        .map((m) => `<div class="st-slot${reaches(best, m) ? ' won' : ''}"><span class="medal ${m}${reaches(best, m) ? ' earned' : ''}"></span><span class="st-what">${m === 'ice' ? clockText(ice!) : MEDAL_ASKS[m]}</span></div>`)
        .join('');
      const goal = open ? stageGoal(no, best) : `Locked: finish in the top 3 on stage ${no - 1}`;
      return { kicker: `Stage ${no} of ${STAGES.length}`, name: displayName(TRACKS[STAGES[i].track]), medals, goal, open, url: TRACKS[STAGES[i].track].url, go: () => (location.href = stagePath(no)) };
    },
  };
}

/** `onShow`: the track now in view and its place on the road, for the page behind the menu and the panel beside it to follow. */
export function createStageCards(onShow: (trackUrl: string, at: number) => void): { el: HTMLElement; repaint(): void; attach(bg: MenuBackground): void } {
  const el = document.createElement('div');
  el.className = 'stage-road';
  // The cube and its skins fill the middle of the screen; the road is the band under them.
  const locker = createLocker(() => paint());
  const menu = document.createElement('div');
  menu.className = 'gp-menu';
  menu.append(locker.el, el);
  const PLAY = '<svg viewBox="0 0 20 22" aria-hidden="true"><path d="M2 1 L19 11 L2 21 Z"/></svg>';
  const seat = document.createElement('div'); // placed by a transform; the button inside keeps its own for the lean
  seat.className = 'st-race-seat';
  seat.innerHTML = '<button class="ice-btn st-race"></button>';
  const race = seat.firstElementChild as HTMLButtonElement;
  locker.el.append(seat);
  // DEV is written out here (it is what data/mode.ts ENDLESS_OPEN is) so a production build drops the endless menu's code.
  const roadNow = () => (menuMode() === 'survival' ? stageRoad() : ENDLESS_OPEN && menuMode() === 'endless' ? endlessRoad() : trackRoad());
  let road = roadNow();
  let at = road.start;
  race.addEventListener('click', () => road.item(at).go());
  const go = (to: number) => {
    at = Math.max(0, Math.min(road.length - 1, to));
    paint();
  };
  function paint() {
    road = roadNow();
    at = Math.min(at, road.length - 1);
    const it = road.item(at);
    const dots = Array.from({ length: road.length }, (_, i) => road.dot(i));
    el.classList.toggle('one', road.length === 1); // endless: one road, nothing to walk (the arrows and the dots keep their room)
    el.innerHTML = `
      <div class="st-top"><div class="st-no">${it.kicker}</div><div class="st-dots">${dots.map((d, i) => `<button class="st-dot${d.locked ? ' locked' : ''}${d.done ? ' done' : ''}${i === at ? ' on' : ''}" data-at="${i}" aria-label="${i + 1} of ${road.length}"><i></i></button>`).join('')}</div></div>
      <div class="st-row">
        <button class="ice-btn st-arrow" data-go="-1" aria-label="Previous"${at === 0 ? ' disabled' : ''}>&#8249;</button>
        <div class="st-card${it.open ? '' : ' locked'}">
          <div class="st-name">${it.name}</div>
          <div class="st-medals">${it.medals}</div>
          <div class="st-goal">${it.goal}</div>
          ${it.rank ?? ''}
          <button class="ice-btn st-play"${it.open ? '' : ' disabled'}>${it.open ? `${PLAY}Race` : 'Locked'}</button>
        </div>
        <button class="ice-btn st-arrow" data-go="1" aria-label="Next"${at === road.length - 1 ? ' disabled' : ''}>&#8250;</button>
      </div>`;
    race.innerHTML = it.open ? `${PLAY}<span>Race</span>` : 'Locked';
    race.disabled = !it.open;
    onShow(it.url, at); // the menu's background and the panel on the right follow the road
  }
  el.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('button');
    if (!t || (t as HTMLButtonElement).disabled) return;
    if (t.classList.contains('st-play')) road.item(at).go();
    else go(t.dataset.at ? Number(t.dataset.at) : at + Number(t.dataset.go)); // a dot goes straight to its own (Paul, 2026-12-24)
  });
  // Left and right walk the road, on the menu only, never while typing.
  addEventListener('keydown', (e) => {
    if (!el.isConnected || el.getClientRects().length === 0 || (e.target as HTMLElement).closest?.('input, textarea')) return;
    if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'ArrowRight') go(at + 1);
  });
  paint();
  return { el: menu, repaint: () => go(roadNow().start), attach: locker.attach };
}
