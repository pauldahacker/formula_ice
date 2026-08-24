// POST a finished survival run. Validates it and keeps the player's best.
// Body: { trackSlug, trackVersion, metres, laps, guestId?, displayName? }.
// Identity comes from the shared seam, same as submit-score.
//
// Its own function rather than a branch in submit-score, for the same reason
// survival_scores is its own table: that one uploads a ghost and keeps the
// LOWEST time, and putting an inverted comparison and a no-ghost path inside it
// would mean every survival deploy touches the function guarding a year of
// time-trial records. This one cannot write to `scores` at all.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { resolveIdentity } from '../_shared/identity.ts';
import { corsHeaders } from '../_shared/cors.ts';

// A run that never left the line is not a score. The upper bound is the one
// number here that is a guess rather than a fact: the melt ramp caps at lap 8
// (src/sim/survival.ts) and the longest lap is ~36s, so a run past a few hundred
// laps is a broken client or a forged body, not a player.
const MIN_METRES = 1;
const MAX_METRES = 5_000_000;
const MAX_LAPS = 10_000;

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...corsHeaders, 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const body = await req.json();
    const trackSlug = String(body.trackSlug ?? '');
    const trackVersion = Number(body.trackVersion ?? 1);
    const metres = Math.round(Number(body.metres));
    // 0-based, matching the client's SurvivalBest.laps - see the migration.
    const laps = Math.round(Number(body.laps ?? 0));

    if (!trackSlug) return json({ error: 'trackSlug required' }, 400);
    if (!Number.isFinite(metres) || metres < MIN_METRES || metres > MAX_METRES)
      return json({ error: 'implausible distance' }, 400);
    if (!Number.isFinite(laps) || laps < 0 || laps > MAX_LAPS)
      return json({ error: 'implausible laps' }, 400);

    const identity = await resolveIdentity(req, body);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Track must exist and be open for submissions.
    const { data: track, error: tErr } = await supabase
      .from('tracks').select('slug').eq('slug', trackSlug).eq('active', true).maybeSingle();
    if (tErr) return json({ error: 'track lookup failed', detail: tErr.message }, 500);
    if (!track) return json({ error: 'unknown track' }, 404);

    // Keep only genuine improvements. INVERTED against submit-score: further is
    // better here, and distance decides - the same rule saveSurvivalBest applies
    // locally, so the board and the local best can never disagree about which of
    // two runs was the good one.
    const { data: existing } = await supabase
      .from('survival_scores').select('metres')
      .eq('track_slug', trackSlug).eq('track_version', trackVersion).eq('user_id', identity.userId)
      .maybeSingle();
    if (existing && existing.metres >= metres) return json({ improved: false, best_metres: existing.metres });

    // Player row first: survival_scores has a foreign key onto it, and it is the
    // single source of the display name across every board.
    const { error: pErr } = await supabase
      .from('players')
      .upsert(
        { user_id: identity.userId, display_name: identity.displayName, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      );
    if (pErr) throw pErr;

    const { error: sErr } = await supabase
      .from('survival_scores')
      .upsert(
        {
          track_slug: trackSlug, track_version: trackVersion, user_id: identity.userId,
          metres, laps, verified: identity.verified,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'track_slug,track_version,user_id' }
      );
    if (sErr) throw sErr;

    return json({ improved: true, best_metres: metres });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
