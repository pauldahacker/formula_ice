// THE ROAD ENDS BEHIND THE START LINE (sim/jellyleap.ts EDGE_M), on the first sequence only. The copy of the road that lies
// there is what is behind the cube after the treadmill's first wrap (core/roadloop.ts), so it is built and hidden, and
// shown at that wrap, in the step the cube is moved: nothing appears on screen.
import * as THREE from 'three';
export const roadEdge = { /** The road behind the edge. */ beyond: new THREE.Group(), /** The face and the band of light where it stops. */ end: new THREE.Group() };
/** `first`: the run has not wrapped yet. */
export function setRoadEdge(first: boolean): void {
  roadEdge.beyond.visible = !first;
  roadEdge.end.visible = first;
}
setRoadEdge(false); // the menu's ride (render/menubg.ts) has no edge
