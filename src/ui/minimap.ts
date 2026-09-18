import type { BuiltTrack } from '../sim/track';
import { projectTrack } from './trackmap';

export type MinimapDot = { x: number; z: number } | null;
/** Survival's pickups. `taken` ones are drawn as spent rather than removed. */
export type MinimapFlake = { x: number; z: number; taken: boolean };

/** Other cubes on the track, each in its own colour (the melt race's pack). */
export type MinimapRacer = { x: number; z: number; color: string };

export type Minimap = {
  update(px: number, pz: number, own: MinimapDot, rival: MinimapDot, flakes?: MinimapFlake[], pack?: MinimapRacer[]): void;
};

// Fixed top-down map, top-left, with dots for the player and the two ghosts.
export function createMinimap(track: BuiltTrack): Minimap {
  const proj = projectTrack(track, 160, 160, 8);
  const wrap = document.createElement('div');
  wrap.className = 'minimap';
  wrap.innerHTML =
    `<svg viewBox="0 0 ${proj.w.toFixed(1)} ${proj.h.toFixed(1)}">` +
    `<path d="${proj.ribbonD}" class="mm-road"/>` +
    `<path d="${proj.pathD}" class="mm-track"/>` +
    // Flakes UNDER the dots, so a cube sitting on one still reads as the cube.
    `<g class="mm-flakes"></g>` +
    `<circle class="mm-dot mm-own" r="3"/>` +
    `<circle class="mm-dot mm-rival" r="3"/>` +
    `<g class="mm-pack"></g>` + // under the player's own dot, which stays on top
    `<circle class="mm-dot mm-player" r="4.5"/>` +
    `</svg>`;
  document.body.appendChild(wrap);
  const ownEl = wrap.querySelector('.mm-own') as SVGCircleElement;
  const rivalEl = wrap.querySelector('.mm-rival') as SVGCircleElement;
  const playerEl = wrap.querySelector('.mm-player') as SVGCircleElement;
  const flakeGroup = wrap.querySelector('.mm-flakes') as SVGGElement;
  // Grown once and reused: a lap's worth of flakes is a fixed handful, and
  // rebuilding the group every frame churns DOM at 60fps for no gain.
  const flakeEls: SVGCircleElement[] = [];
  const packGroup = wrap.querySelector('.mm-pack') as SVGGElement;
  const packEls: SVGCircleElement[] = [];

  function place(el: SVGCircleElement, dot: MinimapDot) {
    if (!dot) {
      el.style.display = 'none';
      return;
    }
    const p = proj.to(dot.x, dot.z);
    el.setAttribute('cx', p.x.toFixed(1));
    el.setAttribute('cy', p.y.toFixed(1));
    el.style.display = '';
  }

  return {
    update(px, pz, own, rival, flakes, pack) {
      place(playerEl, { x: px, z: pz });
      place(ownEl, own);
      place(rivalEl, rival);
      const list = flakes ?? [];
      while (flakeEls.length < list.length) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        el.setAttribute('r', '3.5');
        el.setAttribute('class', 'mm-flake');
        flakeGroup.appendChild(el);
        flakeEls.push(el);
      }
      for (let i = 0; i < flakeEls.length; i++) {
        const f = list[i];
        place(flakeEls[i], f ?? null);
        // Taken ones stay on the map, dimmed. Removing them would make the map
        // say "there was never a flake here", which is the opposite of what a
        // player wants to know when deciding whether this lap is going well.
        if (f) flakeEls[i].classList.toggle('spent', f.taken);
      }
      const racers = pack ?? [];
      while (packEls.length < racers.length) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        el.setAttribute('r', '3.2');
        el.setAttribute('class', 'mm-dot mm-racer');
        packGroup.appendChild(el);
        packEls.push(el);
      }
      for (let i = 0; i < packEls.length; i++) {
        const r = racers[i];
        place(packEls[i], r ?? null);
        if (r) packEls[i].setAttribute('fill', r.color);
      }
    },
  };
}
