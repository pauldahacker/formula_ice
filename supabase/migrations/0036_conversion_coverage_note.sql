-- Why this view's mobile number cannot equal the one CrazyGames reports.
--
-- No SQL change: v_gameplay_conversion_daily counts what it can see and counts it
-- correctly. What it cannot see is the point, and it is worth recording against
-- the view itself rather than only in a dashboard string, because the next person
-- to compare the two numbers will reach for the view first.
--
-- 0035 got the numerator right and the desktop figure landed 4 points above
-- theirs, which is the expected direction and size. Mobile did not: this view says
-- ~73%, they report 40.56% for the same window. Inverting their percentages
-- against this numerator - their visits = our plays_1min / their rate - says how
-- many visits each of us is counting (2026-08-06 to -11, CrazyGames only):
--
--     device        our visits   plays>=1min   ours   theirs   implied theirs   seen
--     Desktop            2,968         2,199  74.1%   70.01%            3,141    94%
--     Mobile+Tablet      2,853         2,085  73.1%   40.56%            5,141    56%
--
-- So the numerators agree and the denominators do not: on desktop we see 94% of
-- the visits they count, on mobile 56%.
--
-- The corroboration is the traffic mix that falls out of it. Our events say this
-- game's audience is 49% mobile, which is not what a CrazyGames audience looks
-- like. The implied one is 62% mobile - ordinary for the platform. A wrong
-- numerator, or noise, would not invert into a plausible traffic mix; a
-- systematically short mobile denominator does.
--
-- The mechanism we cannot verify from this side, only infer: our first event fires
-- when the bundle has downloaded and run, so a visit that never gets that far is
-- invisible here by construction, while "a visit of the game page" on their side
-- is counted before it. On mobile the game sits behind their splash and does not
-- begin loading until the player taps it; on desktop it loads with the page. That
-- fits a 44% mobile shortfall against a 6% desktop one, and nothing else we can
-- measure does - in-bundle load abandonment (0021) is 1.3-3.1% on both devices,
-- nowhere near enough, and that is the only part of the loading funnel our own
-- code is present for.
--
-- What this view therefore means: gameplay conversion among visits that LOADED the
-- game. On desktop that is within a few points of their figure and can be read as
-- the same measurement. On mobile it is a different measurement with a different
-- denominator, and it is the more actionable of the two for anything inside the
-- game - it just cannot be quoted against their mobile score.
comment on view v_gameplay_conversion_daily is
  'Plays (one gameplayStart..gameplayStop = one track opened) of >=60s of visible '
  'gameplay time, over visits. DENOMINATOR IS VISITS THAT LOADED THE GAME, not '
  'arrivals at the page: our first event needs the bundle to have run. Desktop '
  'lands within ~4 points of the CrazyGames figure; mobile reads far above theirs '
  '(73% against 40.56% over 2026-08-06..11) because we see only ~56% of the mobile '
  'visits they count, against ~94% on desktop. See migration 0036.';

comment on view v_play_segments is
  'One row per gameplayStart..gameplayStop - for this game, one track opened. '
  'Segment boundaries come from active_ms dropping, which only happens on a fresh '
  'page load. Use this, not v_plays, when the unit needs to be a play; v_plays '
  'stitches a visit back together and is the right unit for playtime per visit.';
