// Writes docs/BOTS.md, the internal list of house players, from packages/server/src/house-players.ts.
// Run `npm run bots:doc` after adding, renaming, re-rating or re-voicing a house player.
// `--check` exits 1 when docs/BOTS.md is out of date (the server tests run it).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HOUSE_PLAYERS } from '../packages/server/src/house-players.ts';

const level = r => (r >= 1500 ? 'Master' : r >= 1050 ? 'Medium' : 'Beginner');
const cell = s => String(s).replace(/\|/g, '\\|');

export function botsMarkdown() {
  const rows = HOUSE_PLAYERS.slice().sort((a, b) => a.rating - b.rating || a.name.localeCompare(b.name));
  const count = l => rows.filter(p => level(p.rating) === l).length;
  const web = rows.filter(p => p.picture?.kind === 'web').length, gen = rows.filter(p => p.picture?.kind === 'generated').length;
  const lines = [
    '# Cloud Mahjong house players (internal)',
    '',
    'Generated from `packages/server/src/house-players.ts` by `npm run bots:doc`. Do not edit by hand.',
    '',
    'Every house player on the site: rating, level, chat personality and profile picture.',
    '**Never shown on the site as bots.** On the site they look like normal players: no "bot" tag anywhere except',
    'inside the "Play with bots" mode.',
    '',
    `- **${rows.length} house players:** ${count('Beginner')} Beginner, ${count('Medium')} Medium, ${count('Master')} Master; ` +
      `${rows.filter(p => p.rating < 600).length} are under 600. Most real players rate in the Beginner range, so most house players are there too.`,
    '- **Rating (anchor):** what they show and are matched at. Level follows the rating: under 1,050 Beginner,',
    '  1,050 to 1,499 Medium, 1,500 and up Master. The engine plays them on a finer scale between the levels.',
    '- **Activity:** 1 = lurker (a line or two a night) to 5 = never stops talking.',
    `- **Picture:** ${web + gen} have their own picture: ${web} from the web ("web:", characters and on-theme photos) and ${gen} made in`,
    '  Higgsfield ("generated:"). Pictures never show in the chat. The rest use one of the site\'s cloud pictures.',
    '',
    '| # | Username | Rating | Level | Activity | Personality | Sample line | Picture |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map((p, i) => `| ${i + 1} | ${p.name} | ${p.rating} | ${level(p.rating)} | ${p.activity} | ${cell(p.persona)} | ${cell(p.line)} | ${p.picture ? `${p.picture.kind}: ${cell(p.picture.note)}` : 'cloud picture'} |`),
    '',
  ];
  return lines.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = new URL('../docs/BOTS.md', import.meta.url);
  const text = botsMarkdown();
  if (process.argv.includes('--check')) {
    const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (now !== text) { console.error('docs/BOTS.md is out of date: run npm run bots:doc'); process.exit(1); }
    console.log('docs/BOTS.md is up to date');
  } else {
    fs.writeFileSync(file, text);
    console.log(`wrote docs/BOTS.md (${HOUSE_PLAYERS.length} house players)`);
  }
}
