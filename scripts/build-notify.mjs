// Writes the files the notification code shares between the site and the Supabase functions:
//   calendar/nightly-7.ics                     the repeating Nightly 7 (from lib/calendar.js)
//   supabase/functions/_shared/calendar.js      copies of lib/calendar.js and the email template,
//   supabase/functions/_shared/welcome-email.js because the functions deploy from supabase/ only
// `--check` fails when one is out of date (CI runs it through npm run check:build).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { nightlyIcs } from '../lib/calendar.js';

const header = (from) => `// GENERATED from ${from} by scripts/build-notify.mjs. Do not edit; edit the source and run npm run build.\n`;
const files = [
  { out: 'calendar/nightly-7.ics', body: nightlyIcs() },
  { out: 'supabase/functions/_shared/calendar.js', body: header('lib/calendar.js') + readFileSync('lib/calendar.js', 'utf8') },
  { out: 'supabase/functions/_shared/welcome-email.js',
    body: header('lib/notify/welcome-email.js') + readFileSync('lib/notify/welcome-email.js', 'utf8').replace("from '../calendar.js'", "from './calendar.js'") },
];
const check = process.argv.includes('--check');
let stale = false;
for (const f of files) {
  const now = existsSync(f.out) ? readFileSync(f.out, 'utf8') : null;
  if (now === f.body) continue;
  if (check) { console.error(`${f.out} is out of date: run npm run build`); stale = true; continue; }
  mkdirSync(f.out.replace(/\/[^/]+$/, ''), { recursive: true });
  writeFileSync(f.out, f.body);
  console.log(`wrote ${f.out}`);
}
if (stale) process.exit(1);
