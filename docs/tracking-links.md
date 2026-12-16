# Tracked marketing links

Each platform gets its own short link. A visit through one is tagged with UTM parameters, and the
team dashboard (dashboard.cloudmahjong.com) shows visitors, sign-ups, usernames and first games per
channel and per link. Visits with no tag are sorted by the site they came from (Google search,
other search engines, Instagram, Facebook, TikTok and so on) or counted as Direct.

| Use it for | Link |
| --- | --- |
| Instagram bio link | https://cloudmahjong.com/ig |
| Instagram story link sticker | https://cloudmahjong.com/igs |
| Instagram DMs | https://cloudmahjong.com/igd |
| Facebook page and posts | https://cloudmahjong.com/fb |
| Facebook groups | https://cloudmahjong.com/fbg |
| Meta ad (when the ad cannot use the URL template) | https://cloudmahjong.com/ad |
| TikTok bio | https://cloudmahjong.com/tt |
| YouTube channel and descriptions | https://cloudmahjong.com/yt |
| X (Twitter) | https://cloudmahjong.com/x |
| Reddit | https://cloudmahjong.com/rd |
| LinkedIn | https://cloudmahjong.com/li |
| WhatsApp | https://cloudmahjong.com/wa |
| Discord | https://cloudmahjong.com/dc |
| Email newsletter and signatures | https://cloudmahjong.com/mail |
| QR codes on flyers and posters | https://cloudmahjong.com/qr |

**Meta ads:** set the ad's URL parameters to
`utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}`
so each campaign's spend lines up with the players it brought in. Use /ad only when that is not possible.

**A new link:** add one line to both `vercel.json` (redirects) and `_redirects`, with its own
`utm_source` (the platform) and `utm_campaign` (where on it), for example
`/ig-hk  /?utm_source=instagram&utm_medium=social&utm_campaign=hk-creator  302`.
Any link of the form `https://cloudmahjong.com/?utm_source=...&utm_campaign=...` also works with no change.

## Paid ads

Paid Meta ads open the home page. Its one button, Get Started, leads to the sign-up page (`/join/`).

```
https://cloudmahjong.com/?utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}
```

The old ad page `/go/` was retired on 16 Dec 2026. Links to it still work: `/go/` forwards to the home
page and keeps everything after the `?`, so the ad's tags are still counted. The dashboard's Ads page
shows a funnel per ad (`utm_content`).
