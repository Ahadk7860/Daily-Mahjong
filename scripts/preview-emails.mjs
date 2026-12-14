// Renders the emails for review: node scripts/preview-emails.mjs [out-dir]
// One HTML file per email and language, plus an index page that shows them side by side.
import { mkdirSync, writeFileSync } from 'node:fs';
import { welcomeEmail, reminderEmail, codeTemplate } from '../lib/notify/emails.js';

const out = process.argv[2] ?? 'tmp/emails';
mkdirSync(out, { recursive: true });
const code = codeTemplate();
const cases = [
  ['code-en.html', { subject: code.subject.replace('{{ .Token }}', '482915'),
    html: code.html.replaceAll('{{ .Token }}', '482915').replaceAll('{{ .ConfirmationURL }}', '#').replaceAll('{{ .Email }}', 'mei@example.com') }],
  ['welcome-en.html', welcomeEmail({ name: 'Mei-Wong', email: 'mei@example.com', lang: 'en' })],
  ['welcome-yue.html', welcomeEmail({ name: 'Mei-Wong', email: 'mei@example.com', lang: 'yue' })],
  ['welcome-zh-Hans.html', welcomeEmail({ name: 'Mei-Wong', email: 'mei@example.com', lang: 'zh-Hans' })],
  ['reminder-code-en.html', reminderEmail({ email: 'mei@example.com', lang: 'en', confirmed: false })],
  ['reminder-name-yue.html', reminderEmail({ email: 'mei@example.com', lang: 'yue', confirmed: true })],
];
const rows = [];
for (const [file, mail] of cases) {
  writeFileSync(`${out}/${file}`, mail.html);
  if (mail.text) writeFileSync(`${out}/${file.replace('.html', '.txt')}`, `Subject: ${mail.subject}\n\n${mail.text}\n`);
  rows.push(`<figure><figcaption><b>${file}</b><br>Subject: ${mail.subject.replace(/</g, '&lt;')}</figcaption><iframe src="${file}" title="${file}"></iframe></figure>`);
}
writeFileSync(`${out}/index.html`, `<!doctype html><meta charset="utf-8"><title>Email previews</title>
<style>body{margin:0;padding:24px;background:#222;font:14px Arial;color:#eee}main{display:flex;gap:24px;overflow-x:auto}
figure{margin:0;flex:0 0 640px}figcaption{margin-bottom:8px;line-height:1.5}iframe{width:640px;height:1300px;border:0;border-radius:8px;background:#06110e}</style>
<main>${rows.join('')}</main>`);
console.log(`wrote ${cases.length} previews to ${out}/`);
