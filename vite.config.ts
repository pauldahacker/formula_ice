import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

// Everywhere that isn't CrazyGames takes the same build: itch, and portals that
// reject a competitor's SDK outright (Y8: "game using CG SDK. please use Y8
// SDK"). `NO_CG_SDK=1` ships the game with that one script tag gone. Nothing
// else has to change - src/net/crazygames.ts no-ops when the SDK is absent.
const noCgSdk = process.env.NO_CG_SDK === '1';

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

// Only index.html is bundled into dist/. The editor is a dev-only tool: it still
// works under `vite dev` (the dev server serves every HTML file), it's just kept
// out of the published build we ship to CrazyGames.
export default defineConfig({
  // Relative asset URLs: CrazyGames serves the game from a subpath, so absolute
  // "/asset" paths would 404. Their docs require relative paths.
  base: './',
  plugins: noCgSdk ? [dropCrazyGamesSdk()] : [],
  // Folded into the bundle so the SDK lookup in src/net/crazygames.ts drops out
  // of the Y8 build along with the script tag above.
  define: { __CG_SDK__: String(!noCgSdk) },
  build: {
    // Its own folder, so the two uploads can never be confused for each other -
    // and so a portal build doesn't quietly overwrite the CrazyGames one.
    outDir: noCgSdk ? 'dist-nosdk' : 'dist',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  },
});
