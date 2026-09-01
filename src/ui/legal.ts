// Privacy policy text and the modal that shows it, opened from the home footer.
// CrazyGames Basic Launch requires an in-game privacy notice whenever the game
// collects anything - we send a guest id, a display name, lap data and funnel
// events to Supabase, and the CrazyGames SDK sees gameplay events on their site.

import { iconClose } from './icons';

const CONTACT = 'paul2mascarel@gmail.com';

const UPDATED = 'August 2026';

// False in the Y8 build, which ships without the CrazyGames SDK (vite.config.ts).
// A privacy notice describing an SDK that isn't in the build would simply be wrong.
declare const __CG_SDK__: boolean;

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: 'What is stored on your device',
    body: [
      'A random guest ID, generated in your browser and never linked to your identity.',
      'The display name you choose on the home screen.',
      'Your best lap time and a replay of that lap, per track, so you can race your own ghost.',
      'Your settings: music and sound-effect mutes, key bindings, auto-accelerate, and the last track you played.',
    ],
  },
  {
    heading: 'What leaves your device',
    body: [
      'When you set a lap time, your guest ID, display name, the track, and your lap time & ghost replay are sent to a leaderboard server hosted on Supabase.',
      'The game also records anonymous gameplay events on that same server - opening the menu, opening a track, and starting or finishing a lap - tagged with your guest ID and a random ID for that visit. Each event notes whether you are playing with a touchscreen or a mouse, your window size, and which site the game was loaded from, so the game can be fixed where it is actually breaking. It is used only to see where players stop playing.',
      'You are never asked for your email, your location, or any account details, and none are stored. Like every web server, ours receives your IP address with each request; it is not used to identify you.',
    ],
  },
  ...(__CG_SDK__
    ? [
        {
          heading: 'Playing on CrazyGames',
          body: [
            'On CrazyGames, their SDK runs inside the game and is told when a lap starts and stops and how long the game took to load. Their own privacy policy applies there as well as this one.',
          ],
        },
      ]
    : []),
  {
    heading: 'What is not implemented',
    body: [
      'No advertising, no third-party analytics or tracking cookies, no data sold or shared with anyone.',
      'No login. There is no account to create and no password to give.',
    ],
  },
  {
    heading: 'Deleting your data',
    body: [
      `Email ${CONTACT} with your display name and your leaderboard entries and ghost replays will be removed as soon as possible.`,
      'To clear everything stored on your device, clear your browser data for this site.',
    ],
  },
];

let modal: HTMLDivElement | null = null;

// Built once, then shown/hidden - the text never changes.
function build(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'legal hidden';

  const panel = document.createElement('div');
  panel.className = 'legal-panel';

  // Title and the close X on one row, the settings header's pattern - the
  // panel scrolls, and a Close the reader had to scroll to was the only way
  // out besides the backdrop.
  const header = document.createElement('div');
  header.className = 'legal-header';
  const title = document.createElement('h2');
  title.className = 'legal-title';
  title.textContent = 'Privacy Policy';
  const close = document.createElement('button');
  close.className = 'ice-btn pause-btn legal-close';
  close.innerHTML = iconClose;
  close.setAttribute('aria-label', 'Close privacy policy');
  close.addEventListener('click', hidePrivacy);
  header.append(title, close);
  panel.appendChild(header);

  const updated = document.createElement('p');
  updated.className = 'legal-updated';
  updated.textContent = `Last updated ${UPDATED}`;
  panel.appendChild(updated);

  for (const section of SECTIONS) {
    const h = document.createElement('h3');
    h.className = 'legal-heading';
    h.textContent = section.heading;
    panel.appendChild(h);
    for (const line of section.body) {
      const p = document.createElement('p');
      p.className = 'legal-body';
      p.textContent = line;
      panel.appendChild(p);
    }
  }

  // Click the backdrop (but not the panel) to dismiss.
  el.addEventListener('click', (e) => {
    if (e.target === el) hidePrivacy();
  });

  el.appendChild(panel);
  document.body.appendChild(el);
  return el;
}

export function showPrivacy(): void {
  if (!modal) modal = build();
  modal.classList.remove('hidden');
  window.addEventListener('keydown', onKey);
}

export function hidePrivacy(): void {
  modal?.classList.add('hidden');
  window.removeEventListener('keydown', onKey);
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') hidePrivacy();
}

// The home-screen footer link that opens the modal.
export function createPrivacyLink(): HTMLButtonElement {
  const link = document.createElement('button');
  link.className = 'home-legal';
  link.textContent = 'Privacy Policy';
  link.addEventListener('click', showPrivacy);
  return link;
}
