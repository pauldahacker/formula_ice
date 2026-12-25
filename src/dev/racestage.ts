// The stage road on the race page (sim/stages.ts): what the lobby says before a stage,
// what the end card says after it. The race is applied to the stage save here, and the
// card shows the four medals of the stage with the ones won lit, what the race paid, the
// ice time still to beat, and the next stage once it is open.
// SAID IN FULL FOR A NEWCOMER: what a medal is (a top-three finish), what opens the next
// stage, and on stage two that the cube now melts. Styles are race.html's (.st-*).
import { playSound } from '../audio/oneshots';
import { STAGES, MEDALS, OPENS_ON, applyStage, iceRaceMs, reaches } from '../sim/stages';
import type { Medal } from '../sim/stages';
import { loadProgress, saveProgress, roadOpen, stagePath } from '../data/stageprogress';
import { TRACKS, displayName } from '../data/tracks';
import type { TrackDef } from '../data/tracks';
import { clockText as clock, MEDAL_ASKS as PLACE, stageGoal, COIN } from '../ui/stagetext';
import { aimCubeAt, cubePlace, pxPerMetre, CUBE_REACH } from '../render/finishaim';
import type { CubePlace } from '../render/finishaim';
import { wornHat } from '../data/locker';

/** The lobby's banner: which stage this is, and the one thing to know about it. */
export function stageIntro(stageNo: number): string {
  return `<b>Stage ${stageNo} of ${STAGES.length}: ${displayName(TRACKS[STAGES[stageNo - 1].track])}</b><br>${stageGoal(stageNo, loadProgress().medals[stageNo - 1])}`;
}

/** The card's headline. "Ice cold!" is the ice medal's alone now. */
export function stageCall(medal: Medal | null, position: number, dnf: boolean): string {
  if (dnf) return 'Ouch!';
  if (medal === 'ice') return 'Ice cold!';
  return position === 1 ? 'You won!' : position === 2 ? 'Well done!' : position === 3 ? 'On the podium!' : position === 4 ? 'So close!' : 'Keep going!';
}

// END SCREEN A, THE BAND (Paul, 2026-12-17, picked from two stills of the real page): the
// card is gone for a stage. The headline stands big at the top, THE STANDINGS IN THE MIDDLE
// under it (they were on the left with the middle left to the cube: "a ton of empty space"),
// the medal on their left, the cash on their right; a band along the
// bottom (the menu's) says which stage, shows its medals and holds the buttons, short:
// home, Race again, Next stage. What a label no longer says is on hover. Built once from
// the card's own elements, so every id race.ts fills is still there. The ranked card
// (?ranked=1) is untouched.
export function bandLayout(result: HTMLElement): void {
  const q = (sel: string) => result.querySelector(sel) as HTMLElement;
  result.classList.add('band');
  const side = document.createElement('div');
  side.className = 'eb-side';
  side.innerHTML = '<div class="eb-cash"></div>';
  const total = document.createElement('div');
  total.className = 'eb-total';
  const band = document.createElement('div');
  band.className = 'eb-band';
  band.innerHTML = '<div class="eb-stage"><div class="st-title"></div><div class="eb-name"></div></div><div class="st-medals"></div>';
  const acts = q('.rr-actions');
  acts.prepend(q('#rr-home'));
  q('#rr-again .rr-lbl').textContent = 'Race again';
  q('#rr-again .rr-tip').textContent = 'The same stage, the same opponents (R)';
  band.append(acts);
  result.append(q('#rr-ladder'), q('.race-middle'), side, total, band);
}

/** THE CUBE BETWEEN THE STANDINGS AND THE BAND: asks the finish camera to hold it in the middle of that gap (render/finishaim.ts). Asked again as the screen settles and on a resize; `null` hands the framing back. */
export function cubeBetween(result: HTMLElement | null): void {
  const mid = result?.querySelector('.race-middle'), band = result?.querySelector('.eb-band');
  if (!result || result.hidden || !mid || !band) return aimCubeAt(null);
  // The coin total stands in the cube's column on an upright phone: there the span ends at it.
  const reach = CUBE_REACH * pxPerMetre(innerHeight), cx = innerWidth / 2;
  const total = result.querySelector('.eb-total')?.getBoundingClientRect();
  const inColumn = !!total && total.width > 0 && total.left < cx + reach && total.right > cx - reach;
  const below = Math.min(band.getBoundingClientRect().top, inColumn ? total.top : Infinity);
  const place: CubePlace = cubePlace(mid.getBoundingClientRect().bottom, below, innerHeight, hatOn());
  aimCubeAt(place.at, place.back);
  if (import.meta.env.DEV) document.body.dataset.cube = [place.top, place.bottom, cx - place.reach, cx + place.reach, place.room, place.back * 100].map(Math.round).join(); // the layout check reads it
}
const hatOn = (): boolean => {
  const dev = import.meta.env.DEV ? new URLSearchParams(location.search).get('hat') : null; // main.ts's override
  return dev ? dev !== 'none' : wornHat() !== null;
};

/** Fills the band and the reward; returns the medal this race won, if any. */
export function paintStage(result: HTMLElement, stageNo: number, track: TrackDef, r: { position: number; dnf: boolean; timeMs?: number | null }, save = true): Medal | null {
  const q = (sel: string) => result.querySelector(sel) as HTMLElement;
  const i = stageNo - 1;
  const ice = track.medals?.ice ? iceRaceMs(track.medals.ice, STAGES[i].laps) : null;
  const res = applyStage(loadProgress(), i, r.position, r.dnf, r.timeMs ?? null, ice);
  if (save) saveProgress(res.progress); // a faked finish (?finish=) is shown, never kept
  const best = res.progress.medals[i];
  const after = STAGES[i + 1];
  const word = res.paid.newMedals.length
    ? `${res.medal![0].toUpperCase()}${res.medal!.slice(1)} medal!${res.opened !== null ? `<small>Stage ${stageNo + 1} is open</small>` : ''}`
    : res.medal
      ? best === 'ice' || !reaches(best, 'gold') || !ice ? (reaches(best, 'gold') ? 'Every medal won here' : 'Finish 1st for the gold medal') : `Win in under ${clock(ice)} for the ice medal`
      : r.dnf ? 'You melted before the finish. Grab the snowflakes!' : `Finish in the top 3 to win a medal${after && !reaches(best, OPENS_ON) ? ' and open the next stage' : ''}`;
  // The reward, either side of the standings: the medal just won, large, and what it means; the cash.
  const won = res.paid.newMedals[res.paid.newMedals.length - 1];
  const host = q('#rr-ladder');
  host.className = 'eb-reward';
  host.innerHTML =
    (won ? `<span class="medal ${won} earned eb-big"></span>` : '') +
    `<div class="st-word">${word}</div>`;
  q('.eb-cash').innerHTML =
    `<div class="st-cash"><span class="st-plus">+${res.paid.race + res.paid.bonus}</span>${COIN}${res.paid.bonus ? `<span class="st-why">race ${res.paid.race} + medal bonus ${res.paid.bonus}</span>` : ''}</div>`;
  q('.eb-total').innerHTML = `${COIN}<b>${res.progress.cash}</b>`;
  if (res.paid.race + res.paid.bonus > 0) window.setTimeout(() => playSound('coins'), 950); // the coins clink as the cash fades in beside the standings (race.html `eb-in`: 0.5s, then 0.45s)
  // The band: where this was, and every medal it has.
  q('.eb-band .st-title').textContent = `Stage ${stageNo} of ${STAGES.length}`;
  q('.eb-name').textContent = displayName(track);
  q('.eb-band .st-medals').innerHTML = MEDALS.filter((m) => m !== 'ice' || ice !== null)
    .map((m) => `<div class="st-slot${reaches(best, m) ? ' won' : ''}${res.paid.newMedals.includes(m) ? ' new' : ''}"><span class="medal ${m}${reaches(best, m) ? ' earned' : ''}"></span><span class="st-what">${m === 'ice' ? clock(ice!) : PLACE[m]}</span></div>`)
    .join('');
  const next = q('#rr-next') as HTMLButtonElement;
  next.hidden = !after;
  if (after) {
    const open = roadOpen(i + 1, res.progress);
    next.disabled = !open;
    next.classList.toggle('lead', open); // the way on is the big button once it is open
    next.innerHTML = `<span class="rr-lbl">Next stage</span><span class="rr-tip">${open ? `Stage ${stageNo + 1}: ${displayName(TRACKS[after.track])}` : 'Finish in the top 3 to open it'}</span>`;
    next.onclick = () => location.assign(stagePath(stageNo + 1));
  }
  q('#rr-again').classList.toggle('lead', !after || next.disabled);
  return res.medal;
}
