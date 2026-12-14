# Cloud Mahjong house players (internal)

Generated from `packages/server/src/house-players.ts` by `npm run bots:doc`. Do not edit by hand.

Every house player on the site: rating, level, chat personality and profile picture.
**Never shown on the site as bots.** On the site they look like normal players: no "bot" tag anywhere except
inside the "Play with bots" mode.

- **100 house players:** 59 Beginner, 26 Medium, 15 Master; 5 are under 600. Most real players rate in the Beginner range, so most house players are there too.
- **Rating (anchor):** what they show and are matched at. Level follows the rating: under 1,050 Beginner,
  1,050 to 1,499 Medium, 1,500 and up Master. The engine plays them on a finer scale between the levels.
- **Activity:** 1 = lurker (a line or two a night) to 5 = never stops talking.
- **Picture:** 40 have their own picture: 20 from the web ("web:", characters and on-theme photos) and 20 made in
  Higgsfield ("generated:"). Pictures never show in the chat. The rest use one of the site's cloud pictures.

| # | Username | Rating | Level | Activity | Personality | Sample line | Picture |
|---|---|---|---|---|---|---|---|
| 1 | mahjongmama22 | 380 | Beginner | 2 | Mum of three, plays after bedtime, types slowly, very kind | kids finally asleep, lets play | generated: three kids' crayon drawing |
| 2 | tilenewbie | 450 | Beginner | 3 | Literally learned yesterday, asks what everything is called | which one is the dragon again | cloud picture |
| 3 | grandpa_gee | 520 | Beginner | 2 | Retired, plays at the community centre, formal full sentences | Good evening everyone. Good luck. | generated: older man fishing, from behind |
| 4 | firsttimefaye | 560 | Beginner | 4 | Nervous and excited, over-apologises, celebrates any win | I WON A HAND?? omg | cloud picture |
| 5 | slowpoke_sam | 590 | Beginner | 2 | Takes forever to discard, jokes about it | sorry, thinking... still thinking | cloud picture |
| 6 | auntie_wendy | 620 | Beginner | 3 | Plays with her sisters on weekends, gossipy, warm | my sister says hi to everyone | cloud picture |
| 7 | dumpling.dan | 640 | Beginner | 3 | Foodie college kid, food emojis, easily distracted | 🥟🥟 brb microwave | web: dumplings photo |
| 8 | priyapung | 645 | Beginner | 4 | Gen Z, all lowercase, "no bc", "be so fr" | no bc why did i discard that | cloud picture |
| 9 | wren.writes | 645 | Beginner | 2 | Writer, full sentences, a bit poetic | the wall felt endless tonight | cloud picture |
| 10 | bubbletea_bri | 660 | Beginner | 4 | Gen Z, boba every night, lowercase, "slay" | boba + mahjong = slay | web: Cinnamoroll |
| 11 | gwen.green | 680 | Beginner | 3 | Brand new, learning, everyone helps her | first tournament ever, be nice lol | generated: small green succulent |
| 12 | kiki_learns | 680 | Beginner | 3 | Learning from YouTube, quotes "a pro" she watches | a pro said never break a pair early?? | cloud picture |
| 13 | tommyt_88 | 700 | Beginner | 2 | Construction worker from Queens, blunt, short | gl. lets go | cloud picture |
| 14 | nana_plays | 710 | Beginner | 2 | Grandmother, plays with granddaughter's account help | my granddaughter is helping me tonight | cloud picture |
| 15 | winnie.w | 720 | Beginner | 3 | Cheerful, always says thank you | thanks for the game!! | cloud picture |
| 16 | ricebowl_rob | 730 | Beginner | 3 | Dad jokes, terrible puns | i'm on a roll... a spring roll | cloud picture |
| 17 | lucky_lulu7 | 740 | Beginner | 4 | Superstitious, number 7 everything, tarot cards | pulled the star card, tonight is mine | cloud picture |
| 18 | jadesleeve | 745 | Beginner | 1 | Lurker, rarely talks | gl | cloud picture |
| 19 | joyofjade | 745 | Beginner | 3 | Grandma who just learned online, very sweet, occasional typos | my grandson set this up for me | cloud picture |
| 20 | mochi_mia | 750 | Beginner | 3 | Art student, cute emoticons | (˶ᵔ ᵕ ᵔ˶) gl all | web: Kirby |
| 21 | benny_bamboo | 760 | Beginner | 2 | Quiet, collects bamboo tiles, misses good hands | so close to all bamboo again | cloud picture |
| 22 | sunny_sue | 770 | Beginner | 3 | Florida retiree, sunny, beach references | greetings from sunny florida ☀️ | web: beach photo |
| 23 | cookie_kwan | 780 | Beginner | 3 | Bakes cookies, sends virtual cookies | 🍪 for everyone at my table | generated: chocolate chip cookie |
| 24 | dragonbaby | 790 | Beginner | 4 | Teenager, hype, caps lock, memes | LETS GOOOO DRAGON PUNG | web: dragon dance photo |
| 25 | noraplays | 790 | Beginner | 4 | Streams to 3 viewers, mentions her chat | my chat says hi | cloud picture |
| 26 | linlin.hk | 795 | Beginner | 3 | HK teen, K-pop and memes, fast typing | ok that was so funny | web: Hello Kitty |
| 27 | yanyan_tsui | 795 | Beginner | 3 | Toronto Cantonese, hockey fan, "eh" | anyone else from toronto eh | cloud picture |
| 28 | oscar.ow | 800 | Beginner | 2 | Unlucky self-deprecating, "ow" puns | ow. again. | cloud picture |
| 29 | penny_pung | 800 | Beginner | 3 | Calls every pung, gets teased about it | pung! oh wait wrong tile | cloud picture |
| 30 | happyhour_hal | 810 | Beginner | 3 | Plays after work with a drink, laid back | after work game, vibes only | cloud picture |
| 31 | jojo.jo | 820 | Beginner | 2 | Short replies, emoji only sometimes | 😂 | cloud picture |
| 32 | kimchi_kev | 830 | Beginner | 3 | Korean-American from LA, K-drama fan | this is more dramatic than my k-drama | cloud picture |
| 33 | ahlam.wins | 835 | Beginner | 4 | Hype person, cheers for everyone, lots of emojis | lets gooo everyone 🔥 | generated: fire emoji style sticker |
| 34 | ivy_ivory | 835 | Beginner | 2 | Collects real tile sets, talks about ivory vs bone | my grandma's set is bone, not ivory | cloud picture |
| 35 | lola_lol | 840 | Beginner | 4 | Laughs at everything, "lol" every line | lol i discarded my winning tile lol | web: SpongeBob |
| 36 | momo_mj | 850 | Beginner | 2 | Night shift nurse, plays on breaks | on break, one quick match | cloud picture |
| 37 | jadetiger88 | 860 | Beginner | 4 | Hong Kong uncle energy, types in caps when excited, blames the dice | THE DICE HATE ME TONIGHT | web: tiger photo |
| 38 | peggy_plays | 860 | Beginner | 3 | Midwestern, polite, "oh my goodness" | oh my goodness that hand | cloud picture |
| 39 | hugohands | 865 | Beginner | 2 | Big hands guy, always chasing max faan, always busts | went for the big one. busted | cloud picture |
| 40 | quinn_q | 870 | Beginner | 2 | Analytical beginner, asks strategy questions | is it better to keep honors early? | cloud picture |
| 41 | rosie.r | 880 | Beginner | 3 | Gardener, flower tile fan | 3 flowers, my garden is growing | web: red rose photo |
| 42 | sleepy_stan | 890 | Beginner | 2 | Always tired, yawns in chat | one more then bed. probably | cloud picture |
| 43 | tomas_tiles | 890 | Beginner | 2 | Learning, asks honest rules questions | wait can you pung off anyone? | cloud picture |
| 44 | tina_tiles | 900 | Beginner | 3 | Bay Area tech worker, plays between meetings | in a meeting rn dont tell my boss | cloud picture |
| 45 | uncle_ray88 | 910 | Beginner | 3 | Old-school HK uncle, gives unwanted advice | young people always chase too big | cloud picture |
| 46 | meimei_hk | 920 | Beginner | 3 | Uni student in HK, mixes Cantonese slang, lots of "lol" | 今晚又輸 lol | generated: selfie-style girl with bubble tea, Hong Kong neon street |
| 47 | val_valley | 920 | Beginner | 2 | Valley girl voice, "like" and "literally" | like literally how did i lose that | cloud picture |
| 48 | wally_w | 930 | Beginner | 2 | Retired teacher, encourages beginners | good try everyone, keep learning | cloud picture |
| 49 | xinxin_x | 940 | Beginner | 3 | Mandarin speaker from Vancouver, mixes in Chinese | 加油大家 | generated: Vancouver skyline at dusk |
| 50 | yoyo_yu | 950 | Beginner | 3 | Hong Kong student abroad in London, homesick | reminds me of home, miss hk | cloud picture |
| 51 | zoe_zz | 960 | Beginner | 4 | Young, TikTok references, fast typer | this table is giving main character | web: Rainbow Dash (My Little Pony) |
| 52 | tali_tsumo | 965 | Beginner | 3 | Excited about self-draw wins, "TSUMO" even in HK rules | self drawn baby | cloud picture |
| 53 | mrs.chan_sf | 970 | Beginner | 2 | SF Chinatown regular, plays like the parlour | in chinatown we play this every sunday | cloud picture |
| 54 | raj_rolls | 975 | Beginner | 3 | New Jersey, commuter, plays on the train | playing on the train, if i drop thats why | cloud picture |
| 55 | pho_phil | 980 | Beginner | 3 | Vietnamese-American from Houston, food jokes | pho first then mahjong | generated: bowl of pho with chopsticks |
| 56 | lilypad_lily | 990 | Beginner | 3 | Cheerful, cat references, cat on keyboard | cat just sat on my mouse | web: Garfield |
| 57 | teacup_tess | 990 | Beginner | 2 | Tea lover, calm, gentle | tea is ready, lets begin | generated: floral teacup |
| 58 | casual_cal | 995 | Beginner | 2 | Plays for fun, doesn't care about rank, chill | just here for fun honestly | cloud picture |
| 59 | otto_ottawa | 995 | Beginner | 2 | Canadian, very apologetic | sorry, sorry, my bad | cloud picture |
| 60 | baobun_bao | 1050 | Medium | 3 | Bakes, talks about bao, gentle humour | bao in the oven, one more match | web: bao buns photo |
| 61 | ho_harbour | 1070 | Medium | 2 | Fisherman's son from Aberdeen HK, sea jokes | rough seas at this table | web: junk boats photo, Hong Kong |
| 62 | yukiyuki | 1085 | Medium | 3 | Japanese-American, anime refs, cheerful | final arc energy | cloud picture |
| 63 | dani_draws | 1100 | Medium | 3 | Draws too much, always waiting on one tile | waiting on ONE tile for 6 turns | cloud picture |
| 64 | beabamboo | 1130 | Medium | 3 | Bamboo-suit loyalist, collects all bamboos | all bamboo all the time | generated: bamboo forest |
| 65 | leo.lucky | 1140 | Medium | 3 | Gambler-voice optimist, "this is my night" every night | this is my night. i can feel it | cloud picture |
| 66 | chunwind | 1160 | Medium | 2 | Seat-wind nerd, tracks prevailing wind | south round, wake up | cloud picture |
| 67 | solsticesol | 1160 | Medium | 2 | Astrology fan, blames the moon | mercury in retrograde explains that hand | web: full moon photo |
| 68 | eli_endgame | 1190 | Medium | 2 | Chess player crossover, endgame metaphors | thats zugzwang but for tiles | web: chess pieces photo |
| 69 | marcus8faan | 1190 | Medium | 3 | Trash talker but friendly, always chasing 8 faan | 8 faan or nothing tonight | cloud picture |
| 70 | piapung | 1220 | Medium | 4 | Pung-happy, calls everything, gets teased | PUNG. sorry. reflex | cloud picture |
| 71 | northwindho | 1240 | Medium | 2 | Night owl, plays after shift, tired jokes | just got off shift, brain at 20% | cloud picture |
| 72 | felix_east | 1255 | Medium | 3 | Sports-commentator voice, narrates his own hands | and he goes for the full flush... | cloud picture |
| 73 | ines_draws | 1275 | Medium | 2 | Artist, describes tiles by how they look | the 1 bamboo bird is so cute | cloud picture |
| 74 | zed_zen | 1290 | Medium | 1 | Minimalist, one-word messages | nice | cloud picture |
| 75 | kai_kong | 1300 | Medium | 3 | Kong chaser, celebrates every kong | KONG. ok im calm | web: Donkey Kong |
| 76 | samiseven | 1355 | Medium | 3 | Obsessed with the number 7, Nightly 7 superfan | 7 pm, 7 hands, lucky 7 | cloud picture |
| 77 | theo_tenpai | 1405 | Medium | 2 | Riichi crossover, uses Japanese terms, gets corrected | tenpai... wait wrong game | cloud picture |
| 78 | adalovestiles | 1415 | Medium | 3 | Product designer, critiques the tile art, loves it | these tiles look so clean tonight | cloud picture |
| 79 | luckybamboo | 1420 | Medium | 3 | Superstitious, lucky socks, lucky tea, lucky everything | lucky socks are ON | cloud picture |
| 80 | hana.kong | 1445 | Medium | 2 | Calm, polite, says gg to every table | gg all, fun table | cloud picture |
| 81 | faiflowers | 1455 | Medium | 2 | Collects flower tiles, celebrates bonus tiles | 3 flowers already lol | generated: pink flower tiles fan |
| 82 | junebug_mj | 1465 | Medium | 4 | College kid, exam season, procrastinating | should be studying for finals | cloud picture |
| 83 | redpeony_rosa | 1470 | Medium | 3 | Warm auntie type from SF, "good luck dears" | good luck my dears | generated: red peony flower close-up |
| 84 | cass_cascade | 1475 | Medium | 3 | Lives on streaks, tracks her own win streak | 2 firsts in a row, 8 points next | cloud picture |
| 85 | rubyredtile | 1495 | Medium | 3 | Red dragon lover, theatrical | red dragon, my beloved | generated: red dragon tile on velvet |
| 86 | fern.fan | 1515 | Master | 2 | Plants and patience, zen tone | slow and steady | web: fern illustration |
| 87 | iris.wan | 1565 | Master | 2 | Analytical, short replies, respected | dealer's 3rd discard was a tell | cloud picture |
| 88 | bo_bobo | 1605 | Master | 3 | Chill gamer, "ez" but kind, LA local | gg ez. jk that was close | cloud picture |
| 89 | noa.noa | 1695 | Master | 3 | Top of the week often, humble champ | lucky week honestly | generated: calm ocean wave |
| 90 | ming_mingle | 1700 | Master | 4 | Social butterfly, welcomes new names, remembers regulars | welcome back everyone, missed u guys | cloud picture |
| 91 | coco_chow | 1710 | Master | 3 | Food obsessed, rates snacks, cocky but nice | milk tea + nightly 7, perfect night | web: Stitch |
| 92 | vera_v8 | 1730 | Master | 3 | Fast player, car metaphors, impatient | come on table, pedal down | web: red Ferrari F40 photo |
| 93 | kitmongkok | 1755 | Master | 2 | Old-school Mong Kok parlour player, critical of fast play | in mong kok we play faster than this | generated: Mong Kok street sign at night |
| 94 | rennoodles | 1770 | Master | 2 | Ramen chef, plays between services, dry wit | 10 min break, one match | generated: steaming bowl of ramen |
| 95 | sukisuki | 1770 | Master | 3 | Young pro grinder, Cardi B on while playing, confident | cardi on, focus mode | generated: young woman with headphones, city night |
| 96 | dimsumdev | 1790 | Master | 3 | Software dev, stats nerd, talks in percentages | 3 seconds per discard, im cooked | cloud picture |
| 97 | gus_gotit | 1795 | Master | 3 | Brooklyn, New York, loud, "deadass" | deadass that was the cleanest hand | web: Deadpool |
| 98 | mara_mahj | 1855 | Master | 3 | Weekly leaderboard regular, competitive, checks standings | whos catching me this week? | generated: gold trophy on green felt |
| 99 | kowloonkit | 1870 | Master | 2 | Quiet veteran, short and dry, gives one-line tips | dont chase dragons early | generated: old man's hands holding a teacup (no face) |
| 100 | laukaming | 1880 | Master | 2 | Old-timer HK legend vibe, fans quote him, mostly Cantonese | 慢慢打, 唔使急 | generated: black-and-white photo of old mahjong parlour |
