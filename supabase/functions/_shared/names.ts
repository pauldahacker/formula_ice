// Display-name sanitising, server-side. Every write path (set-name and
// submit-score) resolves identity through cleanName in identity.ts, so this is
// the one place a name can be stopped - and it has to be the server: the client
// is a fetch anyone can replay with any body.
//
// A slur reached the live leaderboard, where it sat on every player's HUD.
// CrazyGames requires PEGI 12-appropriate content, so this is a launch
// requirement as much as a moderation one.

// Matching is done on a squashed form of the name, so the obvious dodges collapse
// onto the same string: case, spacing, punctuation, accents and leetspeak.
// "N.i.G.G.4" and "ni  gga" both become "nigga".
const LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '6': 'g', '7': 't', '8': 'b', '9': 'g',
  '@': 'a', '$': 's', '!': 'i', '+': 't', '(': 'c', '<': 'c',
};

function squash(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD') // strips the accents that would hide a match
    .replace(/[̀-ͯ]/g, '')
    .split('')
    .map((c) => LEET[c] ?? c)
    .join('')
    .replace(/[^a-z]/g, '');
}

// Substring matches on the squashed name, so padding ("xxnazixx") is caught too.
// Deliberately short and specific: a long list of general profanity would eat
// ordinary names, and the bar here is "would a moderator pull this from a
// public board", not "is this word rude".
const BLOCKED = [
  'nigger', 'nigga', 'niger', // the last one also blocks the country spelling; a
  // player from Niger loses a name, a slur loses a hiding place - and the
  // squashing means "n1g3r" lands here too
  'faggot', 'fagot', 'chink', 'gook', 'kike', 'spic', 'tranny', 'retard',
  'nazi', 'hitler', 'kkk',
  'cunt', 'whore', 'rape', 'rapist', 'pedo', 'paedo',
  'fuck', 'shit', 'bitch', 'dick', 'cock', 'penis', 'vagina', 'anal', 'porn', 'cum',
];

// What a blocked or empty name becomes. Not the guest id: that would look like a
// bug rather than a decision, and two blocked players would collide on it.
const FALLBACK = 'Racer';

export function sanitizeName(raw: unknown): string {
  const trimmed = String(raw ?? '').trim().slice(0, 24);
  if (!trimmed) return FALLBACK;
  const squashed = squash(trimmed);
  // Nothing left to judge: pure punctuation ("###", "＿＿"). Digits survive the
  // squash as letters (leetspeak), so "1234" is still a usable name.
  if (!squashed) return FALLBACK;
  if (BLOCKED.some((word) => squashed.includes(word))) return FALLBACK;
  return trimmed;
}
