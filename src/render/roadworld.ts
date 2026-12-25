// THE WORLD OF THE ENDLESS ROAD: a ribbon of ice above a sea of clouds, in place of the
// carved desert every other mode drives through (render/world.ts). No ground: the road,
// its rails, the lights, a floor of haze under the clouds, a ringed planet low ahead, and
// everything roadscenery.ts stands along it.
// TWO THINGS HERE ARE THERE FOR THE SEAM (sim/endlessroad.ts: the cube is put back one
// sequence and nothing may move): the road's stripes repeat a whole number of times in a
// sequence, and what follows the camera (the haze floor, the planet) is placed from the
// camera every frame, so a jump of the camera is a jump of them.
// Returns the same handle createWorld does. FIRST-PASS LOOKS, seen in stills only.
import * as THREE from 'three';
import { pathViews } from '../sim/tracktypes';
import type { BuiltTrack } from '../sim/tracktypes';
import { buildRoadGeometry, buildBarrierGeometry } from './trackgeometry';
import type { Palette } from './palette';
import { PAD_M, type Road } from '../sim/endlessroad';
import { buildRoadScenery } from './roadscenery';
import { buildTunnels } from './roadtunnel';
import { flow } from './liquid';
import { createSea } from './roadsea';
import { ROAD_DAY } from './roadsky';
import { rushOn } from './rush';
import { pieces, sightOf } from './sight';
import { jumpSpans } from '../sim/jump';
import { roadEnd, rampSigns, padPosts, PAD_TINT } from './roadjump';
import { roadEdge } from './roadedge';
import { EDGE_M } from '../sim/jellyleap';

const TILE_M = 30; // one repeat of the road's markings, about

/** The road's face: pale ice, a bright line down each edge, dashes down the middle, a band across every tile. */
function iceTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c9d6ea'; g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 260; i++) { // scratches, along the road
    g.fillStyle = `rgba(${i % 2 ? '255,255,255' : '120,150,200'},${0.05 + ((i * 37) % 10) / 100})`;
    g.fillRect((i * 97) % 256, (i * 211) % 512, 1 + (i % 3), 30 + ((i * 53) % 120));
  }
  g.fillStyle = 'rgba(70,110,190,0.55)'; g.fillRect(0, 0, 256, 26); // the band across
  g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(0, 26, 256, 5);
  g.fillStyle = '#ffffff'; g.fillRect(8, 0, 7, 512); g.fillRect(241, 0, 7, 512); // the edges
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(125, 120, 6, 150); g.fillRect(125, 370, 6, 110); // the dashes
  const t = new THREE.CanvasTexture(c);
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function createRoadWorld(scene: THREE.Scene, track: BuiltTrack, palette: Palette, road: Road, from: number, to: number) {
  const S = track.samples;
  const texture = iceTexture();
  const period = S[to].arcLength - S[from].arcLength;
  texture.repeat.set(1, Math.round(period / TILE_M) / period); // a whole number of tiles a sequence: the seam shows no step
  texture.offset.y = -S[from].arcLength * texture.repeat.y;
  const roadMat = new THREE.MeshStandardMaterial({ color: palette.road, map: texture, side: THREE.DoubleSide, roughness: 0.45, metalness: 0 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0, roughness: 0.3, flatShading: true, side: THREE.DoubleSide });
  // THE JUMPS (sim/jump.ts): the road stops at a lip and begins again where it lands. The samples between are the line the
  // physics measures by, and are not drawn.
  // THE RAMP IS GLASS (Paul, 2026-12-21: newcomers "dont see the track where you land on... have the ramp itself transparent
  // like glass"): the pad lies 7m under the lip and the ramp stood in front of it all the way up. `&glass=0` is the ice ramp.
  const glass = new URLSearchParams(location.search).get('glass') !== '0';
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xcfe6ff, map: texture, side: THREE.DoubleSide, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.3, depthWrite: false });
  const jumps = jumpSpans(track, road), edge = from - EDGE_M * 2, ends = [0, edge + 1, edge, ...jumps.flatMap((j) => [j.lip + 1, j.land]), S.length]; // the road ends at `edge` until the first wrap (render/roadedge.ts)
  const parts = pathViews(track).flatMap((v) => [0, ...jumps.map((_, k) => k + 1), jumps.length + 1].map((k) => ({ ...v, samples: v.samples.slice(ends[2 * k], ends[2 * k + 1]) })));
  const view = pathViews(track)[0]; // the endless road is one path
  // The road's surface in runs: ice up to a ramp's foot, the ramp (glass), and from where it lands. Runs share the sample they meet at.
  let at = 0;
  const sight = sightOf(scene);
  const lay = (whole: THREE.BufferGeometry, trisAStep: number, mat: THREE.Material, name = '', into: THREE.Object3D = scene) => { for (const g of pieces(whole, 480 * trisAStep)) { const m = new THREE.Mesh(g, mat); m.name = name; into.add(m); sight.still(m); } }; // 240m at a time: what is behind the camera or past the fog is skipped
  const run = (a: number, b: number, mat: THREE.Material, into?: THREE.Object3D) => lay(buildRoadGeometry({ ...view, samples: view.samples.slice(a, b + 1) }), 2, mat, '', into);
  scene.add(roadEdge.beyond, roadEdge.end);
  roadEdge.end.add(roadEnd(S[edge], -1, palette.rail.hollow));
  run(0, edge, roadMat, roadEdge.beyond);
  at = edge;
  const padMat = new THREE.MeshStandardMaterial({ color: PAD_TINT, map: texture, side: THREE.DoubleSide, roughness: 0.45, metalness: 0, emissive: PAD_TINT, emissiveIntensity: 0.25 });
  const padTo = (j: { land: number }) => j.land + PAD_M * 2; // samples are 0.5m apart
  for (const j of jumps) { run(at, j.clear, roadMat); run(j.clear, j.lip, glass ? glassMat : roadMat); run(j.land, padTo(j), padMat); scene.add(padPosts(S, j.land, padTo(j))); at = padTo(j); }
  run(at, S.length - 1, roadMat);
  for (const [k, view] of parts.entries()) {
    for (const side of [-1, 1] as const) {
      lay(buildBarrierGeometry(view, side, 0.34, 0.75, palette.rail), 16, railMat, 'rail', k === 0 ? roadEdge.beyond : scene);
    }
  }
  for (const j of jumps) scene.add(roadEnd(S[j.lip], 1, palette.rail.hollow), roadEnd(S[j.land], -1, palette.rail.hollow), rampSigns(S, j.lip, j.side));
  const ambientLight = new THREE.AmbientLight(palette.ambient, palette.ambientIntensity);
  const sunLight = new THREE.DirectionalLight(palette.sun, 1);
  sunLight.position.set(5, 10, 5);
  scene.add(ambientLight, sunLight);

  // A BEAD OF LIGHT ON EACH WALL every 12m (render/rush.ts: something has to pass close by, often, for speed to be felt).
  // Spaced a whole number of times a sequence, and stood on the copies either side too, so the seam shows no step.
  if (rushOn()) {
    const step = (to - from) / Math.round((to - from) / 24), spots: [THREE.Vector3[], THREE.Vector3[]] = [[], []]; // the road's, and those behind its edge
    for (let k = Math.ceil(-from / step); from + k * step < S.length; k++) for (const side of [-1, 1]) {
      const at = Math.round(from + k * step), s = S[at];
      if (jumps.some((j) => at > j.lip && at < j.land)) continue;
      spots[at < edge ? 1 : 0].push(new THREE.Vector3(s.x, s.y + 0.95, s.z).addScaledVector(s.right, side * (s.width / 2 + 0.17)));
    }
    const m = new THREE.Matrix4(), ball = new THREE.SphereGeometry(0.14, 8, 6), lamp = new THREE.MeshBasicMaterial({ color: 0xe6f3ff }); // over the bloom, a little: they are lamps
    for (const [i, list] of spots.entries()) {
      const beads = new THREE.InstancedMesh(ball, lamp, list.length);
      list.forEach((p, k) => beads.setMatrixAt(k, m.setPosition(p)));
      beads.frustumCulled = false;
      beads.name = 'rush';
      (i ? roadEdge.beyond : scene).add(beads);
    }
  }
  let low = Infinity;
  for (let i = from; i <= to; i++) low = Math.min(low, S[i].y);
  const floorY = low - 16; // the top of the cloud sea: the road's lowest point skims it
  buildRoadScenery(scene, track, road, from, to, floorY, buildTunnels(scene, S, from, to, road.shift, jumps.map((j) => [j.open, j.end])), jumps.map((j) => [j.open, j.end]));

  // THE SEA (render/roadsea.ts): one flowing liquid under everything, in the world's colours. It was a disc of haze under balls of cloud.
  const haze = createSea(scene, floorY - 20);
  // A ringed planet, low ahead: lit by the same sun as the road, never fogged.
  const planet = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 32), new THREE.MeshLambertMaterial({ color: 0x8a7cc0, emissive: 0x1c1838, fog: false }));
  const ring = new THREE.Mesh(new THREE.RingGeometry(200, 290, 48), new THREE.MeshBasicMaterial({ color: 0xbfa8f0, transparent: true, opacity: 0.4, side: THREE.DoubleSide, fog: false, depthWrite: false }));
  ring.rotation.set(1.25, 0.3, 0);
  planet.add(ring);
  for (const m of [haze, planet]) (m.frustumCulled = false), scene.add(m);
  // Placed from the camera that is drawing them, just before they are drawn.
  const seaDraw = haze.onBeforeRender;
  haze.onBeforeRender = (...draw) => {
    flow.value = performance.now() / 1000; // the liquids' and the tunnels' clock
    seaDraw.apply(haze, draw);
  };
  const planetMat = planet.material as THREE.MeshLambertMaterial, ringMat = ring.material as THREE.MeshBasicMaterial, grey = new THREE.Color(0x8a8aa0);
  planet.onBeforeRender = (_r, _s, camera) => {
    planetMat.color.setHex(ROAD_DAY.mid).lerp(grey, 0.45); // the planet belongs to the world the run is in: its sky's middle colour, greyed
    ringMat.color.setHex(ROAD_DAY.curtain.high).multiplyScalar(0.8);
    planet.position.set(camera.position.x - 260, Math.max(camera.position.y, floorY + 40) + 250, camera.position.z - 740);
    planet.updateMatrixWorld();
  };
  return { flashStartLine: (_faster: boolean) => {}, ambientLight, sunLight, terrainMat: new THREE.MeshBasicMaterial() };
}
