// Writes the files the email code shares between the site and Supabase:
//   supabase/functions/_shared/emails.js   a copy of lib/notify/emails.js (functions deploy from supabase/ only)
//   supabase/templates/sign-in-code.html   the sign-in code email, for Auth > Email Templates
//                                          ("Magic Link", "Confirm signup" and "Change Email Address")
// `--check` fails when one is out of date (CI runs it through npm run check:build).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { codeTemplate } from '../lib/notify/emails.js';

const header = (from) => `// GENERATED from ${from} by scripts/build-notify.mjs. Do not edit; edit the source and run npm run build.\n`;
const code = codeTemplate();
const files = [
  { out: 'supabase/functions/_shared/emails.js', body: header('lib/notify/emails.js') + readFileSync('lib/notify/emails.js', 'utf8') },
  { out: 'supabase/templates/sign-in-code.html',
    body: `<!-- GENERATED from lib/notify/emails.js (codeTemplate) by scripts/build-notify.mjs. Subject: ${code.subject} -->\n${code.html}\n` },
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
