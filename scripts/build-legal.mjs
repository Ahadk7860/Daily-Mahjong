// Writes the legal and policy pages (/terms/, /privacy/, /cookies/ ...) from the text in
// legal/pages/*.mjs and the facts in legal/config.mjs, and puts the same row of policy links in
// the footer of every other page.
//
// Why a script: nine pages share one head, header, footer and layout, and every piece of their
// text needs a translation in two languages. Written from one source, a fact such as the contact
// address or the age limit is changed in one place, and a test can check that no text is left
// untranslated (tests/site/legal.test.mjs).
//
// The site has no build step on its host, so the pages are committed; `--check` fails when one
// is out of date with its source. Part of `npm run build`.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGAL } from '../legal/config.mjs';
import terms from '../legal/pages/terms.mjs';
import privacy from '../legal/pages/privacy.mjs';
import cookies from '../legal/pages/cookies.mjs';
import community from '../legal/pages/community.mjs';
import fairPlay from '../legal/pages/fair-play.mjs';
import subscriptionTerms from '../legal/pages/subscription-terms.mjs';
import refunds from '../legal/pages/refunds.mjs';
import contact from '../legal/pages/contact.mjs';
import legal from '../legal/pages/legal.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PAGES = [terms, privacy, cookies, community, fairPlay, subscriptionTerms, refunds, contact, legal];

// The row of policy links in every footer. Its labels are in the main dictionaries (lang/*.js).
export const FOOTER_LINKS = [
  ['Terms', '/terms/'], ['Privacy', '/privacy/'], ['Cookies', '/cookies/'], ['Community', '/community/'],
  ['Fair play', '/fair-play/'], ['Subscriptions', '/subscription-terms/'], ['Refunds', '/refunds/'], ['Contact', '/contact/'],
  ['About', '/about/'], ['Answers', '/answers/'],
];
const FOOT_START = '<!-- legal:links (written by `npm run build`, do not edit) -->';
const FOOT_END = '<!-- /legal:links -->';
export const footerNav = () => `${FOOT_START}<nav class="footer-legal" aria-label="Policies">${
  FOOTER_LINKS.map(([label, href]) => `<a href="${href}">${label}</a>`).join('')}</nav>${FOOT_END}`;

// Pages whose footers get the row. The front page is another team's file: only this row is written there.
export const FOOTER_PAGES = [
  'index.html', 'lobby/index.html', 'tournaments/index.html', 'tournaments/rules/index.html', 'learn/index.html',
  'learn/hong-kong/index.html', 'learn/american/index.html', 'american/index.html', 'american/card/index.html',
  'american/rules/index.html', 'american/tournaments/index.html', 'coach/index.html', 'friends/index.html',
  'inbox/index.html', 'profile/index.html', 'account/index.html', 'settings/index.html',
];

// Text shown by scripts on these pages (legal/choice.js), which needs translating too.
export const SCRIPT_TEXT = [
  'Usage analytics are on in this browser.',
  'Usage analytics are off in this browser.',
  'Usage analytics are off, because your browser sends Global Privacy Control.',
  'Usage analytics are off until you say yes.',
  'Turn analytics off',
  'Turn analytics on',
];
// Text of the page frame, the same on every policy page.
const FRAME_TEXT = [
  'In short', 'This summary is here to help. The full text below is what applies.', 'On this page',
  'All policies', 'Last updated {0}', 'Translations are for your convenience. If a translation differs from the English text, the English text applies.',
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const squash = (s) => s.replace(/\s+/g, ' ').trim();

function operatorLine() {
  return LEGAL.entity
    ? `${LEGAL.brand} is run by ${LEGAL.entity}. In these pages "we" and "us" mean ${LEGAL.entity}.`
    : `${LEGAL.brand} is the name of the business that runs cloudmahjong.com, based in the United States. In these pages "we" and "us" mean that business.`;
}
const postalLine = () => (LEGAL.address
  ? `Postal address: ${LEGAL.address}`
  : 'Our postal address is available on request by email.');
const fill = (text) => text.replace('{operator}', operatorLine()).replace('{postal}', postalLine())
  .replaceAll('{age}', String(LEGAL.minimumAge)).replaceAll('{law}', LEGAL.governingLaw).replaceAll('{courts}', LEGAL.courts);

/** One page as HTML, and every piece of text in it that a translation must cover. */
export function render(page) {
  const text = new Set();
  const say = (s) => { const t = squash(s); if (/[A-Za-z]{2}/.test(t)) text.add(t); return esc(s); };
  // **bold** and [label](address) inside a line; each run of plain text is one piece.
  const inline = (raw) => fill(raw).split(/(\*\*.+?\*\*|\[.+?\]\(.+?\))/).map((part) => {
    const bold = /^\*\*(.+)\*\*$/.exec(part);
    if (bold) return `<strong>${say(bold[1])}</strong>`;
    const link = /^\[(.+)\]\((.+)\)$/.exec(part);
    if (link) return `<a href="${esc(link[2])}">${say(link[1])}</a>`;
    return part ? say(part) : '';
  }).join('');
  const mail = `<a href="mailto:${LEGAL.email}" data-no-i18n>${LEGAL.email}</a>`;
  const block = (b) => {
    if (typeof b === 'string') return b === '{email}' ? `<p class="legal-mail">${mail}</p>` : `<p>${inline(b)}</p>`;
    if (b.h3) return `<h3>${say(b.h3)}</h3>`;
    if (b.ul) return `<ul>${b.ul.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`;
    if (b.ol) return `<ol>${b.ol.map((li) => `<li>${inline(li)}</li>`).join('')}</ol>`;
    if (b.links) return `<ul class="legal-links">${b.links.map(([label, href]) => `<li><a href="${href}">${say(label)}</a></li>`).join('')}</ul>`;
    if (b.cards) return `<ul class="legal-cards">${b.cards.map(([label, href, note]) => `<li><a href="${href}"><strong>${say(label)}</strong><span>${say(note)}</span></a></li>`).join('')}</ul>`;
    if (b.table) return `<div class="legal-table"><table><thead><tr>${b.table.head.map((h) => `<th scope="col">${say(h)}</th>`).join('')}</tr></thead><tbody>${
      b.table.rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    if (b.choice) {
      SCRIPT_TEXT.forEach((s) => text.add(s));
      return '<div class="legal-choice" data-analytics-choice><p data-choice-status role="status"></p><button class="button button-outline" type="button" data-choice hidden></button></div><script src="/legal/choice.js" defer></script>';
    }
    throw new Error(`build-legal: unknown block in ${page.slug}: ${JSON.stringify(b)}`);
  };

  FRAME_TEXT.forEach((s) => text.add(s));
  const url = `${LEGAL.site}/${page.slug}/`;
  const title = `${page.title} — ${LEGAL.brand}`;
  text.add(title);
  const toc = page.sections.length > 6
    ? `<nav class="legal-toc" aria-label="On this page"><h2>On this page</h2><ul>${page.sections.map((s) => `<li><a href="#${s.id}">${say(s.h)}</a></li>`).join('')}</ul></nav>`
    : '';
  const sections = page.sections.map((s) => `<section id="${s.id}"><h2>${say(s.h)}</h2>${s.body.map(block).join('\n')}</section>`).join('\n');
  const summary = page.summary
    ? `<aside class="legal-summary" aria-labelledby="in-short"><h2 id="in-short">In short</h2><ul>${page.summary.map((li) => `<li>${inline(li)}</li>`).join('')}</ul><p class="legal-fine">This summary is here to help. The full text below is what applies.</p></aside>`
    : '';
  const back = page.slug === 'legal' ? '' : '<a class="back-link" href="/legal/">← <span>All policies</span></a>';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="cm:lang-extra" content="/legal/lang"><script src="/i18n-boot.js"></script><script type="module" src="/i18n.js"></script><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="icon" type="image/png" sizes="32x32" href="/assets/branding/c2/favicon-32.91811890e2.png"><link rel="icon" type="image/png" sizes="16x16" href="/assets/branding/c2/favicon-16.253edf0df9.png"><link rel="apple-touch-icon" sizes="180x180" href="/assets/branding/c2/apple-touch-icon.54ed932ed1.png"><link rel="manifest" href="/site.webmanifest"><meta name="theme-color" content="#06110e"><title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}"><meta property="og:type" content="website"><meta property="og:site_name" content="${LEGAL.brand}"><meta property="og:url" content="${url}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(page.description)}"><meta property="og:image" content="${LEGAL.site}/assets/social/cloud-mahjong-preview.jpg"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="${url}"><link rel="stylesheet" href="/marketing.css"><link rel="stylesheet" href="/storefront.css">
<link rel="stylesheet" href="/ui.css"><link rel="stylesheet" href="/legal/legal.css"><script src="/brand.config.js" defer></script><script src="/marketing.js" defer></script></head><body><header class="site-header guide-header"><a class="brand navbar-brand" href="/" aria-label="Cloud Mahjong home"><img class="navbar-icon" src="/assets/branding/c2/logo-160.d35c7ce938.png" data-asset="navbarIcon" alt="" width="160" height="160"></a><nav class="main-nav" aria-label="Main navigation"><a href="/lobby/">Play</a><a href="/tournaments/">Tournaments</a><a href="/learn/">Learn</a></nav><a class="button button-jade" href="/lobby/">Play free ↗</a></header><main class="guide-main section-shell"><div class="legal">${back}<h1>${say(page.title)}</h1><p class="updated">Last updated ${LEGAL.updated}</p>
<p class="legal-lang-note">Translations are for your convenience. If a translation differs from the English text, the English text applies.</p>
<p class="legal-intro">${inline(page.intro)}</p>
${summary}
${toc}
${sections}
</div></main><footer class="site-footer section-shell"><a class="brand" href="/"><img class="footer-logo" src="/assets/branding/c2/logo-160.d35c7ce938.png" alt="" width="44" height="44" loading="lazy" decoding="async"><span data-brand-name>${LEGAL.brand}</span></a>${footerNav()}<small>© <span data-no-i18n>${LEGAL.updated.slice(-4)}</span> <span data-brand-name>${LEGAL.brand}</span></small></footer></body></html>
`;
  return { html, text: [...text] };
}

/** A page's footer with the policy links in it (replacing an older row). */
export function withFooterLinks(html) {
  const nav = footerNav();
  const old = new RegExp(`${FOOT_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${FOOT_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  if (old.test(html)) return html.replace(old, nav);
  const at = html.lastIndexOf('</footer>');
  if (at < 0) throw new Error('build-legal: no footer');
  // Before the copyright line when the footer ends with one, else at the end.
  const foot = html.slice(html.lastIndexOf('<footer', at), at);
  const small = foot.lastIndexOf('<small>');
  const cut = small >= 0 ? html.lastIndexOf('<footer', at) + small : at;
  return html.slice(0, cut) + nav + html.slice(cut);
}

function main() {
  const check = process.argv.includes('--check');
  const stale = [];
  const put = (file, next) => {
    const path = join(root, file);
    const now = existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (now === next) return;
    if (check) { stale.push(file); return; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, next);
    console.log(`build-legal: wrote ${file}`);
  };
  for (const page of PAGES) put(`${page.slug}/index.html`, render(page).html);
  for (const file of FOOTER_PAGES) put(file, withFooterLinks(readFileSync(join(root, file), 'utf8')));
  if (stale.length) {
    console.error(`build-legal: out of date, run \`npm run build\`:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
