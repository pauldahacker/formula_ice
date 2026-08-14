// Barrel. The road is one concept to its callers - types, building, edges,
// lookups - so `sim/track` stays the single import for all of it. The pieces
// live apart because they change for different reasons: the spline maths is
// stable, the edge rules are where fork bugs live, and the queries are the hot
// path.
//
// Buffer building is NOT re-exported: it is render-only and lives in
// render/trackgeometry.ts, which keeps sim/ free of mesh code.
export * from './tracktypes';
export * from './spline';
export * from './trackedges';
export * from './trackquery';
