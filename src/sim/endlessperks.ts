// ENDLESS PAYS COINS; THE ICE BAR IS THE ONE UPGRADE; EVERY OTHER BONUS RIDES ON A COSMETIC (Paul, 2026-12-21). His
// worry about upgrades was that a stronger cube "would make a much better more upgraded cube available outside of time
// trial and grand prix, which might make those modes inferior". His design: cosmetics in categories, one worn per
// category (hats, trails, maybe side fins or a tail), SOME OF WHICH carry an effect ("+5% cash earned per drift, or +5%
// cash earned per close call, or +5% combo multiplier maybe, or... life regenerated per drift/close call too"), and
// "have the ice bar be upgradable... +10% each upgrade". I first built all six as a list of upgrades on the end card and
// he refused it: "i told you i wanted the ice bar as the only upgrade, and the rest in cosmetics". So: `Boosts` is what
// the rules take (sim/endless.ts), the bar's level is bought, and the rest is the sum of what is WORN (no cosmetic
// carries an effect yet: that is the next step). Engine, grip and top speed are the game's own and are not for sale.
//
// COINS COME FROM THE FINAL SCORE ("coins from the final score"), a coin per COIN_POINTS points, EXCEPT THAT ROAD DRIVEN
// UNDER HIGH SPEED PAYS A FIFTH (sim/highspeed.ts, Paul 2026-12-22: "i'd like the income more like before, but with
// high speed taken into account"). A run driven at high speed pays exactly what it always did. A cash bonus adds to
// the COINS, not to the score, so a score still says how the run was driven. Pure, tested.
// A good minute scores 15,000 to 30,000 by my sums (nobody has measured a real run), so it pays 75 to 150: what a
// Grand Prix stage pays for a place on the podium (sim/stages.ts PLACE_PAY). Endless must not be the cheap way to a hat.
import { SLOW_SHARE } from './highspeed';

export const COIN_POINTS = 200;
// THE BAR IS HEALTH, IN POINTS (Paul, 2026-12-23, after watching a newcomer who did not know what "Ice" was: "change to
// 'Health' instead? and make a starting HP = 300, each upgrade adding 20 to HP maybe?"). `ice` stays what the rules count, in
// cubes: 1 is HP points and a hit is 100. Then 30, his word
// the same day: at 20 the four last levels never bought another hit. Five levels are 450: the first buys a fourth hit, the fourth a fifth.
export const HP = 300, BAR_HP = 30;
export const hpOf = (ice: number): number => Math.round(ice * HP);
export const BAR_LEVELS = 5, BAR_STEP = BAR_HP / HP; // the bar stops at 450: more ice and ice back multiply each other
export const BAR_PRICES = [150, 300, 500, 950, 1550]; // the last two, like the dear skins, went up with what a good run pays (2026-12-24)

/** Each a multiplier on the game's own number: 1 with nothing bought and nothing worn. */
export type Boosts = { bar: number; closeIce: number; driftIce: number; closeCash: number; driftCash: number; combo: number };
export const NO_BOOSTS: Boosts = { bar: 1, closeIce: 1, driftIce: 1, closeCash: 1, driftCash: 1, combo: 1 };
/** A cosmetic's effect, as shares: { closeCash: 0.05 } is +5% coins per close call. */
export type Effect = Partial<Omit<Boosts, 'bar'>>;
export const cleanLevel = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(BAR_LEVELS, Math.floor(Number(v)))) : 0);
export function boostsOf(barLevel: number, worn: Effect[] = []): Boosts {
  const out = { ...NO_BOOSTS, bar: 1 + BAR_STEP * cleanLevel(barLevel) };
  for (const e of worn) for (const k of Object.keys(e) as (keyof Effect)[]) out[k] += e[k] ?? 0;
  return out;
}
/** The price of the bar's next level, or null at the cap. */
export const barPrice = (level: number): number | null => (level >= BAR_LEVELS ? null : BAR_PRICES[level]);
/** Is it time to tell a newcomer about the shop? They have the coins for the first level and have never bought a thing. */
export const shopNews = (level: number, bought: number, cash: number): boolean => level === 0 && bought === 0 && cash >= BAR_PRICES[0];
/** One level more for its price. Null when the cash is short or it is at the cap: nothing changes. */
export function buyBar(level: number, cash: number): { level: number; cash: number } | null {
  const price = barPrice(level);
  return price === null || cash < price ? null : { level: level + 1, cash: cash - price };
}
/** What a run pays, before rounding, in the end screen's order: the road at the slow rate (a fifth) with what else scored (a landing, in full); WHAT HIGH SPEED ADDED to that (the other four fifths of the road it covered); close calls; drifts. */
export function coinParts(run: { score: number; fastWon: number; slowWon: number; closeWon: number; driftWon: number }, boosts: Boosts): [slow: number, fast: number, close: number, drift: number] {
  const other = Math.max(0, run.score - run.closeWon - run.driftWon - run.fastWon - run.slowWon);
  return [((run.slowWon + run.fastWon) * SLOW_SHARE + other) / COIN_POINTS, (run.fastWon * (1 - SLOW_SHARE)) / COIN_POINTS, (run.closeWon * boosts.closeCash) / COIN_POINTS, (run.driftWon * boosts.driftCash) / COIN_POINTS];
}
/** The run's coins: what its score pays, and what was picked up. */
export const coinsFor = (run: Parameters<typeof coinParts>[0] & { picked: number }, boosts: Boosts): number => Math.floor(coinParts(run, boosts).reduce((a, b) => a + b, 0) + 1e-9) + run.picked;
