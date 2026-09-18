// POST where a player stands on the Grand Prix ladder, after a race.
// Body: { icicles, tier, races, guestId?, displayName? }.
// Identity comes from the shared seam, same as submit-score and submit-survival.
//
// A STANDING, NOT A RECORD: it goes down as well as up, so there is no "keep the
// better one" here. The new value is taken if it is plausible, and migration
// 0047's header says what that can and cannot promise - there is no ghost to
// check a rating against, so this bounds how FAST a row may move, to the speed
// of actually playing, and nothing more.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { resolveIdentity } from '../_shared/identity.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { checkStanding } from '../_shared/gpcheck.ts';

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...corsHeaders, 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const body = await req.json();
    const icicles = Math.round(Number(body.icicles));
    const tier = Math.round(Number(body.tier));
    const races = Math.round(Number(body.races));

    const next = { icicles, tier, races };
    const identity = await resolveIdentity(req, body);
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const { data: row } = await supabase
      .from('gp_ladder').select('icicles,tier,races,updated_at,seeded,start_icicles').eq('user_id', identity.userId).maybeSingle();
    // A SEEDED row is a placement from their time-trial pace (0047), not something they did:
    // there is no standing to move FROM. It is where their ladder STARTS, though - a veteran
    // begins at their seed - so "how far could they have come" is measured from there.
    const held = row && !row.seeded ? { ...row, updatedAtMs: new Date(row.updated_at).getTime() } : null;
    const verdict = checkStanding(next, held, Date.now(), row?.start_icicles ?? undefined);
    if (verdict === 'unchanged') return json({ accepted: true, unchanged: true });
    if (verdict) return json({ error: verdict }, verdict === 'too many races for the time' ? 429 : 400);

    // Player row first: gp_ladder has a foreign key onto it, and it is the single
    // source of the display name across every board.
    const { error: pErr } = await supabase
      .from('players')
      .upsert(
        { user_id: identity.userId, display_name: identity.displayName, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      );
    if (pErr) throw pErr;

    const { error: lErr } = await supabase
      .from('gp_ladder')
      .upsert(
        { user_id: identity.userId, icicles, tier, races, verified: identity.verified, seeded: false, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      );
    if (lErr) throw lErr;

    return json({ accepted: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
