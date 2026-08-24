// lint-exempt:size one job - the numbers the game FEELS like - and two thirds of it is the measurement behind them; split by section and the numbers read together end up apart.
// Every gameplay number in one place. Each constant says what happens when
// you raise it. Values are in world units (the cube is 1 unit wide) and
// seconds unless noted.

// --- Speed ---------------------------------------------------------------

// How hard the engine pushes. Higher = faster launch off the line.
export const ACCELERATION = 35;
// Top speed. The engine's push fades out as you approach it, so the last
// stretch is always gradual.
export const MAX_SPEED = 80;
// Slowdown per second while braking, and how quickly sideways sliding dies
// out. Higher = stronger brakes and shorter slides.
export const FRICTION = 1.2;
// Braking (pushing against current motion) gets this fraction of its forces -
// both the engine push-back and the FRICTION drag - on every input source.
// This soft brake is the tuned, leaderboard-canonical feel (paul's call);
// reverse from a standstill is never scaled, so wall escapes keep full power.
export const BRAKE_SCALE = 0.25;
// Slowdown per second while coasting (throttle released). Much lower than
// FRICTION on purpose: letting go of the gas should glide, not brake.
export const COAST_DRAG = 0.25;

// --- Steering ------------------------------------------------------------

// Base turning rate, radians per second at full steering input. With
// TURN_RAMP_SPEED it sets the tightest non-drift carve radius:
// TURN_RAMP_SPEED / ROTATION_SPEED (~5.6 units). Turns wider than that are
// makeable by slowing and steering; only tighter ones require drift.
export const ROTATION_SPEED = 1;
// Below this speed, steering fades toward zero - the cube can't spin in
// place, like a car that has to be rolling to turn. Lower = full steering
// authority sooner, so slowing down actually tightens the turn (and drops
// the non-drift carve radius floor above) instead of hitting a fixed limit.
export const TURN_RAMP_SPEED = 5;
// Reversing flips the steering direction, but only past this much backwards
// speed. A plain sign() test would flicker mid-drift, where forward velocity
// crosses zero at full speed while the cube is sliding sideways; the deadband
// keeps the flip to deliberate reversing. Below TURN_RAMP_SPEED anyway, so
// turn authority is still ramping in when it engages.
export const REVERSE_STEER_MIN_SPEED = 2;
// Steering is this much stronger while off the throttle - lifting off mid-corner
// turns the nose in more eagerly, like a real car's lift-off oversteer.
export const COAST_ROTATION_MULTIPLIER = 1.4;

// --- Grip ----------------------------------------------------------------
// The tires have one shared "grip budget" per moment. Throttle, holding a
// curve, and straightening out a slide all draw from it - ask for more than
// the budget and everything gets weaker at once. That trade-off is the
// whole driving model.

// Size of the grip budget. Higher = grippier everything. Must stay well
// above ACCELERATION, or plain straight-line throttle eats the entire
// budget and ACCELERATION stops mattering.
export const TIRE_GRIP_MAX = 140;
// "Slip" is the angle between where the cube points and where it actually
// moves. Up to this many degrees of slip, grip is at full strength.
export const SLIP_PEAK_DEG = 10;
// Grip lost per degree of slip beyond the peak. Higher = a provoked slide
// keeps sliding longer instead of straightening itself out.
export const SLIP_FALLOFF_RATE = 0.05;
// Grip never drops below this fraction of the budget, no matter how deep
// the slide - keeps every slide recoverable.
export const SLIP_FALLOFF_FLOOR = 0.5;
// Holding a curve costs grip like a real car's cornering force (it grows
// with speed squared). This is the speed where that cost starts to bite -
// keep it near MAX_SPEED, or even gentle turns get expensive too early.
export const CENTRIPETAL_REFERENCE_SPEED = 100;

// --- The drift button ----------------------------------------------------

// Tapping drift kicks the tail out by this fraction of current speed -
// a tap at high speed snaps hard, at a crawl does almost nothing. Lower =
// a gentle tap makes a small, controllable drift instead of snapping loose.
export const DRIFT_KICK_STRENGTH = 0.15;
// ...but the kick is computed at no less than this speed, so a drift at a
// crawl still breaks traction. Purely proportional, the kick at 15 m/s was
// about 2 m/s of slide, which the tires erased inside a couple of frames -
// which is why drifting under about 20 m/s did visibly nothing.
export const DRIFT_KICK_FLOOR_SPEED = 26;
// Pressing drift while going dead straight has no side to kick toward, so the
// kick is held ARMED and fires the moment steering picks one - drift-then-turn
// works, not just turn-then-drift. Stays armed for as long as drift is held,
// plus this many seconds of grace after releasing it.
export const DRIFT_KICK_ARM_TIME = 0.3;
// Sideways speed (units/s) that counts as "already sliding" when picking which
// way the kick throws the tail. Below it the cube is going straight as far as
// the drift is concerned, so the kick waits for steering instead of firing into
// the noise a curving track always carries.
export const DRIFT_KICK_MIN_LATERAL = 2;
// Steering is this much stronger while drift is held.
export const DRIFT_ROTATION_MULTIPLIER = 2.2;
// The full-grip slip range (SLIP_PEAK_DEG) shrinks toward this fraction as the
// charge builds, which is what lets a slide keep sliding. Reached only at full
// charge, so a tap tips in shallow and a hold tips in deep.
export const DRIFT_SLIP_PEAK_SCALE = 0.35;
// THE DRIFT IS A CHARGE, NOT A LATCH. Holding builds it toward 1 over
// DRIFT_CHARGE_TIME; letting go bleeds it to 0 at 1/DRIFT_RELEASE_TIME per
// second. Because the bleed starts from wherever the build got to, the length
// of a drift is the length of the press.
//
// WHAT THIS REPLACED: a boolean that latched on the kick and kept its own
// condition true, so drift length had nothing to do with press length - measured
// on the shipped build, a 0.15s tap slid for 0.79s and a 2s hold for 0.22s. The
// less you asked for, the more you got. The build is deliberately slower than a
// normal press so press length is still being measured when you let go, and the
// bleed is short so the drift ends with the button.
export const DRIFT_CHARGE_TIME = 0.9;
export const DRIFT_RELEASE_TIME = 0.35;
// A press is worth at least this much charge on the frame it lands, however
// briefly it is held. Without it a build-from-zero flick is cancelled by the
// tires before it becomes anything, and traces identically to no drift at all.
export const DRIFT_TAP_CHARGE = 0.45;
// While drift is HELD, the tire pull that straightens a slide is cut to this
// fraction. This is what makes a held drift keep sliding: without it the tires
// cancel the slide in a fraction of a second no matter how long you hold the
// key. Lower = the slide holds longer; 1 = holding the key does nothing.
export const DRIFT_HELD_GRIP_SCALE = 0.12;
// --- The reward for a drift ------------------------------------------------
// A drift COSTS speed - measured, a held one settles around 32 m/s where the
// gripping line reaches 70. Fair on a hairpin, bad everywhere else, which is why
// drifting read as a handicap. The boost pays it back on the way out, so a drift
// is an investment not a toll - and firing on RELEASE rewards knowing when to
// let go.
//
// EARNED BY COMMITTED SLIDING, not by pressing the button - see the two gates
// below. Without them the optimal line is tapping drift the whole way down every
// straight, which is the classic way this mechanic breaks.
// TWO gates, checking different things. HOLD is the commitment: a shorter drift
// earns nothing however well it went, so the boost stays something you go for.
// WORK is the honesty check - charge actually spent sliding - so a flick down a
// straight cannot pay. There was no duration test at first and it paid out for
// drifts far shorter than intended; Paul's call to put a real floor back.
export const DRIFT_BOOST_MIN_HOLD = 0.4;
export const DRIFT_BOOST_MIN_WORK = 0.1; // seconds of real sliding before anything is owed
// Seconds of boost per second of sliding, i.e. the rate the bar fills. Was 1.9,
// which hit the ceiling after 0.42s of sliding - the whole span from the smallest
// paying drift to the biggest worth doing was 0.32s. 0.65 puts the ceiling 1.23s
// out, a window the player can feel. MAX_S unchanged: a maxed drift is worth what
// it was.
export const DRIFT_BOOST_PER_WORK = 0.65;
export const DRIFT_BOOST_MAX_S = 0.8;
// Extra forward acceleration while it runs, in m/s^2, outside the grip budget -
// the tires hooking up again, not the engine. The point is to make the trade
// even on a corner that suits it, NOT to make drifting faster than gripping
// everywhere. Raise it and drift stops being a choice.
// Below this, a "slide" is a spin or a wall scrape rather than a drift with an
// exit coming - so a banked boost is spent there instead of waiting for a hook-up
// that is not going to happen. Without it the hold in spendBoost never released:
// slip angle is atan2(lateral, forward), which stays large when both are tiny, so
// a cube stopped sideways reads as sliding forever and carried its reward until
// the player drove off - handing them a shove earned by a drift ten seconds ago.
export const DRIFT_BOOST_HOLD_MIN_SPEED = 8;
export const DRIFT_BOOST_ACCEL = 20;

// How much of the drift's extra steering survives at full slip. THE GAME
// COUNTER-STEERS FOR YOU, and this is how hard it does it.
//
// Holding into a corner on full drift used to rotate the nose 200 degrees in two
// seconds, straight past the exit; tapping the other way fixed it and was worth
// 10 m/s. A keyboard player does that without touching the throttle. A touch
// player cannot - the joystick is throttle AND steering on one stick, so
// counter-steering there costs the gas. That made a technique into a platform
// tax on the 44% of players who are on touch. Now the bonus fades as the slide
// deepens and holding one direction settles instead of spinning: counter-steer
// still helps, it is no longer the difference between making the corner or not.
export const DRIFT_SETTLE_FLOOR = 0.3;

// Deepest slip a held drift is allowed to reach, in degrees. Keyboard steering
// is all-or-nothing, so without this cap holding drift through a corner spins
// the cube to a stop. Higher = wilder angles allowed (and easier to spin).
export const DRIFT_MAX_SLIP_DEG = 42;
// When that cap bites, this fraction of the shed sideways speed is redirected
// into forward speed instead of being deleted. 0 = the old behaviour, where the
// cap was a silent velocity sink and a held drift bled 45 m/s down to 20; 1 =
// the cap only ever changes your DIRECTION, never your speed, which makes
// drifting strictly better than gripping. In between, a drift keeps most of
// what it carries into the corner and still pays something for the angle.
export const DRIFT_SLIP_RECOVERY = 0.7;

// --- Hills and walls -----------------------------------------------------

// How strongly slopes push the cube - downhill adds speed, uphill costs it.
export const SLOPE_FORCE = 25;
// Speed lost on first touching a wall, scaled by how square-on the hit is:
// a gentle graze loses almost nothing, head-on loses nearly everything.
export const WALL_IMPACT_FRICTION = 0.7;
// Drag per second while scraping along a wall. Low enough that wall-sliding
// is usable, high enough that it never beats driving the corner properly.
export const WALL_GRIND_FRICTION = 0.6;

// --- Looks (no effect on the racing itself) ------------------------------

export const PLAYER_SIZE = 1;
// How high the wall ribbons are drawn along the track edges.
export const BARRIER_HEIGHT = 0.5;
// How quickly the chase camera catches up to the cube's heading. Higher =
// snappier camera, lower = more lag during spins.
export const CAMERA_SMOOTHING = 6;
// How quickly the cube visually tilts to match slopes and banking.
export const BODY_TILT_SMOOTHING = 10;

// --- Engine internals (leave these alone) --------------------------------

// The simulation always advances in fixed steps of this size, no matter the
// display's frame rate - that's what makes every run exactly reproducible
// and leaderboard times comparable across machines.
export const PHYSICS_TIMESTEP = 1 / 120;
// Longest render gap the simulation will try to catch up on (e.g. after
// the tab was in the background) before just skipping ahead.
export const MAX_FRAME_DELTA = 0.25;
