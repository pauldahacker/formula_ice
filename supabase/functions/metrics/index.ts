// The metrics dashboard, served from the edge and rendered on the server.
//
// WHY THIS EXISTS. metrics.html is a local tool that embeds the SERVICE key in the
// browser bundle, which is why it throws on a production build and is not a build
// input. That key is not read-only: it bypasses RLS entirely, so anyone holding it
// can rewrite scores, empty the leaderboard or delete players. Any scheme that put
// that page behind a public URL - a tunnel, a static host - would be handing out
// database admin to whoever found the link.
//
// Here the key never leaves the edge. Supabase injects SUPABASE_SERVICE_ROLE_KEY
// into the function's environment; the queries run here and the phone receives
// finished HTML. There is nothing in the response to steal.
//
// The page is rendered server-side rather than shipped as an app that fetches: it
// is a page of numbers read once and closed, so a second round trip and a
// client-side renderer would buy nothing, and every refresh is live by
// construction.
//
// THE GATE is a shared secret in METRICS_TOKEN, passed as ?k=. Deliberately not
// Supabase Auth: this has one reader, and a login screen plus a session plus an
// allowlisted user id is a great deal of moving parts to admit one person. A wrong
// or missing token answers 404 rather than 401 - a 401 confirms the endpoint is
// real and worth attacking, and there is nothing here that needs to be discoverable.
//
// Rotating it is `supabase secrets set METRICS_TOKEN=<new>`; old links die at once.

const PROJECT_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TOKEN = Deno.env.get('METRICS_TOKEN') ?? '';

// Constant-time-ish compare. The timing signal on a string compare is tiny over a
// network, but the cost of not doing it is also tiny.
function tokenOk(given: string): boolean {
  if (!TOKEN || given.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < TOKEN.length; i++) diff |= TOKEN.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

type Row = Record<string, unknown>;

// Why a view came back empty, keyed by view name. An empty section and a broken
// one look identical on the page otherwise, and "no rows in this window" is a
// confident lie to tell about a query that never ran.
const failures: string[] = [];

async function view(path: string): Promise<Row[]> {
  const name = path.split('?')[0];
  try {
    const res = await fetch(`${PROJECT_URL}/rest/v1/${path}`, {
      headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` },
    });
    if (!res.ok) {
      failures.push(`${name}: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
      return [];
    }
    return (await res.json()) as Row[];
  } catch (e) {
    // One unreachable view leaves its section empty, not the whole page - but it
    // says so at the foot rather than pretending the window was quiet.
    failures.push(`${name}: ${(e as Error).message}`);
    return [];
  }
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

const n = (v: unknown) => (v === null || v === undefined ? '–' : Number(v).toLocaleString('en-US'));
const pct = (v: unknown) => (v === null || v === undefined ? '–' : `${v}%`);
const secs = (ms: unknown) => (ms === null || ms === undefined ? '–' : `${(Number(ms) / 1000).toFixed(3)}s`);

function table(head: string[], rows: string[][]): string {
  if (!rows.length) return `<p class="empty">No rows in this window.</p>`;
  return (
    `<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  );
}

function tile(value: string, label: string, sub = ''): string {
  return (
    `<div class="tile"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div>` +
    (sub ? `<div class="s">${esc(sub)}</div>` : '') +
    `</div>`
  );
}

// Paris, because that is the clock the game is read on and the one every daily
// bucket in the database uses (migration 0034).
const paris = (iso: unknown) => {
  if (!iso) return '–';
  const d = new Date(String(iso));
  if (isNaN(d.getTime())) return '–';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace(',', '');
};

async function page(since: string): Promise<string> {
  const [funnel, conv, gate, recent, playtime, byHour, loadFunnel, outcome] = await Promise.all([
    view(`v_funnel_users_daily?day=gte.${since}&order=day.desc`),
    view(`v_gameplay_conversion_daily?source=eq.crazygames&day=gte.${since}&order=day.desc`),
    view(`v_trainer_gate`),
    view(`v_top_players?order=last_seen.desc&limit=30`),
    view(`v_playtime_daily?day=gte.${since}&order=day.desc`),
    view(`v_plays_by_hour?day=gte.${since}`),
    view(`v_load_funnel_daily?order=day.desc&limit=30`),
    view(`v_trainer_outcome?day=gte.${since}`),
  ]);

  const sum = (rows: Row[], k: string) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const today = funnel[0] ?? {};
  const rate = (rows: Row[]) => {
    const v = sum(rows, 'visits');
    return v ? (100 * sum(rows, 'plays_1min')) / v : null;
  };
  const mouse = conv.filter((r) => r.device === 'mouse');
  const touch = conv.filter((r) => r.device === 'touch');
  const pt = playtime[0] ?? {};

  // Conversion folded per day, since the view is one row per day PER DEVICE.
  const days = new Map<string, { v: number; m: number; mouse?: unknown; touch?: unknown }>();
  for (const r of conv) {
    const k = String(r.day);
    const a = days.get(k) ?? { v: 0, m: 0 };
    a.v += Number(r.visits ?? 0);
    a.m += Number(r.plays_1min ?? 0);
    if (r.device === 'mouse') a.mouse = r.pct_gameplay_conversion;
    if (r.device === 'touch') a.touch = r.pct_gameplay_conversion;
    days.set(k, a);
  }

  const hours = new Map<number, number>();
  for (const r of byHour) hours.set(Number(r.hour), (hours.get(Number(r.hour)) ?? 0) + Number(r.plays ?? 0));
  const peak = Math.max(1, ...hours.values());
  const bars = Array.from({ length: 24 }, (_, h) => {
    const v = hours.get(h) ?? 0;
    return (
      `<div class="bar" title="${h}:00 — ${v} plays">` +
      `<div class="fill" style="height:${Math.max(3, Math.round((100 * v) / peak))}%"></div>` +
      `<span>${h % 3 === 0 ? h : ''}</span></div>`
    );
  }).join('');

  const loadRows = loadFunnel
    .filter((r) => r.source === 'crazygames')
    .map((r) => [
      esc(r.day),
      esc(r.device),
      n(r.arrivals),
      pct(r.pct_left_downloading),
      pct(r.pct_left_building),
      `<b>${pct(r.pct_reached_gameplay)}</b>`,
    ]);

  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Formula Ice — metrics</title>
<style>
:root{--ground:#f2f7fb;--surface:#fff;--line:#d8e4ee;--ink:#0b2434;--muted:#5b7386;
--accent:#1c7fb5;--good:#1d8a53;--bad:#bf3d33;--tile:#eaf3fa}
@media (prefers-color-scheme:dark){:root{--ground:#0a1120;--surface:#131e30;--line:#22334b;
--ink:#e6f1fa;--muted:#8ca2b8;--accent:#7fd0ff;--good:#3fbf7f;--bad:#e4685d;--tile:#182740}}
*{box-sizing:border-box}
body{margin:0;padding:20px 16px calc(48px + env(safe-area-inset-bottom));background:var(--ground);
color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
-webkit-text-size-adjust:100%}
body>*{max-width:760px;margin-inline:auto}
header{display:flex;flex-direction:column;gap:2px;margin-bottom:22px}
.eyebrow{margin:0;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);font-weight:600}
h1{margin:0;font-size:30px;letter-spacing:-.02em}
.stamp{margin:0;color:var(--muted);font-size:13px}
form{display:flex;gap:8px;align-items:center;margin-bottom:26px;flex-wrap:wrap}
label{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;font-weight:600}
input[type=date]{font:inherit;padding:7px 10px;border:1px solid var(--line);border-radius:8px;
background:var(--surface);color:var(--ink)}
button{font:inherit;font-weight:600;padding:7px 16px;border:1px solid var(--accent);border-radius:8px;
background:var(--accent);color:var(--ground);cursor:pointer}
button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
section{margin-bottom:30px;display:flex;flex-direction:column;gap:10px}
h2{margin:0;font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);font-weight:600}
.note{margin:0;color:var(--muted);font-size:13px;max-width:62ch}
.empty{margin:0;color:var(--muted);font-size:13px;font-style:italic}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(148px,1fr));gap:10px}
.tile{background:var(--tile);border:1px solid var(--line);border-radius:10px;padding:12px}
.tile .v{font:600 26px/1.1 ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;
letter-spacing:-.02em}
.tile .l{margin-top:4px;font-size:12px;font-weight:600}
.tile .s{margin-top:2px;font-size:11px;color:var(--muted)}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:9px 11px;text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left}
thead th{position:sticky;top:0;background:var(--surface);font-size:11px;letter-spacing:.06em;
text-transform:uppercase;color:var(--muted);font-weight:600;border-bottom:1px solid var(--line)}
tbody td{border-top:1px solid var(--line);font-variant-numeric:tabular-nums}
tbody td:not(:first-child){font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.chip{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600;
font-family:inherit}
.chip.good{background:color-mix(in srgb,var(--good) 18%,transparent);color:var(--good)}
.chip.bad{background:color-mix(in srgb,var(--bad) 18%,transparent);color:var(--bad)}
.chip.dim{background:color-mix(in srgb,var(--muted) 16%,transparent);color:var(--muted)}
.chart{display:grid;grid-template-columns:repeat(24,1fr);gap:2px;align-items:end;height:130px;
padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
.bar{display:flex;flex-direction:column;justify-content:flex-end;height:100%;gap:4px}
.fill{background:var(--accent);border-radius:2px 2px 0 0;min-height:3px}
.bar span{font-size:9px;color:var(--muted);text-align:center;font-variant-numeric:tabular-nums;height:12px}
footer{color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:14px}
.fail{margin-top:10px;padding:10px;border-radius:8px;font-family:ui-monospace,monospace;font-size:11px;
background:color-mix(in srgb,var(--bad) 14%,transparent);color:var(--bad);word-break:break-word}
</style></head><body>

<header>
  <p class="eyebrow">Formula Ice</p>
  <h1>Metrics</h1>
  <p class="stamp">Live — ${esc(paris(new Date().toISOString()))} Paris</p>
</header>

<form id="win" onsubmit="return false">
  <label for="since">Since</label>
  <input id="since" type="date" value="${esc(since)}">
  <button type="button" id="go">Reload</button>
</form>
<script>
// Rewrites the FRAGMENT and reloads, rather than submitting a GET.
//
// The first version put the token in a hidden field and let the form submit it.
// That would have written the secret into the query string, and from there into
// browser history, the address bar and the Referer of anything the page linked to
// - undoing the entire reason it travels in the fragment. The fragment is also
// where the shell on GitHub Pages expects to find it, so a GET here would have
// navigated away from the shell and left the token behind on a page that cannot
// use it.
//
// The token is never read here, only preserved: whatever is before the first & in
// the fragment is kept exactly as it arrived.
(function () {
  var go = document.getElementById('go');
  if (!go) return;
  go.addEventListener('click', function () {
    var frag = location.hash.slice(1);
    var token = frag.split('&')[0];
    var since = document.getElementById('since').value;
    location.hash = token + (since ? '&since=' + since : '');
    location.reload();
  });
})();
</script>

<section>
  <h2>Where it stands</h2>
  <div class="tiles">
    ${tile(n(today.players), 'players today', String(today.day ?? ''))}
    ${tile(rate(mouse) === null ? '–' : `${rate(mouse)!.toFixed(1)}%`, 'desktop conversion', 'CG-comparable')}
    ${tile(rate(touch) === null ? '–' : `${rate(touch)!.toFixed(1)}%`, 'mobile conversion', 'post-load only')}
    ${tile(
      pt.avg_s ? `${Math.floor(Number(pt.avg_s) / 60)}m${String(Number(pt.avg_s) % 60).padStart(2, '0')}s` : '–',
      'avg driving play',
      `median ${pt.median_s ?? '–'}s`
    )}
    ${tile(n(sum(playtime, 'plays')), 'total plays', `since ${since}`)}
    ${tile(
      n(sum(playtime, 'played')),
      'that drove',
      // The gap between the two is the plays that opened a track and never moved.
      sum(playtime, 'plays')
        ? `${((100 * sum(playtime, 'played')) / sum(playtime, 'plays')).toFixed(0)}% of plays`
        : ''
    )}
  </div>
</section>

<section>
  <h2>Recent players</h2>
  <p class="note">Most recently active first. "(no name yet)" means they never had a score submitted.</p>
  ${table(
    ['player', 'laps', 'tracks', 'cleared', 'medals', 'pause', 'last seen'],
    recent.map((r) => [
      esc(r.player),
      n(r.laps),
      n(r.tracks_played),
      n(r.tracks_cleared),
      n(r.tracks_with_a_medal),
      r.opened_pause ? '<span class="chip good">yes</span>' : '<span class="chip dim">no</span>',
      esc(paris(r.last_seen)),
    ])
  )}
</section>

<section>
  <h2>Daily funnel</h2>
  <p class="note">One player-day per row: a guest id that showed up, and how far it got.</p>
  ${table(
    ['day', 'players', 'opened', 'raced', 'finished', 'paused'],
    funnel.map((r) => [
      esc(r.day),
      n(r.players),
      pct(r.pct_opened_track),
      pct(r.pct_started_race),
      pct(r.pct_finished_lap),
      pct(r.pct_opened_pause),
    ])
  )}
</section>

<section>
  <h2>Gameplay conversion</h2>
  <p class="note">Plays of 1min+ over visits, CrazyGames only. Read <b>mouse</b> against their score;
  mobile counts only visits that loaded, so it reads far above theirs.</p>
  ${table(
    ['day', 'visits', '1min+', 'both', 'mouse', 'touch'],
    [...days.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, v]) => [
        esc(day),
        n(v.v),
        n(v.m),
        v.v ? `${((100 * v.m) / v.v).toFixed(1)}%` : '–',
        pct(v.mouse),
        pct(v.touch),
      ])
  )}
</section>

<section>
  <h2>Loading</h2>
  <p class="note">From the arrive beacon: who left while downloading (a size problem) against who left
  while the scene built (a device problem). Empty until a build carrying it is live.</p>
  ${table(['day', 'device', 'arrivals', 'left loading', 'left building', 'reached play'], loadRows)}
</section>

<section>
  <h2>The Professor Ice gate</h2>
  <p class="note">Red where the typical player's best is slower than the trainer.</p>
  ${table(
    ['track', 'finished a lap', 'cleared', 'of finishers', 'median', 'trainer'],
    gate.map((r) => {
      const hard = r.median_best_ms != null && r.trainer_ms != null && Number(r.median_best_ms) > Number(r.trainer_ms);
      return [
        esc(r.display_name ?? r.track_slug),
        n(r.players_finished_a_lap),
        n(r.beat_trainer),
        `<span class="chip ${hard ? 'bad' : 'good'}">${pct(r.pct_of_finishers_beat_trainer)}</span>`,
        secs(r.median_best_ms),
        secs(r.trainer_ms),
      ];
    })
  )}
</section>

<section>
  <h2>Either side of the gate</h2>
  <p class="note">Of the players who finished a lap and so actually met Professor Ice: who gave up in
  front of him, and of those who beat him, what they did next.
  <b>More laps</b> = finished another lap on that same track after the winning one.
  <b>Other track</b> = opened a different track after it. The two overlap - doing both is the best
  outcome there is, and hiding it to make the columns sum would be the wrong trade - so
  <b>carried on</b> is winners minus stopped, not the two added.
  Today this is the gate opening in SILENCE: the medal celebration is not deployed yet, so this is the
  baseline to read the same table against once it is.</p>
  ${table(
    ['track', 'met him', 'gave up', 'beat him', 'more laps', 'other track', 'stopped', 'carried on'],
    [...outcome
      .reduce((m, r) => {
        const k = String(r.display_name);
        const a = m.get(k) ?? { met: 0, gave: 0, beat: 0, kept: 0, moved: 0, stopped: 0 };
        a.met += Number(r.finished_a_lap ?? 0);
        a.gave += Number(r.gave_up ?? 0);
        a.beat += Number(r.beat_trainer ?? 0);
        a.kept += Number(r.kept_racing ?? 0);
        a.moved += Number(r.moved_on ?? 0);
        a.stopped += Number(r.stopped ?? 0);
        return m.set(k, a);
      }, new Map<string, { met: number; gave: number; beat: number; kept: number; moved: number; stopped: number }>())
      .entries()]
      .sort((a, b) => b[1].met - a[1].met)
      .map(([name, a]) => {
        // Carried on = beat him and did SOMETHING afterwards, which is the winners
        // minus the ones who stopped. Derived that way rather than kept+moved, which
        // would double-count anyone who did both.
        const carried = a.beat - a.stopped;
        const gaveUpHard = a.met && (100 * a.gave) / a.met > 45;
        return [
          esc(name),
          n(a.met),
          `<span class="chip ${gaveUpHard ? 'bad' : 'dim'}">${a.met ? ((100 * a.gave) / a.met).toFixed(0) : '–'}%</span>`,
          n(a.beat),
          n(a.kept),
          n(a.moved),
          n(a.stopped),
          `<b>${a.beat ? ((100 * carried) / a.beat).toFixed(0) : '–'}%</b>`,
        ];
      })
  )}
</section>

<section>
  <h2>Playtime</h2>
  <p class="note">The CrazyGames-comparable clock: gameplay only, and only while the page is visible.</p>
  ${table(
    ['day', 'plays', 'avg', 'median', 'longest', 'laps'],
    playtime.map((r) => [
      esc(r.day),
      n(r.plays),
      `${Math.floor(Number(r.avg_s ?? 0) / 60)}m${String(Number(r.avg_s ?? 0) % 60).padStart(2, '0')}s`,
      `${Math.floor(Number(r.median_s ?? 0) / 60)}m${String(Number(r.median_s ?? 0) % 60).padStart(2, '0')}s`,
      `${Math.floor(Number(r.longest_s ?? 0) / 60)}m`,
      String(r.avg_laps ?? '–'),
    ])
  )}
</section>

<section>
  <h2>Plays by hour</h2>
  <p class="note">Europe/Paris, summed over the window.</p>
  <div class="chart">${bars}</div>
</section>

<footer>Rendered at the edge. The service key stays server-side and is never sent to this page.${
    failures.length
      ? `<div class="fail"><b>${failures.length} view(s) failed:</b><br>${failures
          .map((f) => esc(f))
          .join('<br>')}</div>`
      : ''
  }</footer>
</body></html>`;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type',
        'access-control-allow-methods': 'GET, OPTIONS',
      },
    });
  }
  if (!tokenOk(url.searchParams.get('k') ?? '')) {
    return new Response('Not found', { status: 404, headers: { 'access-control-allow-origin': '*' } });
  }
  // Default window is the CrazyGames launch day, the same cut the local dashboard
  // opens on. Validated rather than interpolated raw - it goes into a PostgREST
  // filter, and "any string the caller likes" is how that becomes their query.
  const raw = url.searchParams.get('since') ?? '2026-08-06';
  const since = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '2026-08-06';
  return new Response(await page(since), {
    headers: {
      // Declared text/html, but Supabase's gateway rewrites it to text/plain and
      // adds x-content-type-options: nosniff on every response from *.supabase.co
      // - an anti-phishing policy, and it applies to Storage too, so there is no
      // way to have a browser RENDER a page served from this project. Measured,
      // not assumed: both were checked.
      //
      // So this is fetched rather than navigated to. The shell in docs/metrics.html
      // sits on GitHub Pages, which serves real text/html, and document.write()s
      // what comes back. The declared type below is what that shell would want if
      // the gateway ever stopped rewriting it.
      'content-type': 'text/html; charset=utf-8',
      // The token is the gate, not the origin - so any origin may fetch, and
      // without the token every origin gets a 404.
      'access-control-allow-origin': '*',
      // Never cached, anywhere: the whole point is that a refresh is live, and a
      // CDN copy of a token-gated page is a copy that outlives the token.
      'cache-control': 'no-store, private',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
});
