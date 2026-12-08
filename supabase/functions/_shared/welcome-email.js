// GENERATED from lib/notify/welcome-email.js by scripts/build-notify.mjs. Do not edit; edit the source and run npm run build.
// The welcome email: subject, HTML and plain text, in English, 简体中文 or 廣東話.
//
// Sent once, by the send-welcome function (supabase/functions/send-welcome), right after a new
// account is made. Plain ES module with no DOM: the Deno function imports a copy of it
// (supabase/functions/_shared), and scripts/preview-welcome-email.mjs renders it for review.
//
// Email HTML is old-fashioned on purpose: tables, inline styles, no scripts, images by absolute
// URL. It is dark (the site's green-black and ivory) with a light-mode-safe fallback colour on
// every block, and reads fine with images off.

import { SITE, googleCalendarUrl } from './calendar.js';

const ICON = `${SITE}/assets/branding/c2/icon-192.686e6aeedd.png`;
const C = { bg: '#06110e', card: '#0b1c13', line: '#1f3a2a', ink: '#f1ebd8', soft: '#b5c1b5',
  dim: '#8fa593', jade: '#4BE653', jadeInk: '#14291E', gold: '#e5c48c', eyebrow: '#87dca8' };

export const STRINGS = {
  en: {
    subject: (n) => `Your seat is ready, ${n}`,
    preheader: 'The Nightly 7 is free, every night at 7 PM Pacific. Here is how it works.',
    eyebrow: 'WELCOME TO THE HOUSE',
    title: (n) => `Your seat is ready, ${n}.`,
    lead: 'Thanks for joining Cloud Mahjong. Every night at 7 PM Pacific we play the Nightly 7: a free, one-hour Hong Kong Mahjong tournament with house prizes.',
    cta: 'See tonight’s tournament',
    howTitle: 'How the Nightly 7 works',
    steps: [
      ['Join from 7:00 to 7:40 PM Pacific.', 'Press Join on the Tournaments page. You can come in late.'],
      ['Play short matches of four hands.', 'When your table finishes, you sit down at the next one.'],
      ['Score points for every place.', 'The top of the night’s standings wins house prizes.'],
    ],
    calOnTitle: 'The Nightly 7 is on your calendar',
    calOnBody: 'We attached an invite that repeats every night at 7 PM Pacific. Open it to add it to Apple Calendar or Outlook.',
    calOnGoogle: 'On Google Calendar? Add it here',
    calOffTitle: 'Want a reminder?',
    calOffBody: 'Put the Nightly 7 on your calendar once and it repeats every night.',
    calGoogle: 'Google Calendar',
    calIcs: 'Apple or Outlook (.ics)',
    smsTitle: 'Text reminders are on',
    smsBody: (p) => `We will text ${p} once, shortly before the Nightly 7 starts. Reply STOP at any time to turn them off.`,
    warmTitle: 'Warm up first',
    practice: 'Practice against bots',
    learn: 'Learn Hong Kong rules',
    why: (e) => `You are getting this email because an account was made at cloudmahjong.com with ${e}.`,
    help: 'Questions? Just reply to this email.',
    sign: 'A little Hong Kong. Every day.',
  },
  'zh-Hans': {
    subject: (n) => `${n}，你的座位已备好`,
    preheader: 'Nightly 7 免费参加，每晚太平洋时间 7 点开赛。玩法如下。',
    eyebrow: '欢迎入座',
    title: (n) => `${n}，你的座位已备好。`,
    lead: '感谢加入 Cloud Mahjong。每晚太平洋时间 7 点，我们举办 Nightly 7：免费的一小时香港麻将比赛，赢取本馆奖品。',
    cta: '查看今晚的比赛',
    howTitle: 'Nightly 7 怎么玩',
    steps: [
      ['太平洋时间 7:00 至 7:40 可加入。', '在比赛页面点击“加入”。迟到也可以加入。'],
      ['每场比赛打四局。', '你的牌桌打完后，会自动坐到下一桌。'],
      ['每个名次都有积分。', '当晚积分榜前列赢取本馆奖品。'],
    ],
    calOnTitle: 'Nightly 7 已加入你的日历',
    calOnBody: '我们附上了一个每晚太平洋时间 7 点重复的日历邀请。打开即可加入 Apple 日历或 Outlook。',
    calOnGoogle: '使用 Google 日历？在这里添加',
    calOffTitle: '需要提醒吗？',
    calOffBody: '把 Nightly 7 加入日历一次，之后每晚自动重复。',
    calGoogle: 'Google 日历',
    calIcs: 'Apple 或 Outlook (.ics)',
    smsTitle: '短信提醒已开启',
    smsBody: (p) => `我们会在 Nightly 7 开赛前不久发一条短信到 ${p}。随时回复 STOP 即可关闭。`,
    warmTitle: '先热热身',
    practice: '和机器人练习',
    learn: '学习香港麻将规则',
    why: (e) => `你收到这封邮件，是因为有人用 ${e} 在 cloudmahjong.com 注册了账户。`,
    help: '有问题？直接回复这封邮件即可。',
    sign: '每天一点香港味。',
  },
  yue: {
    subject: (n) => `${n}，你個位已經準備好`,
    preheader: 'Nightly 7 免費參加，每晚太平洋時間 7 點開波。玩法喺度。',
    eyebrow: '歡迎入座',
    title: (n) => `${n}，你個位已經準備好。`,
    lead: '多謝你加入 Cloud Mahjong。每晚太平洋時間 7 點，我哋都有 Nightly 7：免費一個鐘嘅香港麻雀比賽，贏本館獎品。',
    cta: '睇今晚嘅比賽',
    howTitle: 'Nightly 7 點玩',
    steps: [
      ['太平洋時間 7:00 至 7:40 都可以加入。', '喺比賽頁㩒「加入」。遲啲嚟都得。'],
      ['每場打四鋪。', '你張枱打完，就會坐落下一張枱。'],
      ['每個名次都有分。', '當晚積分榜頭幾名贏本館獎品。'],
    ],
    calOnTitle: 'Nightly 7 已經加咗入你嘅日曆',
    calOnBody: '我哋附咗一個每晚太平洋時間 7 點重複嘅日曆邀請。打開佢就可以加入 Apple 日曆或者 Outlook。',
    calOnGoogle: '用 Google 日曆？喺度加',
    calOffTitle: '想有提示？',
    calOffBody: '將 Nightly 7 加入日曆一次，之後每晚自動重複。',
    calGoogle: 'Google 日曆',
    calIcs: 'Apple 或 Outlook (.ics)',
    smsTitle: '短訊提示已經開咗',
    smsBody: (p) => `Nightly 7 開始前我哋會傳一個短訊去 ${p}。隨時回覆 STOP 就可以熄咗佢。`,
    warmTitle: '熱吓身先',
    practice: '同機械人練習',
    learn: '學香港麻雀規則',
    why: (e) => `你收到呢封電郵，係因為有人用 ${e} 喺 cloudmahjong.com 開咗戶口。`,
    help: '有問題？直接回覆呢封電郵就得。',
    sign: '每日一啲香港味。',
  },
};

const LANG_TAG = { en: 'en', 'zh-Hans': 'zh-Hans', yue: 'zh-HK' };

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// +14155550123 -> (415) •••-0123; other countries keep the code and last four.
export function maskPhone(e164) {
  const s = String(e164 || '');
  if (/^\+1\d{10}$/.test(s)) return `(${s.slice(2, 5)}) •••-${s.slice(-4)}`;
  return s.length > 6 ? `${s.slice(0, 3)} ••• ${s.slice(-4)}` : s;
}

/**
 * @param {{name?: string, email: string, lang?: 'en'|'zh-Hans'|'yue', calendar?: boolean,
 *   phone?: string|null, now?: Date}} opts  phone is set only when text reminders are on.
 * @returns {{subject: string, html: string, text: string, lang: string}}
 */
export function welcomeEmail({ name, email, lang = 'en', calendar = false, phone = null, now = new Date() }) {
  const code = STRINGS[lang] ? lang : 'en';
  const t = STRINGS[code];
  const who = name && !/^Guest[a-z0-9]{6}$/i.test(name) ? name : (code === 'en' ? 'friend' : '朋友');
  const google = googleCalendarUrl(now);
  const ics = `${SITE}/calendar/nightly-7.ics`;
  const links = {
    cta: `${SITE}/tournaments/?join=tonight`,
    practice: `${SITE}/play/`,
    learn: `${SITE}/learn/hong-kong/`,
  };
  const h = escapeHtml;
  const serif = `Instrument,'Instrument Serif',Georgia,'Times New Roman',serif`;
  const sans = `Arial,Helvetica,sans-serif`;
  const p = (text, style = '') => `<p style="margin:0 0 16px;font:16px/1.6 ${sans};color:${C.soft};${style}">${text}</p>`;
  const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.jade}" style="border-radius:999px;background:${C.jade}"><a href="${h(href)}" style="display:inline-block;padding:15px 34px;font:bold 16px/1.2 ${sans};color:${C.jadeInk};text-decoration:none;border-radius:999px">${h(label)}</a></td></tr></table>`;
  const link = (href, label) => `<a href="${h(href)}" style="color:${C.jade};text-decoration:underline;text-underline-offset:3px">${h(label)}</a>`;
  const box = (inner) => `<tr><td style="padding:0 36px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line};border-radius:10px"><tr><td style="padding:20px 22px">${inner}</td></tr></table></td></tr>`;
  const boxTitle = (text) => `<p style="margin:0 0 6px;font:bold 15px/1.4 ${sans};color:${C.ink}">${h(text)}</p>`;

  const steps = t.steps.map(([head, sub], i) => `<tr>
<td valign="top" width="42" style="padding:0 0 14px;font:28px/1 ${serif};color:${C.eyebrow}">0${i + 1}</td>
<td valign="top" style="padding:2px 0 14px;font:15px/1.5 ${sans};color:${C.soft}"><b style="color:${C.ink}">${h(head)}</b><br>${h(sub)}</td></tr>`).join('');

  const calBlock = calendar
    ? box(boxTitle(`📅 ${t.calOnTitle}`) + p(h(t.calOnBody), 'font-size:14px;margin-bottom:8px') + `<p style="margin:0;font:14px/1.5 ${sans}">${link(google, t.calOnGoogle)}</p>`)
    : box(boxTitle(t.calOffTitle) + p(h(t.calOffBody), 'font-size:14px;margin-bottom:8px') + `<p style="margin:0;font:14px/1.5 ${sans}">${link(google, t.calGoogle)} &nbsp;·&nbsp; ${link(ics, t.calIcs)}</p>`);
  const smsBlock = phone ? box(boxTitle(`💬 ${t.smsTitle}`) + p(h(t.smsBody(maskPhone(phone))), 'font-size:14px;margin:0')) : '';

  const html = `<!doctype html>
<html lang="${LANG_TAG[code]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light">
<title>${h(t.subject(who))}</title>
<style>@font-face{font-family:Instrument;src:url('${SITE}/instrument-serif.ttf') format('truetype')}
@media (max-width:620px){.wrap{width:100%!important}.pad{padding-left:22px!important;padding-right:22px!important}.h1{font-size:36px!important}}</style>
</head>
<body style="margin:0;padding:0;background:${C.bg}" bgcolor="${C.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg}">${h(t.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" style="background:${C.bg}"><tr><td align="center" style="padding:28px 12px 40px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px">
<tr><td align="center" style="padding:6px 0 22px"><a href="${SITE}/" style="text-decoration:none;color:${C.ink};font:600 18px/1 ${sans}"><img src="${ICON}" width="48" height="48" alt="" style="display:inline-block;vertical-align:middle;border:0;margin-right:10px">Cloud Mahjong</a></td></tr>
<tr><td bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.line};border-radius:14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="height:6px;line-height:6px;font-size:0;background:${C.jade};border-radius:14px 14px 0 0">&nbsp;</td></tr>
<tr><td class="pad" style="padding:38px 36px 8px">
<p style="margin:0 0 16px;font:bold 11px/1.8 ${sans};letter-spacing:2.3px;color:${C.eyebrow}">${h(t.eyebrow)} · <span lang="zh-HK" style="color:${C.gold}">東</span></p>
<h1 class="h1" style="margin:0 0 18px;font:400 44px/1.08 ${serif};letter-spacing:-.5px;color:${C.ink}">${h(t.title(who))}</h1>
${p(h(t.lead))}
<div style="padding:8px 0 30px">${button(links.cta, t.cta)}</div>
</td></tr>
<tr><td class="pad" style="padding:0 36px 12px"><p style="margin:0 0 14px;font:400 24px/1.2 ${serif};color:${C.ink}">${h(t.howTitle)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${steps}</table></td></tr>
${calBlock}
${smsBlock}
<tr><td class="pad" style="padding:6px 36px 34px"><p style="margin:0 0 8px;font:400 22px/1.2 ${serif};color:${C.ink}">${h(t.warmTitle)}</p>
<p style="margin:0;font:15px/1.7 ${sans}">${link(links.practice, t.practice)} &nbsp;·&nbsp; ${link(links.learn, t.learn)}</p></td></tr>
</table></td></tr>
<tr><td class="pad" style="padding:24px 36px 0;font:12px/1.6 ${sans};color:${C.dim}" align="center">
<p style="margin:0 0 6px">${h(t.help)}</p>
<p style="margin:0 0 6px">${h(t.why(email))}</p>
<p style="margin:12px 0 0;color:${C.gold};font:15px/1.4 ${serif}">Cloud Mahjong · ${h(t.sign)}</p>
<p style="margin:4px 0 0"><a href="${SITE}/" style="color:${C.dim}">cloudmahjong.com</a></p>
</td></tr>
</table></td></tr></table>
</body></html>`;

  const text = [
    t.title(who), '', t.lead, '', `${t.cta}: ${links.cta}`, '', t.howTitle,
    ...t.steps.map(([a, b], i) => `${i + 1}. ${a} ${b}`), '',
    calendar ? `${t.calOnTitle}. ${t.calOnBody}\n${t.calOnGoogle}: ${google}` : `${t.calOffTitle} ${t.calOffBody}\n${t.calGoogle}: ${google}\n${t.calIcs}: ${ics}`,
    ...(phone ? ['', `${t.smsTitle}. ${t.smsBody(maskPhone(phone))}`] : []),
    '', `${t.practice}: ${links.practice}`, `${t.learn}: ${links.learn}`, '', t.help, t.why(email), '', `Cloud Mahjong · ${SITE}`,
  ].join('\n');

  return { subject: t.subject(who), html, text, lang: code };
}

// The confirmation text sent when someone turns reminders on, and the nightly reminder itself.
// Kept short: one SMS segment where possible.
export const SMS = {
  en: {
    confirm: 'Cloud Mahjong: text reminders are on. We will text you before the Nightly 7 (about 1 msg/day). Msg & data rates may apply. Reply HELP for help, STOP to cancel.',
    nightly: 'Cloud Mahjong: the Nightly 7 starts at 7 PM Pacific. Join until 7:40: cloudmahjong.com/tournaments Reply STOP to cancel.',
  },
  'zh-Hans': {
    confirm: 'Cloud Mahjong：短信提醒已开启。Nightly 7 开赛前会提醒你（约每天 1 条）。可能产生短信费用。回复 HELP 获取帮助，STOP 取消。',
    nightly: 'Cloud Mahjong：Nightly 7 太平洋时间 7 点开赛，7:40 前可加入：cloudmahjong.com/tournaments 回复 STOP 取消。',
  },
  yue: {
    confirm: 'Cloud Mahjong：短訊提示開咗。Nightly 7 開始前會提你（大約每日 1 個）。可能會收短訊費。回覆 HELP 求助，STOP 取消。',
    nightly: 'Cloud Mahjong：Nightly 7 太平洋時間 7 點開始，7:40 前可以加入：cloudmahjong.com/tournaments 回覆 STOP 取消。',
  },
};
