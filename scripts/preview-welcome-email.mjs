// Renders the welcome email for review: node scripts/preview-welcome-email.mjs [out-dir]
// Writes one HTML file per language and option set, plus an index page that shows them side by side.
import { mkdirSync, writeFileSync } from 'node:fs';
import { welcomeEmail } from '../lib/notify/welcome-email.js';

const out = process.argv[2] ?? 'tmp/welcome-email';
mkdirSync(out, { recursive: true });
const now = new Date('2026-12-07T20:00:00Z');
const cases = [
  { file: 'en-calendar-sms.html', lang: 'en', calendar: true, phone: '+14155550123' },
  { file: 'en-plain.html', lang: 'en', calendar: false, phone: null },
  { file: 'zh-Hans-calendar.html', lang: 'zh-Hans', calendar: true, phone: null },
  { file: 'yue-calendar-sms.html', lang: 'yue', calendar: true, phone: '+14155550123' },
];
const rows = [];
for (const c of cases) {
  const mail = welcomeEmail({ name: 'Mei-Wong', email: 'mei@example.com', lang: c.lang, calendar: c.calendar, phone: c.phone, now });
  writeFileSync(`${out}/${c.file}`, mail.html);
  writeFileSync(`${out}/${c.file.replace('.html', '.txt')}`, `Subject: ${mail.subject}\n\n${mail.text}\n`);
  rows.push(`<figure><figcaption><b>${c.file}</b><br>Subject: ${mail.subject.replace(/</g, '&lt;')}</figcaption><iframe src="${c.file}" title="${c.file}"></iframe></figure>`);
}
writeFileSync(`${out}/index.html`, `<!doctype html><meta charset="utf-8"><title>Welcome email preview</title>
<style>body{margin:0;padding:24px;background:#222;font:14px Arial;color:#eee}main{display:flex;gap:24px;overflow-x:auto}
figure{margin:0;flex:0 0 640px}figcaption{margin-bottom:8px;line-height:1.5}iframe{width:640px;height:1500px;border:0;border-radius:8px;background:#06110e}</style>
<main>${rows.join('')}</main>`);
console.log(`wrote ${cases.length} previews to ${out}/`);
