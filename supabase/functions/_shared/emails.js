// GENERATED from lib/notify/emails.js by scripts/build-notify.mjs. Do not edit; edit the source and run npm run build.
// Cloud Mahjong's emails: subject, HTML and plain text, in English, 简体中文 or 廣東話.
//
//   welcomeEmail()   sent once, by send-welcome, when a new player finishes sign-up.
//   reminderEmail()  sent once, by signup-reminders, to someone who started signing up 3 hours to
//                    7 days ago and never finished (never typed the code, or never picked a name).
//   codeTemplate()   the sign-in code email itself. Supabase Auth sends that one, so this renders a
//                    Go template ({{ .Token }}, {{ .ConfirmationURL }}) that scripts/build-notify.mjs
//                    writes to supabase/templates/ for pasting into Auth > Email Templates.
//
// Plain ES module with no DOM: the Deno functions import a copy (supabase/functions/_shared, written
// by scripts/build-notify.mjs), and scripts/preview-emails.mjs renders them for review.
//
// Email HTML is old-fashioned on purpose: tables, inline styles, no scripts, images by absolute
// URL. Dark (the site's green-black and ivory) with a fallback colour on every block, and it reads
// fine with images off.

export const SITE = 'https://cloudmahjong.com';
const ICON = `${SITE}/assets/branding/c2/icon-192.686e6aeedd.png`;
const C = { bg: '#06110e', card: '#0b1c13', line: '#1f3a2a', ink: '#f1ebd8', soft: '#b5c1b5',
  dim: '#8fa593', jade: '#4BE653', jadeInk: '#14291E', gold: '#e5c48c', eyebrow: '#87dca8', tile: '#f3eedf' };
const LANG_TAG = { en: 'en', 'zh-Hans': 'zh-Hans', yue: 'zh-HK' };
const HFONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'PingFang HK','Microsoft JhengHei',sans-serif`;
const sans = `Arial,Helvetica,sans-serif`;
const h = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const STRINGS = {
  en: {
    friend: 'friend',
    welcome: {
      subject: (n) => `Your seat is ready, ${n}`,
      preheader: 'Free tournaments every night, plus tables with friends, bots and your own rules.',
      title: (n) => `Your seat is ready, ${n}.`,
      lead: 'Thanks for joining Cloud Mahjong, the home of online Hong Kong Mahjong tournaments. Every night at 7 PM Pacific we play the Nightly 7: a free, one-hour tournament with house prizes. Your first one is on us.',
      cta: 'Join your first tournament for free',
      howTitle: 'How the Nightly 7 works',
      steps: [
        ['Join from 7:00 to 7:40 PM Pacific.', 'Press Join on the Tournaments page. You can come in late.'],
        ['Play short matches of four hands.', 'When your table finishes, you sit down at the next one.'],
        ['Score points for every place.', 'The top of the night’s standings wins house prizes.'],
      ],
      ratingTitle: 'Your rating',
      ratingBody: 'Your first rated games move your rating quickly, so it finds your level within a handful of matches, whatever you picked at sign-up.',
      moreTitle: 'More ways to play, any time',
      more: [
        ['online', 'Play online', 'Get matched with real players in seconds.'],
        ['friends', 'Play with friends', 'Open a private table and send the link. Add bots to any empty seat.'],
        ['bots', 'Play against bots', 'Practice at your own pace, from easy to sharp.'],
        ['custom', 'Custom games', 'Pick your own rules: faan limit, bot level, tile style.'],
      ],
      learnLine: 'New to Hong Kong rules?',
      learn: 'Learn them in ten minutes',
    },
    reminder: {
      subject: 'Your seat at Cloud Mahjong is still open',
      preheader: 'You started signing up. It takes a minute to finish.',
      eyebrow: 'ALMOST THERE',
      title: 'You are one step from the table.',
      leadCode: 'You asked for a sign-in code but did not get to type it in. Codes expire after an hour, so we will send you a fresh one: it takes a minute, and there is no password.',
      leadName: 'You are signed in, but you have not picked a username yet. Pick one and you are ready for tonight’s free tournament.',
      cta: 'Finish signing up',
      after: 'The Nightly 7 is free every night at 7 PM Pacific: a one-hour Hong Kong Mahjong tournament with house prizes.',
      why: (e) => `You are getting this one reminder because sign-up was started at cloudmahjong.com with ${e}. We will not send another.`,
    },
    code: {
      subject: 'Your Cloud Mahjong code: {{ .Token }}',
      preheader: 'Your 6-digit code to sign in to Cloud Mahjong.',
      eyebrow: 'SIGN IN',
      title: 'Here is your code.',
      lead: 'Type this code on the Cloud Mahjong page you just came from. It works once, for an hour.',
      orLink: 'Or tap this button to sign in on this device:',
      button: 'Sign in to Cloud Mahjong',
      why: 'If you did not ask for this, you can ignore this email. Nobody can sign in without the code.',
    },
    why: (e) => `You are getting this email because an account was made at cloudmahjong.com with ${e}.`,
    help: 'Questions? Just reply to this email.',
    sign: 'Online Tournaments and Community',
  },
  'zh-Hans': {
    friend: '朋友',
    welcome: {
      subject: (n) => `${n}，你的座位已备好`,
      preheader: '每晚免费比赛，还能和朋友、机器人对局，或按自己的规则开局。',
      title: (n) => `${n}，你的座位已备好。`,
      lead: '感谢加入 Cloud Mahjong，在线香港麻将比赛的大本营。每晚太平洋时间 7 点，我们举办 Nightly 7：免费的一小时比赛，赢取本馆奖品。第一场由我们请客。',
      cta: '免费参加你的第一场比赛',
      howTitle: 'Nightly 7 怎么玩',
      steps: [
        ['太平洋时间 7:00 至 7:40 可加入。', '在比赛页面点击“加入”。迟到也可以加入。'],
        ['每场比赛打四局。', '你的牌桌打完后，会自动坐到下一桌。'],
        ['每个名次都有积分。', '当晚积分榜前列赢取本馆奖品。'],
      ],
      ratingTitle: '你的等级分',
      ratingBody: '最初几场排名赛会让等级分变化很快，所以无论注册时选了什么，几场之后就会找到你的真实水平。',
      moreTitle: '更多玩法，随时开局',
      more: [
        ['online', '在线对局', '几秒钟就能匹配到真人玩家。'],
        ['friends', '和朋友玩', '开一张私人牌桌，把链接发给朋友。空位可以加机器人。'],
        ['bots', '和机器人对局', '按自己的节奏练习，从入门到高手。'],
        ['custom', '自定义对局', '自己定规则：番数上限、机器人水平、牌面风格。'],
      ],
      learnLine: '还不熟悉香港麻将规则？',
      learn: '十分钟学会',
    },
    reminder: {
      subject: '你在 Cloud Mahjong 的座位还留着',
      preheader: '你已开始注册，一分钟就能完成。',
      eyebrow: '差一点',
      title: '离牌桌只差一步。',
      leadCode: '你申请了登录验证码，但还没有输入。验证码一小时后失效，我们会再发一个新的：一分钟完成，无需密码。',
      leadName: '你已登录，但还没有选用户名。选好后就能参加今晚的免费比赛。',
      cta: '完成注册',
      after: 'Nightly 7 每晚太平洋时间 7 点免费开赛：一小时的香港麻将比赛，赢取本馆奖品。',
      why: (e) => `你收到这封提醒，是因为有人用 ${e} 在 cloudmahjong.com 开始注册。我们不会再发第二封。`,
    },
    why: (e) => `你收到这封邮件，是因为有人用 ${e} 在 cloudmahjong.com 注册了账户。`,
    help: '有问题？直接回复这封邮件即可。',
    sign: '在线比赛与社区',
  },
  yue: {
    friend: '朋友',
    welcome: {
      subject: (n) => `${n}，你個位已經準備好`,
      preheader: '每晚免費比賽，仲可以同朋友、機械人打，或者用自己嘅規則開枱。',
      title: (n) => `${n}，你個位已經準備好。`,
      lead: '多謝你加入 Cloud Mahjong，網上香港麻雀比賽嘅大本營。每晚太平洋時間 7 點，我哋都有 Nightly 7：免費一個鐘嘅比賽，贏本館獎品。第一場我哋請。',
      cta: '免費參加你第一場比賽',
      howTitle: 'Nightly 7 點玩',
      steps: [
        ['太平洋時間 7:00 至 7:40 都可以加入。', '喺比賽頁㩒「加入」。遲啲嚟都得。'],
        ['每場打四鋪。', '你張枱打完，就會坐落下一張枱。'],
        ['每個名次都有分。', '當晚積分榜頭幾名贏本館獎品。'],
      ],
      ratingTitle: '你嘅等級分',
      ratingBody: '頭幾場排名賽等級分會郁得好快，所以無論你登記時揀咗咩，打幾場就會搵到你真正嘅水平。',
      moreTitle: '仲有好多玩法，隨時開枱',
      more: [
        ['online', '網上對局', '幾秒就配到真人玩家。'],
        ['friends', '同朋友打', '開張私人枱，send 條 link 畀朋友。空位可以加機械人。'],
        ['bots', '同機械人打', '跟自己節奏練習，由入門到高手。'],
        ['custom', '自訂對局', '自己定規則：番數上限、機械人水平、牌面款式。'],
      ],
      learnLine: '未熟香港麻雀規則？',
      learn: '十分鐘學識',
    },
    reminder: {
      subject: '你喺 Cloud Mahjong 個位仲留緊',
      preheader: '你開始咗登記，一分鐘就搞掂。',
      eyebrow: '就快得',
      title: '離張枱只差一步。',
      leadCode: '你攞咗登入驗證碼，但未入。驗證碼一個鐘之後失效，我哋會再寄個新嘅：一分鐘搞掂，唔使密碼。',
      leadName: '你已經登入咗，但未揀用戶名。揀好之後就可以參加今晚嘅免費比賽。',
      cta: '完成登記',
      after: 'Nightly 7 每晚太平洋時間 7 點免費開波：一個鐘嘅香港麻雀比賽，贏本館獎品。',
      why: (e) => `你收到呢個提示，係因為有人用 ${e} 喺 cloudmahjong.com 開始登記。我哋唔會再寄第二封。`,
    },
    why: (e) => `你收到呢封電郵，係因為有人用 ${e} 喺 cloudmahjong.com 開咗戶口。`,
    help: '有問題？直接回覆呢封電郵就得。',
    sign: '網上比賽同社群',
  },
};

const pick = (lang) => (STRINGS[lang] ? lang : 'en');
const p = (text, style = '') => `<p style="margin:0 0 16px;font:16px/1.6 ${sans};color:${C.soft};${style}">${text}</p>`;
const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.jade}" style="border-radius:999px;background:${C.jade}"><a href="${href}" style="display:inline-block;padding:15px 34px;font:bold 16px/1.2 ${sans};color:${C.jadeInk};text-decoration:none;border-radius:999px">${h(label)}</a></td></tr></table>`;
const link = (href, label) => `<a href="${href}" style="color:${C.jade};text-decoration:underline;text-underline-offset:3px">${h(label)}</a>`;
const box = (inner) => `<tr><td class="pad" style="padding:0 36px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line};border-radius:10px"><tr><td style="padding:20px 22px">${inner}</td></tr></table></td></tr>`;
const boxTitle = (text) => `<p style="margin:0 0 6px;font:bold 15px/1.4 ${sans};color:${C.ink}">${h(text)}</p>`;

// The frame every email shares: logo, a card with a jade top edge, and the footer.
function frame({ lang, title, preheader, eyebrow, heading, body, footer }) {
  return `<!doctype html>
<html lang="${LANG_TAG[lang] ?? 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light">
<title>${h(title)}</title>
<style>@media (max-width:620px){.wrap{width:100%!important}.pad{padding-left:22px!important;padding-right:22px!important}.h1{font-size:30px!important}.code{font-size:34px!important;letter-spacing:8px!important}}</style>
</head>
<body style="margin:0;padding:0;background:${C.bg}" bgcolor="${C.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg}">${h(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg}"><tr><td align="center" style="padding:28px 12px 40px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">
<tr><td align="center" style="padding:6px 0 22px"><a href="${SITE}/" style="text-decoration:none;color:${C.ink};font:600 18px/1 ${sans}"><img src="${ICON}" width="48" height="48" alt="" style="display:inline-block;vertical-align:middle;border:0;margin-right:10px">Cloud Mahjong</a></td></tr>
<tr><td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.line};border-radius:14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="height:6px;line-height:6px;font-size:0;background:${C.jade};border-radius:14px 14px 0 0">&nbsp;</td></tr>
<tr><td class="pad" style="padding:38px 36px 8px">
${eyebrow ? `<p style="margin:0 0 16px;font:bold 11px/1.8 ${sans};letter-spacing:2.3px;color:${C.eyebrow}">${h(eyebrow)} · <span lang="zh-HK" style="color:${C.gold}">東</span></p>` : ''}
<h1 class="h1" style="margin:0 0 18px;font:700 36px/1.12 ${HFONT};letter-spacing:-.6px;color:${C.ink}">${h(heading)}</h1>
${body}
</table></td></tr>
<tr><td class="pad" style="padding:24px 36px 0;font:12px/1.6 ${sans};color:${C.dim}" align="center">
${footer}
<p style="margin:12px 0 0;color:${C.gold};font:600 13px/1.4 ${HFONT}">Cloud Mahjong · ${h(STRINGS[pick(lang)].sign)}</p>
<p style="margin:4px 0 0"><a href="${SITE}/" style="color:${C.dim}">cloudmahjong.com</a></p>
</td></tr>
</table></td></tr></table>
</body></html>`;
}

const nameFor = (name, lang) => (name && !/^Guest[a-z0-9]{6}$/i.test(name) ? name : STRINGS[lang].friend);

/** @param {{name?: string, email: string, lang?: 'en'|'zh-Hans'|'yue'}} opts */
export function welcomeEmail({ name, email, lang = 'en' }) {
  const code = pick(lang);
  const s = STRINGS[code];
  const t = s.welcome;
  const who = nameFor(name, code);
  const links = { cta: `${SITE}/tournaments/?join`, learn: `${SITE}/play/?guide` };
  const more = {
    online: { href: `${SITE}/play/?quick`, icon: 'online' },
    friends: { href: `${SITE}/play/?new`, icon: 'friends' },
    bots: { href: `${SITE}/play/`, icon: 'bots' },
    custom: { href: `${SITE}/play/`, icon: 'settings' },
  };
  const steps = t.steps.map(([head, sub], i) => `<tr>
<td valign="top" width="42" style="padding:0 0 14px;font:700 22px/1 ${HFONT};color:${C.eyebrow}">0${i + 1}</td>
<td valign="top" style="padding:2px 0 14px;font:15px/1.5 ${sans};color:${C.soft}"><b style="color:${C.ink}">${h(head)}</b><br>${h(sub)}</td></tr>`).join('');
  // Two cards a row; on a phone the table simply gets narrower, which still reads fine at 2 x 2.
  const card = ([key, head, sub]) => `<td valign="top" width="50%" style="padding:0 6px 12px"><a href="${more[key].href}" style="display:block;text-decoration:none;border:1px solid ${C.line};border-radius:12px;padding:16px;background:#0e2418">
<img src="${SITE}/assets/email/${more[key].icon}.png" width="40" height="40" alt="" style="display:block;border:0;margin:0 0 10px">
<b style="display:block;font:700 16px/1.3 ${HFONT};color:${C.ink};margin:0 0 4px">${h(head)}</b>
<span style="display:block;font:14px/1.5 ${sans};color:${C.soft}">${h(sub)}</span></a></td>`;
  const grid = [t.more.slice(0, 2), t.more.slice(2, 4)].map((row) => `<tr>${row.map(card).join('')}</tr>`).join('');
  const body = `${p(h(t.lead))}
<div style="padding:8px 0 30px">${button(links.cta, t.cta)}</div>
</td></tr>
<tr><td class="pad" style="padding:0 36px 12px"><p style="margin:0 0 14px;font:700 20px/1.3 ${HFONT};color:${C.ink}">${h(t.howTitle)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${steps}</table></td></tr>
<tr><td class="pad" style="padding:6px 30px 8px"><p style="margin:0 6px 14px;font:700 20px/1.3 ${HFONT};color:${C.ink}">${h(t.moreTitle)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${grid}</table></td></tr>
${box(boxTitle(t.ratingTitle) + p(h(t.ratingBody), 'font-size:14px;margin:0'))}
<tr><td class="pad" style="padding:0 36px 34px"><p style="margin:0;font:15px/1.7 ${sans};color:${C.soft}">${h(t.learnLine)} ${link(links.learn, t.learn)}</p></td></tr>`;
  const html = frame({ lang: code, title: t.subject(who), preheader: t.preheader, heading: t.title(who), body,
    footer: `<p style="margin:0 0 6px">${h(s.help)}</p><p style="margin:0 0 6px">${h(s.why(email))}</p>` });
  const text = [
    t.title(who), '', t.lead, '', `${t.cta}: ${links.cta}`, '', t.howTitle,
    ...t.steps.map(([a, b], i) => `${i + 1}. ${a} ${b}`), '', t.moreTitle,
    ...t.more.map(([key, a, b]) => `- ${a}: ${b} ${more[key].href}`), '', `${t.ratingTitle}: ${t.ratingBody}`, '',
    `${t.learnLine} ${t.learn}: ${links.learn}`, '', s.help, s.why(email), '', `Cloud Mahjong · ${SITE}`,
  ].join('\n');
  return { subject: t.subject(who), html, text, lang: code };
}

/**
 * @param {{email: string, lang?: string, confirmed?: boolean}} opts  confirmed: they typed the code
 *   (signed in) but never picked a name; otherwise they never typed the code.
 */
export function reminderEmail({ email, lang = 'en', confirmed = false }) {
  const code = pick(lang);
  const s = STRINGS[code];
  const t = s.reminder;
  const href = `${SITE}/join/${confirmed ? '' : '?mode=login'}`;
  const body = `${p(h(confirmed ? t.leadName : t.leadCode))}
<div style="padding:8px 0 26px">${button(href, t.cta)}</div>
${p(h(t.after), 'font-size:14px;color:' + C.dim)}
</td></tr><tr><td style="height:14px;font-size:0;line-height:0">&nbsp;</td></tr>`;
  const html = frame({ lang: code, title: t.subject, preheader: t.preheader, eyebrow: t.eyebrow, heading: t.title, body,
    footer: `<p style="margin:0 0 6px">${h(s.help)}</p><p style="margin:0 0 6px">${h(t.why(email))}</p>` });
  const text = [t.title, '', confirmed ? t.leadName : t.leadCode, '', `${t.cta}: ${href}`, '', t.after, '', s.help, t.why(email), '',
    `Cloud Mahjong · ${SITE}`].join('\n');
  return { subject: t.subject, html, text, lang: code };
}

/**
 * The sign-in code email, as a Supabase Auth (Go) template. English, with one line in Chinese,
 * because Supabase sends one template to everyone. The same template serves "Magic Link" (sign in)
 * and "Confirm signup" (first email to a new address); "Change Email Address" uses it too, for a
 * guest adding an address.
 */
export function codeTemplate() {
  const t = STRINGS.en.code;
  const body = `${p(h(t.lead))}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px"><tr><td bgcolor="${C.tile}" style="background:${C.tile};border-radius:12px;padding:16px 26px;border-bottom:4px solid #c9c1a8">
<span class="code" style="font:bold 40px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:12px;color:#14291E">{{ .Token }}</span></td></tr></table>
${p('你的驗證碼 · 你的验证码：<b style="color:' + C.ink + '">{{ .Token }}</b>', 'font-size:14px')}
${p(h(t.orLink), 'font-size:14px;margin-bottom:12px')}
<div style="padding:0 0 30px">${button('{{ .ConfirmationURL }}', t.button)}</div>
</td></tr>`;
  const html = frame({ lang: 'en', title: 'Your Cloud Mahjong code', preheader: t.preheader, eyebrow: t.eyebrow, heading: t.title, body,
    footer: `<p style="margin:0 0 6px">${h(t.why)}</p><p style="margin:0 0 6px">Sent to {{ .Email }}.</p>` });
  return { subject: t.subject, html };
}
