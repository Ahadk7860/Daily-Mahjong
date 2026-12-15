# Legal and policy pages

Nine pages, all written from one source:

| Page | Address | Source |
|---|---|---|
| Terms of Service | `/terms/` | `legal/pages/terms.mjs` |
| Privacy Policy | `/privacy/` | `legal/pages/privacy.mjs` |
| Cookies and tracking | `/cookies/` | `legal/pages/cookies.mjs` |
| Community Guidelines | `/community/` | `legal/pages/community.mjs` |
| Fair Play and Tournament Rules | `/fair-play/` | `legal/pages/fair-play.mjs` |
| Subscription Terms | `/subscription-terms/` | `legal/pages/subscription-terms.mjs` |
| Refund Policy | `/refunds/` | `legal/pages/refunds.mjs` |
| Contact and support | `/contact/` | `legal/pages/contact.mjs` |
| All policies | `/legal/` | `legal/pages/legal.mjs` |

`/terms/` and `/privacy/` are the addresses given to Google (sign-in consent screen) and Stripe.
Do not move them.

**These pages are a careful draft, not legal advice. Have a lawyer read them before paid
memberships or prize payouts go live.**

## Changing something

1. Facts used in several places (company name, postal address, contact email, age limit, governing
   law, the date) are in `legal/config.mjs`.
2. Text is in `legal/pages/*.mjs`. Each piece of English text is the key of its translation, so
   when you change a sentence, change its entry in `legal/lang/zh-Hans.js` and `legal/lang/yue.js`
   too. `npm test` lists any sentence left without a translation, and any translation left behind.
3. Run `npm run build`. It rewrites the nine pages and the row of policy links in every footer.
4. When a change to the Terms or the Privacy Policy matters to players, set a new `updated` date
   and a new `version` in `legal/config.mjs`. The version is noted on each account the next time it
   signs in (`lib/account/terms.js`).

## What else belongs to this

- **Footer links** on every page: written by `scripts/build-legal.mjs` between the
  `legal:links` comments. Styles are in `i18n.js` (the one file every page loads).
- **Sign-in sheet** (`account-ui.js`): "By continuing, you confirm you are 18 or older and agree
  to our terms", with links.
- **Membership offer** (`welcome/welcome.js`): the renewal sentence and links to the Subscription
  Terms and Refund Policy, next to the button.
- **Usage analytics choice** (`analytics.js`, `legal/choice.js`): `localStorage['cm:analytics']` is
  `on` or `off`. Off when the visitor chose so, or sends Global Privacy Control. In Europe and the
  UK (by time zone) nothing is recorded until the visitor presses Allow on the prompt. The switch
  is on `/cookies/` and in Settings.

## Keep the pages true

The pages describe what the product does. When the product changes, change them in the same pull
request. In particular:

- **House players.** The Terms and the Fair Play page say that house players are computer-controlled,
  are not labelled, chat with lines we write, never take a prize, and that weekly leaderboard points
  for them may be generated. If any of that changes, the pages must too.
- **Prize events are free to enter, with no purchase needed.** If membership is ever required to
  enter an event that pays a prize, these pages become untrue and the event may count as a lottery
  or gambling in some places. Get legal advice before turning that on.
- **Who processes data.** A new provider (email, SMS, analytics, error tracking, payments) goes in
  the table in the Privacy Policy before it is switched on.
- **Refunds and renewal reminders.** The pages promise a 14-day refund on any charge and an email
  before a yearly renewal. Stripe must be set up to send that reminder.
