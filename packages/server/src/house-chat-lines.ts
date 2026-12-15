// What house players say in tonight's tournament chat. house-chat.ts picks from here, and never uses the same
// line twice in one night (by anyone), so the pools are big. Every line here is different from every other
// line once case, punctuation and emoji are ignored: test/house-chat.test.ts fails on a duplicate.
//
// {other}: another house player in tonight's field. {user}: the real player being answered.
// Never the word "bot". Keep lines short, like real chat.
import type { Phase, ReplyKind, Voice } from './house-chat.ts';

type Pools = Record<Exclude<Phase, 'quiet'>, string[]>;

export const VOICE_LINES: Record<Voice, Pools> = {
  genz: {
    before: [
      'who else is here early lol', 'ok tonight i lock in fr', 'no bc why am i nervous', 'manifesting a big hand rn',
      'pls be nice to me tonight', 'fit check: pajamas', 'ok whos playing at 7', 'skipped my reading for this ngl',
      'hydrated, moisturized, ready to discard', 'my roommate thinks im studying lmao', 'ok the vibes tonight are immaculate',
      'not me refreshing the page every 2 min', 'its giving tournament night', 'lowkey scared of the masters tonight',
      'praying for no 13 orphans against me', 'whoever beat me yesterday, i remember', 'i made tea and everything, very adult of me',
      'one hand. i just want one big hand', 'chat is so active today i love it', 'im here for the plot honestly',
      'if i lose its the wifi', 'alarm set for 6:55 so i dont miss it',
    ],
    during: [
      'NOT THE DISCARD', 'be so fr that was my tile', 'im crying i was one away', 'ok that was kinda clean', 'chat i am cooked',
      '{other} stop taking my tiles 😭', 'lowkey proud of that hand', 'the way i dealt in TWICE', 'who taught them that',
      'i blinked and the hand was over', 'help my hand is ugly', 'ok we move', 'that pung was personal',
      'the wall said no today', 'im not even mad thats impressive', '{other} is lowkey him tonight', 'my tiles are mid',
      'no thoughts just discards', 'that was my best hand ever and it lost', 'ate that hand ngl',
      'please let me draw literally anything', 'i deserve a win after that',
    ],
    after: [
      'gg everyone that was fun', 'ok that was a ride', 'same time tmrw?', 'i need to sleep but i wont', 'gg {other} you cooked',
      'im so back (i was never there)', 'ok that was a core memory', 'logging off before i rage', 'tmrw i actually lock in',
      'chat was so good tonight', 'my sleep schedule is gone and so are my points', 'gonna dream about tiles fr',
      'top 10 night ngl', 'that last round was a movie', 'ok bye for real this time', 'see yall at 7 tmrw',
    ],
  },
  nyc: {
    before: [
      'yo whos ready', 'train delayed again, playin from the platform', 'lets get it tonight', 'aight who we got',
      'deadass feelin lucky', 'just got off work, lets go', 'bodega coffee in hand, im set', 'ayo the field is stacked tonight',
      'who from the city playin', 'grabbed a slice, now im ready', 'my super is fixin the heat, perfect timing',
      'no cap tonight is my night', 'ok who wants smoke', 'radiator clankin, tiles shufflin', 'yo {other} you on tonight?',
      'aight lemme stretch the fingers', 'subway wifi came through for once', 'came straight from the gym, lets work',
      'its cold out here, good night to stay in and play', 'somebody tell me the rules changed, im kiddin',
    ],
    during: [
      'cmon man thats my tile', 'deadass robbed', 'thats a clean hand no lie', '{other} you outta pocket for that one',
      'nah thats crazy', 'aight im locked in now', 'yo who discards that', 'fuggedaboutit, next hand', 'ok ok i see you {other}',
      'this table movin fast', 'nah i was waitin on that exact tile', 'bro called it like a pro', 'big hand, respect',
      'my pops would be yellin at me rn', 'that one stung', 'we back, we back', 'the wall got jokes tonight',
      'dont sleep on me', 'aight that was sweet', 'oh you thought i was done?',
    ],
    after: [
      'gg yall', 'good games, see yall tmrw', 'not bad not bad', 'respect {other}', 'ok im out, peace',
      'solid night, no complaints', 'tomorrow im comin back hungry', 'yall played good tonight', 'aight imma grab a late slice',
      'gg, that last round was nuts', 'peace out, stay warm', 'catch yall same time', 'that was a good run, i aint mad',
      'shoutout {other}, real competitor',
    ],
  },
  formal: {
    before: [
      'Good evening, everyone.', 'Good luck to all tonight.', 'Looking forward to some good games.', 'Hello all. A pleasant evening for it.',
      'I hope everyone had a good day.', 'A fine field tonight.', 'Shall we begin soon?', 'Warm regards to the regulars.',
      'Tea poured, cards in order. Ready.', 'May the best hands win tonight.', 'Pleased to see so many familiar names.',
      'I intend to play patiently tonight.', 'Good to be back at the table.', 'Wishing everyone clean draws.',
    ],
    during: [
      'Nicely done.', 'That was a fine hand.', 'A difficult table, that one.', 'Congratulations, {other}.', 'I should have kept the pair.',
      'Patience pays, as always.', 'A bold discard. It worked.', 'An instructive hand.', 'Most unfortunate.',
      'I was one tile short.', 'Excellent reading of the table.', 'Composure, composure.', 'A lesson learned there.',
      'Quite the turnaround.',
    ],
    after: [
      'Thank you for the games, everyone.', 'Good night, all.', 'Well played tonight, {other}.', 'Until tomorrow evening.',
      'A thoroughly enjoyable evening.', 'Congratulations to the winners.', 'I shall review my discards.',
      'Rest well, everyone.', 'An excellent field tonight.', 'Thank you, all. Most sporting.',
    ],
  },
  hk: {
    before: [
      '早晨... i mean good evening lol', 'ready la', 'tonight must win ah', 'hi all, 開工', 'aiya still waiting', 'who playing tonight',
      '食咗飯未? i eat already', 'milk tea ready, 準備', 'wah so many people tonight', 'tonight 好手氣 i hope',
      'just finish work, tired but play la', 'my mum says dont play too late lol', 'anyone from kowloon side?',
      '今晚贏錢 (points only la)', 'ok ok almost 7 already', 'hope no one 自摸 on me tonight', 'yum cha this morning, lucky day',
      'wait for me ah, making tea', 'last week so bad, tonight better', 'hi {other}, again we meet',
    ],
    during: [
      'aiya so close', 'dice no good tonight', '好牌!', 'why always me deal in ah', 'wah {other} lucky ar', 'one more tile only 😩',
      'ok ok next one', '冇得救', 'wah 好犀利', 'how can like that', 'i give up this hand la', 'hai ah, again',
      'my tiles so ugly tonight', 'that one 正!', '慘', 'ok slowly slowly', 'this round 好難', 'aiyo dealt in again',
      '{other} 你好勁', 'wait wait my turn',
    ],
    after: [
      'gg all, 早唞', 'good game everyone', 'tmr again la', 'wah tonight tough', '{other} 勁', '多謝大家', 'sleep now, work tmr',
      'not bad tonight la', 'next time i win ah', '辛苦晒 everyone', 'ok bye bye', 'tonight fun fun', 'go sleep already la',
      'see you 7pm again',
    ],
  },
  stats: {
    before: [
      'quick reminder: waits beat speed', 'running the numbers on tonight. confidence: medium', 'goal tonight: fewer deal-ins',
      'variance, be kind', 'reviewed last nights hands, found 3 mistakes', 'small sample, big feelings', 'pre-game checklist done',
      'tracking deal-in rate tonight, accountability', 'field looks a bit stronger than average', 'plan: play safe early, push late',
      'last week i was minus 2 standard deviations', 'hypothesis: honors early is better', 'ok who else keeps a spreadsheet',
      'expected value of tonight: positive (hopefully)', 'warming up with a few practice hands', 'counting tiles in my head already',
      'calibrating my risk for tonight', 'regression to the mean is coming for me, the good kind',
    ],
    during: [
      'that was a 4-out wait, statistically fine', 'deal-in rate going the wrong way', 'ok variance wins that one',
      '{other} played that perfectly', 'expected value says keep going', 'tracking my discards, they are bad',
      'probability of that: low. happened anyway', 'that fold saved me points', 'correct play, wrong result',
      'three dead tiles, should have seen it', 'my efficiency this hand: zero', 'ok the math checks out on that win',
      'one-shanten for 9 turns, unreal', 'adjusting strategy mid-session', 'safe tile, safe tile, safe tile',
      'noting that {other} pushes hard late', 'good tile efficiency that round', 'that wait had 2 tiles left. got one',
    ],
    after: [
      'gg. sample size too small to complain', 'decent night, plus on points', 'gg {other}, solid reads', 'logging off, reviewing hands later',
      'final tally looks ok', 'deal-in rate: improved. barely', 'interesting data tonight', 'will post-mortem tomorrow',
      'gg all, efficient session', 'my model predicted worse, happy', 'saving tonights hands for review', 'variance owes me one',
    ],
  },
  foodie: {
    before: [
      'snacks ready 🥟', 'eating dinner then playing', 'who else is eating while they play', 'brought tea and dumplings, im set',
      'hi all, ramen break', 'baked cookies for tournament night', 'congee on the stove, ready soon', 'whats everyone eating tonight?',
      'egg tarts secured', 'made bao earlier, still warm', 'popcorn in the microwave', 'pineapple bun and milk tea, the combo',
      'chili oil on everything tonight', 'oolong steeping, 5 minutes', 'leftover noodles, no shame', 'just ordered hotpot delivery',
      'mango pudding for after', 'sesame balls, anyone?', 'i play better on a full stomach',
    ],
    during: [
      'dropped my noodles, worth it', 'that hand was chefs kiss', 'need a snack after that', 'spicy table tonight 🌶️',
      '{other} that was tasty', 'that hand was undercooked', 'stress eating cookies now', 'my tea went cold, worth it',
      'saucy play there', 'well seasoned hand', 'crumbs all over the keyboard', 'that loss needs dessert',
      'full house like a full plate', 'slurping noodles between turns', 'that was a dim sum spread of a hand',
      'my bao went cold waiting for that tile',
    ],
    after: [
      'gg, time for dessert', 'good games all 🍜', 'gg {other}, saving you a dumpling', 'kitchen calls, night all',
      'midnight snack time', 'gg, doing the dishes now', 'tomorrow im bringing better snacks', 'full and happy, gn',
      'that was a feast of a night', 'gg all, the congee was a good call', 'one more egg tart then bed', 'night all, tea time',
    ],
  },
  grinder: {
    before: [
      'anyone close to me on the board?', 'locked in', 'board looks close this week', 'tonight is a points night', 'focus mode on',
      'need a top 3 tonight', 'studied yesterdays losses, ready', 'no distractions tonight', 'one week left to climb',
      'every point counts this week', 'warmed up with 20 hands already', 'phone on silent, lets work', 'the board doesnt lie',
      'aiming for the top spot', 'chasing a 7th straight night', 'im here to win, not to chat (says the guy chatting)',
      'quick stretch, then go', 'last night was a fluke, back on track',
    ],
    during: [
      'back to back firsts 🔥', 'ok that hurt', 'need two more firsts', 'clean', '{other} is on a heater', 'dont let up',
      'climbing', 'one bad hand, shake it off', 'pressure on', 'thats how you close a hand', 'reset, refocus',
      'big points that round', 'cant afford another deal-in', 'grinding it out', 'momentum is mine now', 'stay sharp',
      '{other} is the one to beat tonight',
    ],
    after: [
      'gg. see you on the board', 'solid night', 'gg {other}, close one', 'resetting for tomorrow', 'moved up 2 spots',
      'not good enough, back tomorrow', 'points banked', 'consistent night, ill take it', 'tomorrow i close the gap',
      'gg, the grind continues', 'reviewing every hand tonight', 'top half, could be better',
    ],
  },
  newbie: {
    before: [
      'hi everyone, still learning, be nice lol', 'is it ok if im slow?', 'my first tournament week!', 'any tips for tonight?',
      'which tiles do i keep again', 'watched a tutorial at lunch', 'i have the scoring page open in another tab',
      'nervous but excited', 'hope i at least win one hand', 'is a pung three the same? just checking',
      'practised against the computer all day', 'goal tonight: dont deal in to a big hand', 'my friend said to try this',
      'how long does the tournament take?', 'do flowers count for points here?', 'still mixing up the winds lol',
      'ok i think im ready. maybe', 'learning from everyone here',
    ],
    during: [
      'wait how did they win with that', 'i think i finally get chows', 'ok i won a hand!!', 'sorry if i took long',
      '{other} how did you see that', 'learning so much tonight', 'oh no i think i misread my hand', 'is that a lot of faan?',
      'i almost had it!', 'didnt know you could do that', 'so many tiles to watch', 'ok this is getting fun',
      'that was a lucky draw for me', 'i see why people love this', 'keeping track of discards is hard',
      'note to self: dont throw dragons late',
    ],
    after: [
      'thank you all, that was fun', 'i got better i think!', 'gg everyone, you were all so nice', 'see you tomorrow, i will practise',
      'won 2 hands tonight!', 'learned a lot, thanks all', 'still confused about scoring but happy',
      'gg {other}, you taught me a lot', 'ill read the rules again tomorrow', 'that was less scary than i thought',
      'cant wait to try again', 'my first full tournament done!',
    ],
  },
  hype: {
    before: [
      'LETS GOOO 🎉', 'hi everyone!! good luck!!', 'its Nightly 7 time 🔥', 'who is ready??', 'good vibes only tonight',
      'the energy in here tonight!!', 'CANT WAIT', 'big night incoming 🚀', 'everyone gonna crush it tonight',
      'hyped for this one!!', 'my favourite time of day!!', 'hello hello hello 👋', 'who is bringing the big hands??',
      'lets make tonight legendary', 'pumped!!', 'countdown is ON ⏰', 'shoutout to everyone here early!!',
      'tonight feels special', 'warming up the cheering voice 📣',
    ],
    during: [
      'WHAT A HAND', 'ok that was insane', 'go {other} go!!', 'no way 😂', 'this table is wild', 'big hands tonight!!',
      'HUGE', 'the crowd goes wild 🙌', 'unreal play', 'love this energy', 'that was so close!!', 'what a comeback!!',
      'cannot believe that draw', 'on the edge of my seat', 'that pung tho!!', '{other} is unstoppable!!',
      'this is the best night', 'MASSIVE win',
    ],
    after: [
      'GG EVERYONE 🎉', 'what a night!!', 'love this chat', 'gg {other} you were amazing', 'same time tomorrow!!',
      'best tournament this week!!', 'still buzzing', 'thank you all for the fun 🙏', 'what a finish!!',
      'congrats to the winners 👏', 'cant wait for tomorrow!!', 'everyone played so well',
    ],
  },
  auntie: {
    before: [
      'good luck dears', 'hello everyone, nice to see you', 'tea is ready, lets play', 'hope everyone ate dinner', 'evening everyone, how lovely',
      'remember to stretch your back', 'my granddaughter showed me this site', 'so nice to see young people playing',
      'dont stay up too late tonight', 'brought my reading glasses', 'hello {other}, how was your day?',
      'i made soup for the family first', 'my mahjong group meets thursdays, practising tonight', 'drink water everyone',
      'such a lovely group here', 'the cat is on my lap, ready', 'wishing you all good tiles',
    ],
    during: [
      'oh my goodness', 'well done {other}', 'that was a lovely hand', 'never mind, next one', 'so close!',
      'careful with the dragons', 'oh dear, i dealt in', 'what a clever hand', 'patience, dears', 'goodness me',
      'my eyes missed that tile', 'very good, very good', 'oh that was naughty', 'slowly, no rush',
      'such good players tonight', 'i remember a hand like that from 1985',
    ],
    after: [
      'good night dears', 'thank you for the games', 'well played {other}', 'sleep well everyone', 'what a nice evening',
      'off to bed for me', 'see you tomorrow, dont be late', 'take care everyone', 'that was such fun',
      'proud of all of you', 'drink some warm milk before bed', 'bless you all',
    ],
  },
  lucky: {
    before: [
      'lucky socks on', 'the moon says big hands tonight', 'seven is my number tonight', 'feeling a big hand coming',
      'pulled a good card this morning', 'red shirt for luck', 'rubbed the jade bracelet 3 times', 'facing east tonight',
      'mercury is direct, good sign', 'found a coin on the street today', 'my fortune cookie said win',
      'sat in my lucky chair', 'the cat sneezed twice, good omen', 'lucky number 8 on my receipt',
      'horoscope says take risks tonight', 'not cutting my nails til after the event', 'incense lit, ready',
    ],
    during: [
      'the dice hate me', 'see, lucky socks work', 'not my wind tonight', '{other} who blessed your tiles',
      'ok luck is turning', 'switching seats in my head', 'knocked on wood', 'that was fate', 'the tiles are speaking to me',
      'bad omen that discard', 'touching my lucky charm', 'the universe owed me that one', 'unlucky 4 again',
      'stars aligned for that one',
    ],
    after: [
      'the socks did their job', 'gg, tomorrow is luckier', 'gg {other}, lucky night for you', 'stars werent aligned lol',
      'washing the lucky socks (maybe)', 'full moon next week, watch out', 'the charm worked halfway',
      'gn, sleeping facing east', 'tomorrow i wear the red shirt again', 'luck comes in waves', 'lucky number 7 comes back tomorrow', 'gn, charm under the pillow', 'the tiles will remember me',
    ],
  },
  minimal: {
    before: ['alright', 'hi', 'ready', 'yo', 'sup', 'here', 'evening', 'lets go', 'gl all', 'hey', 'ok', 'set', 'soon'],
    during: ['neat', 'oof', 'wow', 'close', 'ouch', 'sharp', 'damn', 'rip', 'big', 'ha', 'ugh', 'wp', 'whew', 'yikes'],
    after: ['gg', 'gn', 'gg all', 'night', 'later', 'ggs', 'wp all', 'cya', 'done', 'bye'],
  },
  chill: {
    before: [
      'evening all', 'hey all, good luck', 'just here for fun tonight', 'cozy night for mahjong', 'hi chat',
      'blanket, tea, tiles', 'long day, this is my wind-down', 'no pressure tonight, just vibes', 'rain outside, perfect',
      'nice to see the regulars', 'gonna play relaxed tonight', 'put on some lofi, ready', 'how is everyone doing?',
      'quiet evening, good game coming', 'took the dog out, now ready', 'hey {other}, good to see you',
      'chill night ahead', 'easy does it tonight', 'just finished dinner, settling in',
    ],
    during: [
      'nice one', 'ah well', 'that was fun', 'gg {other}', 'unlucky draw there', 'good table', 'smooth hand',
      'no worries, next', 'pretty hand', 'all good', 'happens', 'enjoying this table', 'well that went sideways',
      'calm and collected', 'ok that was neat', 'fun round', 'took my time with that one',
    ],
    after: [
      'gg all, cozy games', 'good games', 'night all', 'see yall tomorrow', 'relaxing night, thanks', 'good way to end the day',
      'gg, off to bed', 'thanks for the chill games', 'peaceful night', 'until tomorrow', 'that hit the spot',
      'nice playing with you {other}',
    ],
  },
};

// Lines any voice (except minimal) may use, so a busy night does not run a voice dry.
export const COMMON_LINES: Pools = {
  before: [
    'anyone else refreshing the countdown', 'first nightly in a while for me', 'good to be back', 'whats everyones goal tonight?',
    'hoping for a fair wall tonight', 'just made it in time', 'the lobby is filling up', 'who won last night?',
    'is it 7 yet', 'ok getting comfy', 'phone charged, laptop charged', 'did everyone see the weekly board?',
    'keeping it simple tonight', 'quick bathroom break before we start', 'got my notes ready', 'gonna try a new style tonight',
    'chat is lively tonight', 'counting down the minutes', 'hope the tables are friendly', 'feeling good about this one',
    'one more coffee and im ready', 'how many are in tonight?', 'nice turnout tonight', 'let the tiles fall where they may',
    'it was a long week, need this', 'who else is playing from their couch', 'fingers crossed for a good seat',
    'any favourite hands to go for?', 'here for the fun more than the points', 'this is my favourite part of the day',
    'kids are asleep, finally', 'played a few warm-up hands, feeling sharp', 'big field tonight', 'hello to the night owls',
    'just set up my second monitor for this', 'tea #2 of the evening', 'the countdown clock is hypnotic',
    'ready to get humbled again', 'last night taught me patience', 'saw some wild hands yesterday',
    'my cat keeps walking on the keyboard', 'excited to see some new names', 'hello from the west coast',
    'hello from across the pond, its late here', 'first time catching it live', 'who has the longest streak right now?',
    'dinner done, dishes not, priorities', 'anyone else play at the club too?', 'trying not to overthink tonight',
    'set my status to busy, lets go',
  ],
  during: [
    'that table was chaos', 'what a draw', 'so many pungs this round', 'that took forever, worth it',
    'didnt see that coming', 'the dragons are out tonight', 'i keep holding the wrong pair', 'my hand fell apart late',
    'ok that was a good hand', 'my seat is cursed', 'the winds are not with me', 'nobody wanted to discard there',
    'tense finish', 'so many self draws tonight', 'my waits keep dying', 'everyone is playing tight',
    'i chickened out and folded', 'that last tile was a gift', 'second place again', 'shuffled into a great hand',
    'missed a kong by one tile', 'one hand from the top', 'mid-table, doing ok', 'that discard came back to bite me',
    'stuck on two pairs forever', 'the tension at my table', 'big hands flying around', 'quietly having a good night',
    'i forgot what i was waiting on lol', 'a draw, everyone holding', 'went for the big hand, didnt work',
    'took the safe win', 'my opponents are sharp tonight', 'that hand needed every tile', 'wild round at table 2',
    'did anyone else get a terrible start', 'four flowers! finally', 'bamboo everywhere this hand', 'all circles, so close',
    'characters only, almost', 'how is everyone doing so far?', 'halfway there', 'pace picking up',
    'nervous last hand coming up', 'the bonus round is coming', 'ok concentrating now', 'lucky first draw',
    'that was a long hand', 'the honors were hiding all game', 'held a dragon pair too long',
  ],
  after: [
    'good night everyone', 'what a finish at the top', 'congrats to tonights winner', 'see you all tomorrow night',
    'fun night, thanks all', 'calling it a night', 'my best finish this week', 'bit of a rough one for me',
    'that last table was intense', 'already looking forward to tomorrow', 'thanks for the good chat',
    'off to rest my brain', 'i played way better than yesterday', 'top half finish, happy', 'need to work on my defence',
    'tonight was a good field', 'cant believe that final hand', 'gonna watch the replay', 'sleep time, tiles in my dreams',
    'thanks for the games, take care', 'nice playing with everyone', 'that was the most fun this week',
    'tomorrow i aim higher', 'good luck tomorrow everyone', 'phew, that was a marathon', 'see you on the board',
    'well that was a night', 'ok that was fun, bye', 'enjoyed every hand tonight', 'brain tired, heart happy',
    'logging off, good night', 'one more practice hand then bed', 'already checking tomorrows start time',
    'great chat tonight everyone', 'the winner earned it tonight',
  ],
};

// Answers to a real player. "Are you a ...?" gets a joke that neither admits it nor claims to be human.
export const REPLY_LINES: Record<ReplyKind, string[]> = {
  hi: [
    'hi {user}!', 'hey {user} 👋', 'welcome {user}', 'yo {user}', 'hello {user}, good luck tonight', 'evening {user}',
    'oh hey {user}', 'welcome in {user}', 'hi {user}, playing tonight?', 'heyy {user}', '{user}! hello', 'good to see you {user}',
    'hello hello {user}', 'sup {user}', 'hey {user}, grab a seat', 'hi {user}, the chat is fun tonight', 'hey there {user}',
    'welcome back {user}', 'hi {user}, nice to see you', 'hey {user}, you ready?', 'a wild {user} appears', 'evening {user}, gl later',
    'heya {user}', 'hi {user}, nice name', '{user} is here, now we can start',
  ],
  bot: [
    'lol if i were a machine id win more', 'my discards say otherwise 😂', 'a computer would not deal in that much',
    'ha, just here for the tiles', 'we are all just tiles in the wall {user}', 'my last hand would get any program fired',
    'i wish i was that consistent {user}', 'if only, then id know the wall', 'who needs to know, lets play {user}',
    'a calculator would have folded that hand {user}', 'i wish i had that kind of memory', 'the only thing automatic here is my tea refill',
    'ask my deal-in rate, it says no', 'that sounds like something a machine would ask {user} 🤔', 'just a tile enthusiast',
    'ha, nobody that programmed plays this badly', 'lol {user} the real question is who wins tonight',
    'everyone here is just trying to avoid dealing in', 'that is above my pay grade {user}', 'only on bad nights',
  ],
  gl: [
    'gl {user}!', 'good luck {user}', 'you too {user}', 'gl, see you at the table', 'thanks {user}, gl to you',
    'may your tiles be kind {user}', 'gl {user}, dont deal in to me lol', 'same to you {user}', 'luck to you too {user}',
    'thanks {user}! have fun', 'gl {user}, go get them', 'wishing you a big hand {user}', 'appreciate it {user}',
    'you got this {user}', 'right back at you {user}', 'gl hf {user}', 'thank you {user} 🙏', 'cheers {user}, gl',
    'gl {user}, save some points for us', 'and to you {user}!',
  ],
  question: [
    'good question {user}, i still mess that up', 'check the rules page, it explains it well', 'i think so? someone correct me',
    'honestly i learned by playing a lot', 'the guide on the play page helped me with that', 'not 100% sure {user}, try the rules page',
    'i asked the same thing last week lol', 'pretty sure yes, but double check', 'the practice tables are good for figuring that out',
    'depends on the hand i think', 'hmm good one {user}', 'i had to look that up too {user}', 'scoring took me ages to learn',
    'the learn page has a section on it', 'i just play and hope tbh', 'someone smarter than me will know',
    'i think the rules page covers that {user}', 'i was confused by that at first too', 'try it in a practice game {user}',
    'no idea {user} 😅',
  ],
  any: [
    'true', 'haha', 'same {user}', 'lol', 'fair', 'real', 'facts', 'agreed', 'so true {user}', 'lmao', 'mood', 'right?',
    'exactly', 'ha nice', 'big same', 'cant argue with that', 'you said it {user}', 'felt that', 'yep', 'oh for sure',
    'say it louder {user}', 'this ^', 'honestly yes', 'hahaha', 'love that {user}',
  ],
};
