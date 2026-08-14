// Scalar helpers small enough that a shared home beats a second copy - and a
// second copy is exactly what a cycle looks like when two modules both want one.
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
