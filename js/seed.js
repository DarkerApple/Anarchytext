// Starter community so the app isn't empty on first visit. Everything here is
// regular data: it can be voted on, replied to, and reset from Settings.
import { HOUR, MIN, DAY, mulberry32 } from './utils.js';

export const SEED_VERSION = 5;

// Demo admin team (the first account you create in the demo becomes the Owner).
export const DEMO_ROLES = { u_official: 'elder', u_mochi: 'moderator' };

// Preset artwork for the demo boards and clubs (see assets/presets).
export const SEED_IMAGES = {
  b_lounge: 'preset:chat', b_games: 'preset:gamepad', b_art: 'preset:palette', b_study: 'preset:book', b_drama: 'preset:tv',
  cl_gamers: 'preset:leaf', cl_doodle: 'preset:brush', cl_owls: 'preset:moon', cl_cats: 'preset:cat',
  cl_lofi: 'preset:headphones', cl_bakery: 'preset:cake', cl_kdrama: 'preset:film',
};

const A = (bg, body, ears, eyes, mouth, blush = true, acc = 'none') => ({ type: 'gen', bg, body, ears, eyes, mouth, blush, acc });

const USERS = [
  ['u_official', 'anarchytext', 'Anarchytext', 'Official account. Updates, tips and the occasional bug confession.', '', 'anarchytext.app', A('#ffd6e0', '#ec5f93', 'none', 'happy', 'smile', true, 'star'), 0, { kind: 'custom', text: 'Official', color: 'accent' }, 1200],
  ['u_mochi', 'mochi', 'Mochi', 'professional napper, part-time doodler. commissions closed (for now)', 'Seoul', '', A('#ffe0f0', '#ffffff', 'bunny', 'sparkle', 'cat', true, 'bow'), 2, { kind: 'badge', id: 'artist' }, 840],
  ['u_haneul', 'haneul', '하늘', 'I take pictures of the sky. That\'s it. That\'s the account.', 'Busan', '', A('#cfe8ff', '#ffffff', 'none', 'happy', 'smile', true, 'none'), 4, { kind: 'custom', text: 'Cloud Spotter', color: 'sky' }, 310],
  ['u_pip', 'pixelpip', 'Pip', 'making a tiny farming game one pixel at a time. devlog every friday', '', 'pixelpip.dev', A('#dff3c4', '#a8e6cf', 'sprout', 'dot', 'smile', true, 'none'), 1, { kind: 'custom', text: 'Indie Dev', color: 'mint' }, 520],
  ['u_nori', 'nori_cat', 'Nori', 'my cat runs this account. I just type.', 'Incheon', '', A('#ffe6c7', '#4a4458', 'cat', 'sparkle', 'cat', false, 'none'), 5, { kind: 'badge', id: 'crowd_favorite' }, 460],
  ['u_sol', 'sol_lofi', 'Sol', 'lofi beats for late nights. new tape soon.', '', '', A('#e4dcff', '#c3b5ff', 'antenna', 'sleepy', 'smile', true, 'none'), 2, { kind: 'badge', id: 'night_owl' }, 230],
  ['u_jun', 'jun_studies', 'Jun', 'CS student. coffee → code. currently losing to linked lists.', 'Suwon', '', A('#d4f5e9', '#ffcf9f', 'bear', 'dot', 'flat', true, 'glasses'), 6, { kind: 'custom', text: 'Exam Survivor', color: 'peach' }, 150],
  ['u_bean', 'bean', 'Bean', 'sourdough enjoyer. I will tell you about my starter.', '', '', A('#f3e1d3', '#d9b38c', 'bear', 'happy', 'tongue', true, 'none'), 3, { kind: 'custom', text: 'Head Baker', color: 'gold' }, 190],
  ['u_yuzu', 'yuzu', 'Yuzu', 'K-drama marathoner. no spoilers without a warning please', '', '', A('#fff1b3', '#ffe07d', 'cat', 'happy', 'o', true, 'flower'), 7, { kind: 'badge', id: 'storyteller' }, 380],
  ['u_ollie', 'ollie', 'Ollie', 'memes, mostly. sometimes thoughts.', '', '', A('#c9f0f5', '#9fd3ff', 'none', 'wink', 'tongue', false, 'none'), 8, { kind: 'badge', id: 'meme_lord' }, 610],
  ['u_luna', 'luna', 'Luna', 'night owl · astrophotography · tea', 'Jeju', '', A('#2f2c3a', '#c7c7cf', 'bunny', 'sleepy', 'smile', true, 'star'), 5, { kind: 'badge', id: 'night_owl' }, 420],
  ['u_dalgom', 'dalgom', '달곰', '달달한 거 좋아하는 곰. 디저트 맛집 기록용', 'Seoul', '', A('#ffe6c7', '#8c7a6b', 'bear', 'dot', 'smile', true, 'none'), 9, { kind: 'custom', text: '디저트 탐험가', color: 'peach' }, 270],
  ['u_kai', 'kai', 'Kai', 'speedrunner (bad at it). retro handhelds. will talk about save states', '', '', A('#e9e7ef', '#ffb3c7', 'antenna', 'dot', 'o', false, 'glasses'), 10, { kind: 'custom', text: 'Any% Enjoyer', color: 'ink' }, 140],
];

const IMG = {
  seed_sky: { src: 'assets/seed/sky.svg', w: 1200, h: 800 },
  seed_farm: { src: 'assets/seed/farm.svg', w: 1200, h: 900 },
  seed_cat: { src: 'assets/seed/cat.svg', w: 1000, h: 1000 },
  seed_bread: { src: 'assets/seed/bread.svg', w: 1200, h: 900 },
  seed_moon: { src: 'assets/seed/moon.svg', w: 1200, h: 800 },
  seed_desk: { src: 'assets/seed/desk.svg', w: 1200, h: 900 },
  seed_doodle: { src: 'assets/seed/doodle.svg', w: 1000, h: 1000 },
  seed_cake: { src: 'assets/seed/cake.svg', w: 1000, h: 1000 },
};

// [id, author, hoursAgo, text, media[], baseLikes, baseReposts, views, extra]
const POSTS = [
  ['p01', 'u_official', 70, 'Welcome to Anarchytext! Posts live here on Home, longer discussions live in Threads, and Clubs are where your people hang out. Make it yours in Settings → Appearance. #anarchytext', [], 412, 88, 9800, {}],
  ['p02', 'u_haneul', 1.2, 'the sky did a thing again this evening. no filter, I promise #sky', ['seed_sky'], 128, 14, 2210, {}],
  ['p03', 'u_pip', 3, 'devlog #14: crops finally grow in real time instead of all at once at midnight. it took 3 days to find a single "<" that should have been "<=". #indiedev #gamedev', ['seed_farm'], 96, 21, 1840, { clubId: 'cl_gamers' }],
  ['p04', 'u_nori', 5, 'she has chosen the keyboard as her bed. I have chosen to work from my phone. this is my life now', ['seed_cat'], 342, 40, 5120, { clubId: 'cl_cats' }],
  ['p05', 'u_bean', 8, 'day 41 of keeping my sourdough starter alive. his name is Gerald and he is thriving #baking', ['seed_bread'], 77, 6, 990, { clubId: 'cl_bakery' }],
  ['p06', 'u_luna', 26, 'caught the moon right as it cleared the hills. 2am well spent #astrophotography', ['seed_moon'], 154, 19, 2600, { clubId: 'cl_owls' }],
  ['p07', 'u_jun', 2, 'me: I\'ll study for 3 hours straight\nalso me after 20 min: researching the history of the stapler', [], 211, 35, 3300, {}],
  ['p08', 'u_ollie', 0.6, 'every group project has one person who says "I\'ll make the slides" and then the slides are just the word "Introduction"', [], 188, 44, 2900, {}],
  ['p09', 'u_yuzu', 11, 'just finished the finale and I need someone to talk to (no spoilers in replies please, use the Drama Night board!) #kdrama', [], 66, 3, 870, { clubId: 'cl_kdrama' }],
  ['p10', 'u_mochi', 4, 'quick doodle before bed. he is called Pudding and he is not allowed to have coffee #doodle', ['seed_doodle'], 265, 51, 4100, { clubId: 'cl_doodle' }],
  ['p11', 'u_dalgom', 6, '성수동 새로 생긴 케이크집 다녀왔어요. 딸기 쇼트케이크 진짜 맛있음… 크림이 안 느끼해서 한 판 다 먹을 뻔 #디저트', ['seed_cake'], 93, 9, 1500, {}],
  ['p12', 'u_sol', 13, 'new tape is 80% done. it has rain sounds, a cat purring (credit: Nori\'s cat), and one very sad piano #lofi', [], 58, 7, 640, { clubId: 'cl_lofi' }],
  ['p13', 'u_kai', 9, 'PB in my first speedrun today. it was 4 seconds faster than my previous run and 40 minutes slower than the world record. growth!', [], 47, 2, 520, {}],
  ['p14', 'u_official', 30, 'Tip: tap the Home tab while you\'re already on Home to jump back to the top. Tap it again at the top to refresh. Pull down on mobile works too.', [], 201, 33, 4100, {}],
  ['p15', 'u_haneul', 20, '오늘 구름 진짜 솜사탕 같았어요. 사진은 못 찍었지만 마음속에 저장함', [], 41, 1, 430, {}],
  ['p16', 'u_jun', 15, 'study session with the Lo-fi & Study club tonight at 9. bring snacks (virtually) #study', ['seed_desk'], 39, 8, 610, { clubId: 'cl_lofi' }],
  ['p17', 'u_ollie', 18, 'my plants are thriving because I forgot they exist. lesson learned: neglect is a love language', [], 134, 18, 2100, {}],
  ['p18', 'u_mochi', 28, 'reminder that your art doesn\'t have to be good to be worth making. doodle the weird little guy. #doodle', [], 312, 97, 5400, {}],
  ['p19', 'u_pip', 34, 'what\'s the coziest game you\'ve ever played? looking for inspiration (and an excuse to "research")', [], 52, 4, 900, { clubId: 'cl_gamers' }],
  ['p20', 'u_bean', 40, 'hot take: the best part of bread is the crust and I won\'t be taking questions', [], 63, 5, 760, {}],
  ['p21', 'u_luna', 45, 'tea of the night: roasted barley. tastes like a warm blanket', [], 29, 0, 300, {}],
  ['p22', 'u_nori', 50, 'cat update: she knocked a pen off the desk, looked me in the eyes, and knocked off a second pen. this was a message', [], 220, 30, 3600, {}],
  ['p23', 'u_yuzu', 55, 'drama rec for people who like slow-burn found family: start with episode 2 if episode 1 doesn\'t hook you #kdrama', [], 48, 6, 700, {}],
  ['p24', 'u_kai', 60, 'retro handheld collection is now at 6. my partner says "that\'s enough". my partner is correct. anyway here\'s what I\'m looking at next', [], 22, 0, 260, { clubId: 'cl_gamers' }],
  ['p25', 'u_dalgom', 64, '오늘의 디저트: 흑임자 마들렌. 고소함 MAX', [], 35, 1, 410, { clubId: 'cl_bakery' }],
  ['p26', 'u_sol', 0.3, 'it\'s raining here. perfect weather to finish the last track', [], 12, 0, 80, {}],
  ['p27', 'u_official', 2.5, 'Quick poll for the community!', [], 140, 12, 3100, { poll: true }],
];

// Replies: [id, author, replyTo, hoursAgo, text, baseLikes]
const REPLIES = [
  ['r01', 'u_mochi', 'p02', 1.0, 'this looks like a painting!! saving it as a reference if that\'s okay', 12],
  ['r02', 'u_haneul', 'r01', 0.9, '@mochi of course! tag me if you draw it', 6],
  ['r03', 'u_luna', 'p02', 0.8, 'the pink near the horizon is unreal', 4],
  ['r04', 'u_kai', 'p03', 2.6, 'the classic off-by-one boss fight. congrats on beating it', 9],
  ['r05', 'u_jun', 'p03', 2.2, 'this is the most relatable thing I\'ve read all week', 5],
  ['r06', 'u_ollie', 'p04', 4.5, 'she\'s not on the keyboard, she IS the keyboard now', 31],
  ['r07', 'u_sol', 'p04', 4.0, 'tell her the purr track is coming along nicely', 8],
  ['r08', 'u_bean', 'p07', 1.5, 'the stapler was invented before the paperclip and I\'ve been thinking about that ever since', 18],
  ['r09', 'u_pip', 'p19', 33, 'currently: a game where you run a tiny tea shop for forest animals', 6],
  ['r10', 'u_kai', 'p19', 32, 'anything where fishing is optional but somehow the main thing you do', 9],
  ['r11', 'u_yuzu', 'p10', 3.5, 'protect Pudding at all costs', 14],
  ['r12', 'u_dalgom', 'p05', 7, 'Gerald 화이팅…! 빵 나오면 사진 꼭 보여주세요', 3],
  ['r13', 'u_nori', 'p08', 0.4, 'the slides also have a 3-second transition between every bullet point', 11],
  ['r14', 'u_luna', 'p06', 25, '@haneul you\'d love the sky up here', 2],
];

const CLUBS = [
  ['cl_gamers', 'cozy-gamers', 'Cozy Gamers', 'Farming sims, puzzle games, and anything with a cat you can pet. Zero competitive pressure.', '🍄', '#c9e8c9', 'u_pip', 'Be kind. Spoilers go in a content warning. Share your cozy finds!', 210],
  ['cl_doodle', 'doodle-club', 'Doodle Club', 'Daily doodles, sketchbook pages and art support. Every skill level welcome.', '✏️', '#ffd6e7', 'u_mochi', 'Credit artists. Constructive feedback only when asked.', 340],
  ['cl_owls', 'night-owls', 'Night Owls', 'For the people who do their best thinking after midnight.', '🦉', '#cfd3ff', 'u_luna', 'Go to sleep eventually. We mean it.', 150],
  ['cl_cats', 'cat-society', 'Cat Appreciation Society', 'Cat pictures, cat stories, cat facts. Dogs may observe respectfully.', '🐈', '#ffe6c7', 'u_nori', 'All cats are good cats.', 480],
  ['cl_lofi', 'lofi-study', 'Lo-fi & Study', 'Study together, share playlists, and keep each other accountable.', '🎧', '#d4f0f7', 'u_sol', 'Post your goals for the session and check back in after.', 190],
  ['cl_bakery', 'bakery', 'Bakery Squad', 'Bread, pastry, dessert hunting. 빵 좋아하는 사람 모여라.', '🥐', '#f7e3c7', 'u_bean', 'Recipes welcome. Store-bought counts too.', 120],
  ['cl_kdrama', 'drama-club', 'Drama Watch Party', 'Weekly watch-alongs and recommendations. K-dramas, anime and more.', '🍿', '#ffd8d1', 'u_yuzu', 'Use spoiler warnings. Be nice about other people\'s favorites.', 260],
];

const CLUB_MEMBERS = {
  cl_gamers: ['u_pip', 'u_kai', 'u_ollie', 'u_jun', 'u_mochi'],
  cl_doodle: ['u_mochi', 'u_haneul', 'u_yuzu', 'u_luna'],
  cl_owls: ['u_luna', 'u_sol', 'u_jun', 'u_kai'],
  cl_cats: ['u_nori', 'u_mochi', 'u_ollie', 'u_bean', 'u_dalgom'],
  cl_lofi: ['u_sol', 'u_jun', 'u_luna'],
  cl_bakery: ['u_bean', 'u_dalgom', 'u_nori'],
  cl_kdrama: ['u_yuzu', 'u_dalgom', 'u_haneul'],
};

const BOARDS = [
  ['b_lounge', 'lounge', 'Lounge', 'Talk about anything. Be kind, tag NSFW, have fun.', '🛋️', '#ffc7d9', 'u_official', [], 1500, 40],
  ['b_games', 'games', 'Game Gallery', 'Indie gems, big releases, speedruns and LFG.', '🎮', '#c7d2ff', 'u_pip', ['Indie', 'Review', 'LFG'], 890, 30],
  ['b_art', 'doodles', 'Fanart & Doodles', 'Share art, WIPs and references. Always credit artists!', '🎨', '#f3c7ff', 'u_mochi', ['WIP', 'Tutorial'], 720, 60],
  ['b_study', 'study', 'Study Café', 'Study logs, exam panic, and genuinely helpful tips.', '📚', '#c9f0e4', 'u_jun', ['Exam', 'Tips'], 430, 30],
  ['b_drama', 'dramas', 'Drama Night', 'K-dramas, anime and shows. Mark your spoilers!', '📺', '#ffe0b3', 'u_yuzu', ['Spoiler', 'Recs'], 610, 40],
];

// [board, author, hoursAgo, category, title, body, tags, up, down, views, media, comments[[author, hoursAfter, text, up, replies?]]]
const THREADS = [
  ['b_lounge', 'u_official', 72, 'Chatting', 'Lounge rules & how categories work (read me)', 'Hi everyone! A few quick notes so the Lounge stays comfy:\n\n1. Pick a category for your thread. If none fit, you can create a new one right from the write screen.\n2. Anything not safe for work goes under NSFW. Those threads are blurred by default for people who haven\'t opted in.\n3. Upvote what you\'d like more people to see. Threads with 10+ upvotes show up in Best.\n4. Add tags so people can find your thread later.\n\nThat\'s it. Have fun!', ['rules', 'welcome'], 88, 1, 4200, [], [['u_mochi', 1, 'Love the category idea, thank you!', 12], ['u_ollie', 2, 'can I make a category called "Unhinged"', 30, [['u_official', 2.5, '@ollie if the board manager allows it, yes 😅', 18]]]], true],
  ['b_lounge', 'u_ollie', 1.5, 'Meme', 'Describe your week using only a kitchen appliance', 'mine is a toaster that only toasts one side. you know the one.', ['meme', 'weekly'], 46, 2, 820, [], [['u_bean', 0.2, 'a fridge that hums slightly too loudly at 3am', 14], ['u_jun', 0.4, 'microwave that beeps 5 times when it\'s done and once more 2 minutes later to remind you', 21], ['u_luna', 0.6, 'kettle. constantly about to boil', 9], ['u_kai', 0.8, 'blender with the lid not fully on', 17]]],
  ['b_lounge', 'u_jun', 4, 'Question', 'How do you stay motivated when nobody is checking on you?', 'Working on a personal project and I keep losing steam after a week. Any tricks that actually work for you?', ['motivation', 'productivity'], 22, 0, 410, [], [['u_pip', 0.5, 'Public devlogs. Knowing people expect an update every Friday keeps me honest.', 11], ['u_sol', 1, 'tiny goals. "open the project file" counts as a win some days', 15, [['u_jun', 1.4, '@sol_lofi okay this one is going on a sticky note', 4]]]]],
  ['b_lounge', 'u_dalgom', 9, 'Chatting', '요즘 빠져있는 간식 공유해요', '저는 요즘 군고구마 말랭이에 빠졌어요. 다들 뭐 드세요?', ['간식', 'snack'], 19, 0, 360, [], [['u_bean', 1, '버터 바른 바게트… 사실 매일 먹음', 6], ['u_yuzu', 2, '귤! 겨울엔 귤이죠', 8]]],
  ['b_lounge', 'u_luna', 20, 'SFW', 'Post a photo of your view right now (no faces)', 'Mine is a dark window and a very sleepy cat reflection. Your turn!', ['photos', 'cozy'], 31, 0, 690, ['seed_moon'], [['u_haneul', 2, 'clouds. always clouds.', 7]]],
  ['b_lounge', 'u_kai', 30, 'NSFW', 'Horror game jumpscare tier list (spoilers + loud noises)', 'Marked NSFW because some of the clips I link describe pretty graphic stuff. Ranking the jumpscares that actually got me, from mild to "I threw my controller".', ['horror', 'tierlist'], 14, 3, 380, [], [['u_ollie', 3, 'the one in the vents is S tier, I will not elaborate', 5]]],
  ['b_lounge', 'u_nori', 40, 'Fanart', 'My cat but as every character class', 'Warrior (attacks feet), Mage (makes food disappear), Rogue (steals hair ties), Healer (sits on you when you\'re sad).', ['cats', 'rpg'], 57, 1, 1300, ['seed_cat'], [['u_mochi', 1, 'Healer class is the most accurate thing I\'ve ever read', 20]]],
  ['b_lounge', 'u_yuzu', 52, 'Question', 'Is it weird to rewatch a show right after finishing it?', 'Asking for a friend (me). I just finished and want to start again immediately.', ['tv'], 9, 1, 210, [], [['u_dalgom', 4, '전혀요! 두 번째 볼 때 보이는 게 더 많아요', 5]]],

  ['b_games', 'u_pip', 6, 'Indie', '[Devlog] I added weather to my farming game and now it never stops raining', 'Turns out "rain chance 0.3" and "rain chance 30" are very different numbers. Screens attached. Fix incoming, but honestly the crops have never looked happier.', ['devlog', 'indiedev', 'bugs'], 64, 0, 1500, ['seed_farm'], [['u_kai', 1, 'feature, not a bug. call it "monsoon mode"', 22], ['u_ollie', 2, 'the crops: finally, hydration', 13]]],
  ['b_games', 'u_kai', 12, 'Game', 'Best retro handheld under $100 in 2026?', 'Mostly want to play GBA and PS1 era stuff. Screen quality matters more to me than battery.', ['retro', 'handheld'], 17, 0, 520, [], [['u_pip', 1, 'look for one with a 4:3 screen, it makes a huge difference for PS1', 8]]],
  ['b_games', 'u_ollie', 22, 'Meme', 'Games that are "cozy" until the final boss', 'You plant turnips for 40 hours and then you have to fight a god. Name more.', ['meme', 'cozy'], 39, 1, 900, [], [['u_jun', 2, 'every farming game where the town has a secret cult', 11]]],
  ['b_games', 'u_jun', 36, 'LFG', 'Looking for a co-op partner for a puzzle game (KST evenings)', 'Chill vibes, okay with failing a lot. DM-free: just reply here and we\'ll figure it out.', ['coop', 'lfg'], 6, 0, 160, [], []],
  ['b_games', 'u_pip', 48, 'Review', 'Review: a tiny lighthouse puzzle game that made me cry a little', 'No spoilers. 4 hours long, gorgeous sound design, one puzzle in the middle that is genuinely brilliant. 9/10, would light the lighthouse again.', ['review', 'puzzle'], 28, 0, 640, [], [['u_luna', 5, 'adding this to my list right now', 4]]],

  ['b_art', 'u_mochi', 3, 'Fanart', 'Pudding redraw: 2024 vs now', 'Same little guy, two years apart. Keep drawing, it really does get better!', ['redraw', 'progress'], 104, 0, 2400, ['seed_doodle'], [['u_yuzu', 0.5, 'the line confidence!! huge glow up', 19], ['u_haneul', 1, 'okay this is motivating me to pick up a pencil again', 12]]],
  ['b_art', 'u_haneul', 10, 'WIP', 'Painting clouds is harder than photographing them', 'WIP of a gouache cloud study. The edges keep turning into mud. Tips welcome!', ['gouache', 'wip'], 21, 0, 380, ['seed_sky'], [['u_mochi', 2, 'try wetting the paper first for the soft edges, then hard edges last when it\'s dry', 15]]],
  ['b_art', 'u_mochi', 44, 'Tutorial', 'How I draw cute eyes in 4 steps', '1. Big oval, slightly squished at the top.\n2. Two highlight circles: one big, one tiny.\n3. A soft gradient at the bottom of the iris.\n4. Delete half of what you drew. Cute is simple!', ['tutorial', 'eyes'], 76, 0, 1900, [], [['u_nori', 3, 'step 4 is life advice', 25]]],

  ['b_study', 'u_jun', 1, 'Exam', 'Data structures final in 3 days. Who else is suffering?', 'Trees I understand. Graphs I can survive. Heaps are personally attacking me.', ['exam', 'cs'], 12, 0, 230, [], [['u_kai', 0.2, 'draw them. every single time. heaps make sense on paper', 4]]],
  ['b_study', 'u_sol', 8, 'Tips', 'Pomodoro but make it music: 25 min = 8 songs', 'I build a playlist that is almost exactly 25 minutes long. When the music stops, I take a break. No timer staring.', ['pomodoro', 'music'], 33, 0, 700, ['seed_desk'], [['u_jun', 1, 'stealing this immediately', 6]]],
  ['b_study', 'u_luna', 27, 'Chatting', 'Late-night study check-in thread', 'Drop what you\'re working on and when you\'re going to sleep. I\'ll hold you to it.', ['checkin'], 15, 0, 300, [], [['u_jun', 1, 'networking homework, bed by 1', 3], ['u_kai', 2, 'reading about compilers, bed by 2 (lie)', 7]]],

  ['b_drama', 'u_yuzu', 5, 'Recs', 'Comfort dramas for when you\'re sick in bed', 'Low stakes, warm characters, food scenes preferred. I\'ll start: anything set in a small seaside village.', ['comfort', 'recs'], 41, 0, 880, [], [['u_dalgom', 1, '요리 나오는 드라마 최고… 배고파지는 게 단점', 9], ['u_haneul', 2, 'the one with the bakery and the grumpy owner, you know the one', 6]]],
  ['b_drama', 'u_dalgom', 16, 'Spoiler', '[Spoiler] Finale discussion — what did you think of the ending?', 'Spoilers below obviously. I loved it but I understand why people are split.', ['finale', 'spoilers'], 26, 4, 960, [], [['u_yuzu', 1, 'the airport scene destroyed me', 11]]],
];

export function buildSeed(now) {
  const rnd = mulberry32(42);
  const db = {
    seedVersion: SEED_VERSION, createdAt: now, userCreated: false,
    users: {}, posts: {}, boards: {}, threads: {}, comments: {}, clubs: {}, notifications: [], demoQueue: [],
    seedMedia: IMG,
  };

  USERS.forEach(([id, handle, name, bio, location, website, avatar, bannerIdx, title, baseFollowers], i) => {
    db.users[id] = {
      id, handle, name, bio, location, website, pronouns: '', avatar, banner: { type: 'grad', value: bannerIdx },
      accent: null, title, featuredClub: null, createdAt: now - (120 + i * 9) * DAY, demo: true, verified: id === 'u_official', role: DEMO_ROLES[id] || null,
      following: {}, bookmarks: [], muted: [], blocked: [], mutedWords: [], hidden: [], pinnedPost: null, unlocked: {},
      baseFollowers, prefs: {},
    };
  });
  db.users.u_official.pinnedPost = 'p01';

  const ids = Object.keys(db.users);
  for (const id of ids) {
    for (const other of ids) {
      if (other !== id && (other === 'u_official' || rnd() < 0.42)) db.users[id].following[other] = now - Math.floor(rnd() * 30) * DAY;
    }
  }

  POSTS.forEach(([id, authorId, hrs, text, media, likes, reposts, views, extra]) => {
    const createdAt = now - hrs * HOUR;
    const p = {
      id, authorId, text, media, createdAt, editedAt: null, replyTo: null, rootId: null, quoteOf: null,
      clubId: extra.clubId || null, sensitive: false, likes: {}, reposts: {}, baseLikes: likes, baseReposts: reposts, views, poll: null,
    };
    if (extra.poll) {
      p.text = 'Quick poll: what\'s your late-night snack of choice?';
      p.poll = {
        options: [
          { text: 'Instant ramen', votes: [], base: 142 },
          { text: 'Fruit (I am healthy)', votes: [], base: 58 },
          { text: 'Something sweet', votes: [], base: 97 },
          { text: 'I sleep at night', votes: [], base: 21 },
        ],
        endsAt: now + 2 * DAY,
      };
    }
    // a few demo users liked/reposted so counts feel natural on hover lists
    for (const u of ids) if (u !== authorId && rnd() < 0.3) p.likes[u] = createdAt + Math.floor(rnd() * HOUR);
    for (const u of ids) if (u !== authorId && rnd() < 0.08) p.reposts[u] = createdAt + Math.floor(rnd() * 2 * HOUR);
    p.baseLikes = Math.max(0, likes - Object.keys(p.likes).length);
    p.baseReposts = Math.max(0, reposts - Object.keys(p.reposts).length);
    db.posts[id] = p;
  });

  REPLIES.forEach(([id, authorId, replyTo, hrs, text, likes]) => {
    const parent = db.posts[replyTo];
    db.posts[id] = {
      id, authorId, text, media: [], createdAt: now - hrs * HOUR, editedAt: null, replyTo, rootId: parent.rootId || parent.id,
      quoteOf: null, clubId: parent.clubId, sensitive: false, likes: {}, reposts: {}, baseLikes: likes, baseReposts: 0, views: likes * 9 + 20, poll: null,
    };
  });
  // a quote post
  db.posts.q01 = {
    id: 'q01', authorId: 'u_luna', text: 'this is exactly what my doodles look like at 3am, and I mean that as a compliment', media: [],
    createdAt: now - 3.2 * HOUR, editedAt: null, replyTo: null, rootId: null, quoteOf: 'p10', clubId: null, sensitive: false,
    likes: {}, reposts: {}, baseLikes: 37, baseReposts: 2, views: 600, poll: null,
  };

  CLUBS.forEach(([id, slug, name, description, icon, color, ownerId, rules, baseMembers], i) => {
    const members = {};
    for (const m of CLUB_MEMBERS[id]) members[m] = now - Math.floor(rnd() * 60) * DAY;
    db.clubs[id] = { id, slug, name, description, icon, image: SEED_IMAGES[id] || null, color, ownerId, rules, members, baseMembers, createdAt: now - (90 - i * 5) * DAY };
  });
  for (const [cid, members] of Object.entries(CLUB_MEMBERS)) {
    for (const m of members) if (!db.users[m].featuredClub && db.clubs[cid].ownerId === m) db.users[m].featuredClub = cid;
  }

  const DEFAULT = ['SFW', 'NSFW', 'Game', 'Meme', 'Fanart', 'Chatting', 'Question'];
  const CAT_COLORS = { SFW: '#5fbf7f', NSFW: '#ef5f7e', Game: '#7f8cf0', Meme: '#f2a33c', Fanart: '#c784e0', Chatting: '#55b6e6', Question: '#e0a92e' };
  const EXTRA_COLORS = ['#f08a5d', '#26b4c9', '#9aa5b1', '#b55fd6'];
  BOARDS.forEach(([id, slug, name, description, icon, color, ownerId, extraCats, baseSubscribers, bestThreshold], i) => {
    const categories = [...DEFAULT, ...extraCats].map((n, j) => ({ id: `${id}_c${j}`, name: n, color: CAT_COLORS[n] || EXTRA_COLORS[j % EXTRA_COLORS.length] }));
    const subscribers = {};
    for (const u of ids) if (rnd() < 0.4 || u === ownerId) subscribers[u] = now - Math.floor(rnd() * 40) * DAY;
    db.boards[id] = {
      id, slug, name, description, icon, image: SEED_IMAGES[id] || null, color, ownerId, categories, allowUserCategories: true, bestThreshold,
      createdAt: now - (100 - i * 7) * DAY, subscribers, baseSubscribers, nextNo: 1,
    };
  });

  // Older filler numbering so boards look lived in (thread #s don't start at 1).
  const startNo = { b_lounge: 1204, b_games: 388, b_art: 251, b_study: 97, b_drama: 173 };
  const sorted = THREADS.map((t, i) => ({ t, i })).sort((a, b) => b.t[2] - a.t[2]);
  let k = 0;
  for (const { t, i } of sorted) {
    const [boardId, authorId, hrs, catName, title, body, tags, up, down, views, media, comments, notice] = t;
    const board = db.boards[boardId];
    const id = 't' + String(i + 1).padStart(2, '0');
    const createdAt = now - hrs * HOUR;
    const no = startNo[boardId]++;
    const cat = board.categories.find((c) => c.name === catName) || board.categories[0];
    const votes = {};
    for (const u of ids) if (u !== authorId && rnd() < 0.25) votes[u] = 1;
    const realUp = Object.keys(votes).length;
    db.threads[id] = {
      id, boardId, no, authorId, title, body, media, categoryId: cat.id, tags, nsfw: catName === 'NSFW',
      createdAt, editedAt: null, views, votes, baseUp: Math.max(0, up - realUp), baseDown: down, notice: !!notice,
    };
    for (const [ca, after, text, cup, replies] of comments) {
      const cid = 'k' + String(++k).padStart(3, '0');
      db.comments[cid] = { id: cid, threadId: id, parentId: null, authorId: ca, body: text, createdAt: createdAt + after * HOUR * 0.9, votes: {}, baseUp: cup, baseDown: 0 };
      for (const [ra, rafter, rtext, rup] of replies || []) {
        const rid = 'k' + String(++k).padStart(3, '0');
        db.comments[rid] = { id: rid, threadId: id, parentId: cid, authorId: ra, body: rtext, createdAt: createdAt + rafter * HOUR * 0.9, votes: {}, baseUp: rup, baseDown: 0 };
      }
    }
  }
  for (const b of Object.values(db.boards)) b.nextNo = startNo[b.id];
  // keep comment timestamps in the past
  for (const c of Object.values(db.comments)) if (c.createdAt > now - MIN) c.createdAt = now - 2 * MIN;
  return db;
}
