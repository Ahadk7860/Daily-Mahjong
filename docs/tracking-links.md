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

## Paid ads: the /go/ landing page

Paid Meta ads open `/go/`, a page with one job (make a free account). Its headline repeats the ad:

```
https://cloudmahjong.com/go/?ad=a3&utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}
```

| `ad=` | Headline |
|---|---|
| `h1` | Hong Kong Mahjong. Online. Free. |
| `h2` | Finally, a real mahjong rating. |
| `h3` | Think you can beat your auntie? |
| `a1` | American Mahjong. Online. Free. |
| `a2` | Your mahj group just got a leaderboard. |
| `a3` | Missing a fourth? Not anymore. |
| `a4` | Learn American mahjong at your own pace. |
| `a5` | Mahj night. Any night. |

`g=hk` or `g=am` gives the plain headline for one game; with neither, both games are named. A new
ad needs one line in `ADS` in `go/index.html` and, for a photo ad, a 720 px wide picture in
`assets/go/` (give a changed photo a new file name, since pictures are kept by browsers for a day). The emailed sign-in link returns to `/welcome/` carrying the same `utm_` tags, so the
computer that opens it is credited to the ad too. Check the page with `node tests/e2e/go.mjs`.
