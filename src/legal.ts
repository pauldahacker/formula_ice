// Privacy policy text and the modal that shows it, opened from the home footer.
// CrazyGames Basic Launch requires an in-game privacy notice whenever the game
// collects anything - we send a guest id, a display name and lap data to Supabase.

const CONTACT = 'paul2mascarel@gmail.com';

const UPDATED = 'July 2026';

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: 'What is stored on your device',
    body: [
      'A random guest ID, generated in your browser and never linked to your identity.',
      'The display name you choose on the home screen.',
      'Your best lap time and a replay of that lap, per track, so you can race your own ghost.',
      'Your music and sound-effect mute preferences.',
    ],
  },
  {
    heading: 'What leaves your device',
    body: [
      'When you set a lap time, your guest ID, display name, the track, and your lap time & ghost replay are sent to a leaderboard server hosted on Supabase.',
      'None of your email, IP address, location, or any account details are collected.',
    ],
  },
  {
    heading: 'What is not implemented',
    body: [
      'No advertising, no third-party analytics, no tracking cookies, no data sold or shared with anyone.',
      'No login. There is no account to create and no password to give us.',
    ],
  },
  {
    heading: 'Deleting your data',
    body: [
      `Email ${CONTACT} with your display name and your leaderboard entries and ghost replays will be removed as soon as possible.`,
      'To clear everything stored on your device, clear your browser data for this site.',
    ],
  },
  {
    heading: 'CrazyGames',
    body: [
      'This game is published on CrazyGames, which collects its own data under its own privacy policy, separate from ours.',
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

  const title = document.createElement('h2');
  title.className = 'legal-title';
  title.textContent = 'Privacy Policy';
  panel.appendChild(title);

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

  const close = document.createElement('button');
  close.className = 'ice-btn legal-close';
  close.textContent = 'Close';
  close.addEventListener('click', hidePrivacy);
  panel.appendChild(close);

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
