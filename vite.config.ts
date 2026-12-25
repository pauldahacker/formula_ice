import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { rmSync, readFileSync } from 'node:fs';

// Everywhere that isn't CrazyGames takes the same build: itch, and portals that
// reject a competitor's SDK outright (Y8: "game using CG SDK. please use Y8
// SDK"). `NO_CG_SDK=1` ships the game with that one script tag gone. Nothing
// else has to change - src/net/crazygames.ts no-ops when the SDK is absent.
// Y8 goes one step further: their QA verifies THEIR SDK is initialised, so the
// Y8 build (`Y8_SDK=1`, which implies no CG SDK) injects the y8 loader and an
// init with the game's App ID into <head>. No adConfig - the game ships ad-free
// (Paul) and Y8 lists ads as recommended, not required. The App ID is a public
// client identifier that is visible in the page source on y8.com anyway.
const y8Sdk = process.env.Y8_SDK === '1';
const noCgSdk = process.env.NO_CG_SDK === '1' || y8Sdk;
// `NO_GP=1`: the game without Grand Prix, endless and time trial alone (Paul 2026-12-24, for itch: `npm run zip:itch`).
// Its page is not built, its packs are taken out of the folder, and src/data/mode.ts drops it from the menu's switch.
const noGp = process.env.NO_GP === '1';
const OUT_DIR = y8Sdk ? 'dist-y8' : noGp ? 'dist-itch' : noCgSdk ? 'dist-nosdk' : 'dist';
const Y8_APP_ID = '6a9eac7b38fed6db2f261fc8';
// Y8's numeric game id (#282421), requested by their QA: the second init()
// argument, which is also what switches their ad breaks on (net/y8ads.ts).
const Y8_GAME_ID = '282421';

// The loading screen (src/core/loading.html) written into both pages, its picture inside it: it has to show before
// anything else has been fetched. The picture is the title in the menu's old lettering, Rubik Maps (125 kB as a font).
function loadingScreen(): Plugin {
  const at = (f: string) => fileURLToPath(new URL(f, import.meta.url));
  return {
    name: 'loading-screen',
    transformIndexHtml: { order: 'pre', handler: (html) => {
      const b64 = (f: string) => readFileSync(at(`./src/assets/${f}`)).toString('base64');
      const bare = (f: string) => readFileSync(at(`./src/core/${f}`), 'utf8').replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, '');
      // In ONE pass: done one after the other, the cube's own base64 held the letters "WAY" and the way round was written into it.
      const put: Record<string, () => string> = { 'url(TITLE)': () => 'var(--title)', 'url(STILL)': () => 'var(--still)', DRIFT_LOOP: () => bare('loadingcube.js'), "'CUBE'": () => `'${b64('loading/cube.webp')}'`, WAY: () => readFileSync(at('./src/assets/loading/cube.json'), 'utf8'),
        '--p: 0;': () => `--title: url(data:image/webp;base64,${b64('title.webp')}); --still: url(data:image/webp;base64,${b64('loading/aurora.webp')}); --p: 0;` };
      const screen = bare('loading.html').replace(/url\(TITLE\)|url\(STILL\)|DRIFT_LOOP|'CUBE'|WAY|--p: 0;/g, (k) => put[k]());
      return html.replace('<!--loading: src/core/loading.html-->', () => screen);
    } },
  };
}

function dropRacePacks(): Plugin {
  let out = '';
  return {
    name: 'drop-race-packs',
    configResolved: (c) => { out = `${c.root}/${c.build.outDir}`; if (c.build.outDir.startsWith('/')) out = c.build.outDir; },
    closeBundle: () => rmSync(`${out}/packs`, { recursive: true, force: true }),
  };
}

function dropCrazyGamesSdk(): Plugin {
  return {
    name: 'drop-crazygames-sdk',
    transformIndexHtml(html) {
      // The comment above the tag goes too - HTML comments survive into dist, and
      // "why this build has no CrazyGames SDK" is a note for this repo, not for a
      // moderator reading the file they were sent.
      return html
        .replace(/^[ \t]*<!--(?:(?!-->)[^])*?CrazyGames SDK(?:(?!-->)[^])*?-->\n/m, '')
        .replace(/^[ \t]*<script[^>]*crazygames-sdk[^>]*><\/script>\n/m, '');
    },
  };
}

// The Y8 SDK, loaded from their CDN (their integration notes forbid bundling a
// copy) and initialised on its ready event - the snippet from the Y8 developer
// page, with adConfig carrying the game id. `autoLogin` lets y8.com sign its users in; the game's
// own identity stays guest-based and reads nothing from it, so this is purely
// the handshake their QA looks for.
//
// END OF BODY, not head: the SDK's auto-login appends a hidden iframe to
// document.body the moment it is initialised, and from <head> the async CDN
// script can win the race against the parser - body was still null, and their
// code threw (photographed on localhost:8000). Off y8.com the login then
// resolves anonymous with a logged "states do not match", which is their
// documented off-platform behaviour, not a fault in the integration.
function injectY8Sdk(): Plugin {
  return {
    name: 'inject-y8-sdk',
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: 'script',
            injectTo: 'body',
            attrs: { src: 'https://cdn.y8.com/minimal-sdk/2-0/y8.min.js', async: true },
          },
          {
            tag: 'script',
            injectTo: 'body',
            children:
              `window.addEventListener("y8sdk.ready",function(){` +
              `try{var s=y8.sdk();s.init({appId:${JSON.stringify(Y8_APP_ID)},autoLogin:true},{gameId:${JSON.stringify(Y8_GAME_ID)}});` +
              `s.onAuth(function(){})}catch(e){}},{once:true});` +
              `if(window.y8&&window.y8.emitReadyEvent){window.y8.emitReadyEvent()}`,
          },
        ],
      };
    },
  };
}

// Start three.js downloading a round trip earlier on the track path.
//
// Every boot module is a dynamic import (main.ts holds them behind a Promise.all
// so the menu never pays for three), which means the browser cannot know three
// exists until main.ts has downloaded, parsed and begun executing. The boot is
// therefore strictly serial - HTML, then main.js, then the 178 kB gzipped chunk
// that is 87% of the bytes - and Vite emits no modulepreload for dynamic imports,
// so nothing overlaps. On a phone that is a whole extra round trip plus main.js's
// own transfer before the big download even starts.
//
// Injected as an inline script rather than a static <link> because the menu must
// NOT preload three: renderHome defers it behind afterLoad() on purpose, and a
// preload would put it back on the critical path for exactly the page that was
// carefully kept clear of it. The condition mirrors the one main.ts branches on,
// and has to keep mirroring it: an explicit ?track=, or a first-time TOUCH
// visitor - firstVisitTrack() is coarse-pointer-only again since 2026-08-26 (a
// desktop first-timer gets the menu; the round trip and its reasoning live on
// the function, see trackselect.ts). Returning visitors without ?track= get the
// menu, and only they and desktop first-timers should skip the preload.
// Anything that throws (storage blocked) simply skips the preload, which costs
// a round trip and breaks nothing.
const DROP_TO_ENDLESS = true; // mirrors src/data/mode.ts ENDLESS_OPEN: a first visit is dropped into an endless run, which races nobody, so no pack is fetched for it
const STARTER_PACK = 'packs/stage-1.json'; // stage one's opponents (src/net/stagepack.ts): the first-visit drop lands there

function preloadTrackBoot(): Plugin {
  return {
    name: 'preload-track-boot',
    // post, so the chunk names are settled and the tag lands after Vite's own.
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.bundle) return html; // dev server: nothing is chunked yet
        // Every chunk the track boot needs, which is all of them but two: the
        // entry, already in the HTML, and menubg, which only the menu ever loads.
        // three is 87% of the bytes and the reason this exists, but the other
        // nineteen are discovered at the same instant and so pay the same serial
        // cost - they are small enough that preloading them is one round trip
        // saved for nothing, and they are all needed before the scene can build.
        const boot = Object.entries(ctx.bundle)
          .filter(([, c]) => c.type === 'chunk' && !c.isEntry && !/menubg/.test(c.facadeModuleId ?? ''))
          .map(([f]) => f)
          .sort((a, b) => (/three\.module/.test(a) ? -1 : /three\.module/.test(b) ? 1 : 0));
        if (!boot.length) return html;
        return {
          html,
          tags: [
            {
              tag: 'script',
              injectTo: 'head-prepend',
              children:
                `try{var p=new URLSearchParams(location.search);` +
                // Mirrors trackselect.ts dropsFirstVisit: every first-time visitor, on every
                // device and portal. They are about to be redirected to race.html, which
                // needs these same chunks - so this warms its cache during the hop.
                `var firstVisit=!localStorage.getItem('webcube.lastTrack');` +
                `if(p.has('track')||firstVisit){` +
                `${JSON.stringify(boot)}.forEach(function(f){` +
                `var l=document.createElement('link');l.rel='modulepreload';` +
                `l.href='./'+f;document.head.appendChild(l)});` +
                // ...and the five opponents of their first race, which ship with the game
                // (src/net/starterpack.ts): fetched during the hop, so race.html finds them
                // in the cache. The file name is the FIRST track's; a test holds the two together.
                (DROP_TO_ENDLESS ? '' : `if(firstVisit){var k=document.createElement('link');k.rel='preload';k.as='fetch';` +
                `k.crossOrigin='anonymous';k.href='./${STARTER_PACK}';document.head.appendChild(k)}`) +
                `}}catch(e){}`,
            },
          ],
        };
      },
    },
  };
}

// Only index.html is bundled into dist/. The editor is a dev-only tool: it still
// works under `vite dev` (the dev server serves every HTML file), it's just kept
// out of the published build we ship to CrazyGames.
export default defineConfig(({ command }) => ({
  // Relative asset URLs: CrazyGames serves the game from a subpath, so absolute
  // "/asset" paths would 404. Their docs require relative paths.
  base: './',
  plugins: [
    loadingScreen(),
    ...(noCgSdk ? [dropCrazyGamesSdk()] : []),
    ...(y8Sdk ? [injectY8Sdk()] : []),
    ...(noGp ? [{ ...dropRacePacks(), apply: 'build' as const }] : []),
    preloadTrackBoot(),
  ],
  // Folded into the bundle so the SDK lookup in src/net/crazygames.ts drops out
  // of the Y8 build along with the script tag above.
  define: {
    __CG_SDK__: String(!noCgSdk),
    // Off the menu on the dev server too since 2026-12-25 (Paul: "hide grand prix for me now too on localhost"); `GP=1 npm run dev` shows it.
    __GRAND_PRIX__: String(!noGp && (command === 'build' || process.env.GP === '1')),
    // Which portal this build is for, stamped into the console at boot so a
    // zip can be told apart from the running page (boot.ts).
    __BUILD_FLAVOR__: JSON.stringify(y8Sdk ? 'y8' : noCgSdk ? 'itch' : 'crazygames'),
  },
  build: {
    // Its own folder, so the two uploads can never be confused for each other -
    // and so a portal build doesn't quietly overwrite the CrazyGames one.
    outDir: OUT_DIR,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        // Grand Prix (the melt race). Its tuning panel is DEV-only (dev/race.ts).
        ...(noGp ? {} : { race: fileURLToPath(new URL('./race.html', import.meta.url)) }),
      },
    },
  },
}));
