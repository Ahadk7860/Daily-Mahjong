// The coach's front door for players who are not members yet: who their coach is, what the
// membership opens (the coach, every tournament, the gold member look), a look at replay mode and
// a sample answer, free against member, how the free week works, the two plans and the common
// questions. Shown on /coach/ and, in a shorter form, over the table when a non-member asks for a
// review, once the members-only switch is on. (`/coach/?locked` shows it to anyone, to preview the page.)

import { PLANS, TRIAL_DAYS, price, yearlySaving } from '../lib/account/membership.js';
import { offerUrl } from './access.js';

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v; else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};

/** Turn on once the day-5 reminder email is really being sent (supabase/functions/trial-reminders). */
export const REMINDER_EMAIL = false;

const GOLD = {
  cloud: '/assets/profile/gold-tile-cloud.71947564.webp',
  dots: '/assets/profile/gold-tile-dots.d932ea10.webp',
  east: '/assets/profile/gold-tile-east.5f92456e.webp',
  fa: '/assets/profile/gold-tile-fa.87501ca0.webp',
};

/** What a member gets, in the order the page shows it. `wide` cards span two columns. */
export const FEATURES = Object.freeze([
  { icon: '🎯', title: 'Every mistake, found', text: 'After each practice hand your coach grades every move you made and marks the ones that cost you.', wide: true },
  { icon: '🀄', title: 'Replay mode', text: 'Go back to the exact moment, with the board open: the tile you threw, the tile your coach would throw, and why.' },
  { icon: '💬', title: 'Ask your coach anything', text: 'Chat about your own hands. Ask why a move was wrong and jump straight to it on the board.' },
  { icon: '📈', title: 'Know what to work on', text: 'Accuracy for every hand and the habits that cost you most, tracked across your games.' },
  { icon: '⭐', title: 'Saved replays', text: 'Keep your best and worst hands and come back to them whenever you like.' },
  { icon: '🏆', title: 'Every tournament', text: 'One membership opens every Cloud Mahjong tournament, Hong Kong and American, every day.', wide: true },
  { tile: GOLD.fa, title: 'The gold member look', text: 'A gold check beside your name at every table, a gold rim on your picture and a gold tile header on your profile.', wide: true, gold: true },
]);

/** Free against member, row by row. */
export const COMPARE = Object.freeze([
  ['Practice games against house players', true, true],
  ['Learn: rules, scoring and lessons', true, true],
  ['Private tables with friends', true, true],
  ['Coach review after every practice hand', false, true],
  ['Replay mode at the exact mistake', false, true],
  ['Ask-your-coach chat', false, true],
  ['Saved replays', false, true],
  ['Every tournament', false, true],
  ['Gold check, rim and profile header', false, true],
]);

// One example exchange per coach, in that coach's voice. Shown as an example, never as the player's own hand.
const SAMPLE_Q = 'Why was throwing the 7 of bamboo a mistake?';
const SAMPLES = {
  mei: 'Ah, that one hurt to watch, dear. At move 9 your 7 of bamboo was holding a 6-7 shape that eight tiles could finish. The lonely West wind beside it could be finished by only two. Throw the West, keep the bamboo, and you are one tile from ready.',
  wong: 'Patience. At move 9 the 7 of bamboo was half of a 6-7 shape with eight tiles still live. The West wind had two. Keep what can grow. Release what cannot.',
  kai: 'Numbers first. Move 9: the 6-7 bamboo shape had 8 live tiles. The lone West had 2. You threw the 8-out shape and kept the 2-out tile. That is a 4x worse draw, and it cost you two turns.',
  jade: 'Good question! At move 9 your 6 and 7 of bamboo were neighbours, which means a 5 or an 8 would complete a run (three in a row). Eight of those were still out there. The West wind needed an exact match, and only two were left. So the West was the safer tile to let go.',
  ruby: 'Because it lost you the hand. Move 9: you broke an eight-tile wait to protect a West wind that was nearly dead. In a tournament that is the difference between cashing a hand and feeding one. Cut the dead tile first, every time.',
  lau: 'This was the turning point of your hand. Until move 9 the 6-7 of bamboo was your most promising shape, with eight tiles able to complete it. Letting the 7 go left the story resting on a West wind with only two copies unseen. From there the hand could no longer finish in time.',
};

const check = (yes) => el('span', { class: yes ? 'cl-yes' : 'cl-no', 'aria-label': yes ? 'Included' : 'Not included' }, yes ? '✓' : '–');

/** "4 hands" style line about what is already waiting in this browser, or null when there is nothing to say. */
export function waitingLine(stats, coachName) {
  if (!stats?.hands) return null;
  const hands = `${stats.hands} ${stats.hands === 1 ? 'hand' : 'hands'}`;
  if (stats.slips > 0) return `${coachName} has already been through your last ${hands} and found ${stats.slips} ${stats.slips === 1 ? 'move' : 'moves'} worth showing you.`;
  return `${coachName} has already been through your last ${hands}.`;
}

/**
 * @param {{ coach: {id?: string, name: string, img: string, line: string}, next?: string, hook?: string|null,
 *           stats?: {hands: number, slips: number}|null, compact?: boolean }} p
 *   `next` is where the player lands after joining; `hook` is a line about the hand they just played;
 *   `stats` counts the hands already reviewed in this browser; `compact` is the shorter form shown over the table.
 * @returns {HTMLElement}
 */
export function lockedView({ coach, next = '/coach/', hook = null, stats = null, compact = false }) {
  const trial = TRIAL_DAYS === 7 ? '1 week free' : `${TRIAL_DAYS} days free`;
  const join = offerUrl(next);
  const perMonth = price(Math.round(PLANS.yearly.cents / 12));
  const waiting = waitingLine(stats, coach.name);
  const go = (label = `Start ${trial}`) => el('a', { class: 'cl-go', href: join }, label);

  const hero = el('div', { class: 'cl-hero' },
    el('div', { class: 'cl-tiles', 'aria-hidden': 'true' },
      el('img', { class: 'cl-t1', src: GOLD.cloud, alt: '' }), el('img', { class: 'cl-t2', src: GOLD.east, alt: '' }),
      el('img', { class: 'cl-t3', src: GOLD.dots, alt: '' }), el('img', { class: 'cl-t4', src: GOLD.fa, alt: '' })),
    el('div', { class: 'cl-portrait' }, el('img', { src: coach.img, alt: '', width: 176, height: 176 }), el('span', { class: 'cl-lock', 'aria-hidden': 'true' }, '🔒')),
    el('div', { class: 'cl-pitch' },
      el('p', { class: 'cl-eyebrow' }, el('img', { src: GOLD.fa, alt: '', width: 18, height: 19 }), 'CLOUD MAHJONG MEMBERSHIP'),
      el('h2', {}, hook ?? `Train with ${coach.name}`),
      el('p', { class: 'cl-line' }, `“${coach.line}”`),
      el('p', { class: 'cl-sub' }, hook ? `${coach.name} has gone through your hand move by move. Join to see what your coach found.`
        : 'Your own AI coach reviews every practice hand, shows you where it went wrong on the board, and answers your questions. The same membership opens every tournament.'),
      waiting && !hook ? el('p', { class: 'cl-waiting' }, el('span', { 'aria-hidden': 'true' }, '●'), waiting) : null,
      el('div', { class: 'cl-cta' }, go(),
        el('span', { class: 'cl-price' }, el('b', {}, '$0.00 today.'), ` Then ${perMonth}/month billed yearly, or ${price(PLANS.monthly.cents)} monthly. Cancel anytime.`))));

  const sample = el('div', { class: 'cl-show' },
    el('figure', { class: 'cl-shot' },
      el('img', { src: '/assets/coach/replay-preview.webp', alt: 'Replay mode: the board at the moment of a mistake, with the coach\'s feedback beside it', width: 1400, height: 946, loading: 'lazy', decoding: 'async' }),
      el('figcaption', {}, 'Replay mode: the board at the moment of your mistake.')),
    el('div', { class: 'cl-chat', 'aria-label': `An example of asking ${coach.name} a question` },
      el('p', { class: 'cl-chat-tag' }, 'EXAMPLE'),
      el('p', { class: 'cl-q' }, SAMPLE_Q),
      el('div', { class: 'cl-a' }, el('img', { src: coach.img, alt: '', width: 40, height: 40 }),
        el('div', {}, el('b', {}, coach.name), el('p', {}, SAMPLES[coach.id] ?? SAMPLES.mei))),
      el('p', { class: 'cl-chat-foot' }, 'Your coach answers about your own hands, and "move 9" takes the board straight there.')));

  const features = [el('h3', { class: 'cl-h' }, 'Everything in your membership'),
    el('ul', { class: 'cl-features' }, FEATURES.map((f) => el('li', { class: [f.wide ? 'cl-wide' : '', f.gold ? 'cl-goldcard' : ''].join(' ').trim() || null },
      f.tile ? el('img', { class: 'cl-icon cl-icon-tile', src: f.tile, alt: '', width: 44, height: 46 }) : el('span', { class: 'cl-icon', 'aria-hidden': 'true' }, f.icon),
      el('div', {}, el('b', {}, f.title), el('p', {}, f.text)))))];

  const compare = [el('h3', { class: 'cl-h' }, 'Free and member, side by side'),
    el('table', { class: 'cl-compare' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, el('span', { class: 'cl-vh' }, 'What you get')), el('th', { scope: 'col' }, 'Free'), el('th', { scope: 'col', class: 'cl-col-m' }, 'Member'))),
      el('tbody', {}, COMPARE.map(([what, free, member]) => el('tr', {}, el('th', { scope: 'row' }, what), el('td', {}, check(free)), el('td', { class: 'cl-col-m' }, check(member))))))];

  const steps = [
    ['Today', 'Full access for $0.00', 'The coach, replay mode, the chat and every tournament open at once.'],
    REMINDER_EMAIL ? [`Day ${TRIAL_DAYS - 2}`, 'A reminder email', 'We write to you two days before the week ends, so it is never a surprise.']
      : [`Days 1 to ${TRIAL_DAYS}`, 'Cancel anytime', 'Settings, Membership, Manage billing. You keep access until the week ends and pay nothing.'],
    [`Day ${TRIAL_DAYS}`, 'Your plan starts', 'Only if you stay. Change plan or cancel whenever you like.'],
  ];
  const timeline = [el('h3', { class: 'cl-h' }, 'How your free week works'),
    el('ol', { class: 'cl-steps' }, steps.map(([when, title, text]) => el('li', {}, el('span', { class: 'cl-when' }, when), el('b', {}, title), el('p', {}, text))))];

  const plans = el('div', { class: 'cl-plans' },
    el('a', { class: 'cl-plan cl-plan-best', href: join },
      el('span', { class: 'cl-save' }, `SAVE ${yearlySaving()}%`),
      el('span', { class: 'cl-plan-name' }, 'Yearly'),
      el('span', { class: 'cl-plan-price' }, perMonth, el('small', {}, '/month')),
      el('span', { class: 'cl-plan-note' }, `${price(PLANS.yearly.cents)} billed once a year, after your free week`)),
    el('a', { class: 'cl-plan', href: join },
      el('span', { class: 'cl-plan-name' }, 'Monthly'),
      el('span', { class: 'cl-plan-price' }, price(PLANS.monthly.cents), el('small', {}, '/month')),
      el('span', { class: 'cl-plan-note' }, 'Billed monthly, after your free week')));

  const faq = [el('h3', { class: 'cl-h' }, 'Questions'),
    el('div', { class: 'cl-faq' }, [
      ['What happens after the free week?', `Your plan starts and you are charged ${price(PLANS.yearly.cents)} a year or ${price(PLANS.monthly.cents)} a month, whichever you picked. Cancel before the week ends and you pay nothing.`],
      ['How do I cancel?', 'Open Settings, then Membership, then Manage billing. You keep access until the end of the time you have paid for.'],
      ['Does it cover both Hong Kong and American Mahjong?', 'Yes. Your coach reviews hands from both games and the membership opens the tournaments for both.'],
      ['What stays free?', 'Practice games, Learn and private tables with friends stay free for everyone.'],
    ].map(([q, a]) => el('details', {}, el('summary', {}, q), el('p', {}, a))))];

  const foot = el('div', { class: 'cl-foot' },
    el('img', { src: coach.img, alt: '', width: 56, height: 56 }),
    el('div', {}, el('b', {}, `${coach.name} is ready when you are.`), el('p', {}, 'Practice games and Learn stay free. ', el('a', { href: '/play/' }, 'Keep playing'))),
    go());

  return el('section', { class: compact ? 'cl cl-compact' : 'cl', 'aria-label': 'The AI coach is part of the Cloud Mahjong membership' },
    hero, sample, ...features, ...(compact ? [] : compare), ...timeline, plans, ...(compact ? [] : faq), foot);
}
