// Titles people can wear next to their name. Most are earned; a custom one is
// always available so nobody is stuck with "Newbie".
export const TITLE_COLORS = {
  accent: 'Theme',
  rose: 'Rose',
  peach: 'Peach',
  gold: 'Gold',
  mint: 'Mint',
  sky: 'Sky',
  grape: 'Grape',
  ink: 'Ink',
};

export const TITLES = [
  { id: 'newbie', name: 'Newbie', desc: 'Joined Anarchytext', color: 'sky', test: () => true },
  { id: 'chatterbox', name: 'Chatterbox', desc: 'Share 10 posts', color: 'peach', test: (s) => s.posts >= 10, goal: (s) => [s.posts, 10] },
  { id: 'first_words', name: 'First Words', desc: 'Share your first post', color: 'mint', test: (s) => s.posts >= 1, goal: (s) => [s.posts, 1] },
  { id: 'storyteller', name: 'Storyteller', desc: 'Start 5 threads', color: 'grape', test: (s) => s.threads >= 5, goal: (s) => [s.threads, 5] },
  { id: 'crowd_favorite', name: 'Crowd Favorite', desc: 'Receive 25 likes', color: 'rose', test: (s) => s.likesReceived >= 25, goal: (s) => [s.likesReceived, 25] },
  { id: 'upvote_magnet', name: 'Upvote Magnet', desc: 'Get a thread into Best', color: 'gold', test: (s) => s.bestThreads >= 1, goal: (s) => [s.bestThreads, 1] },
  { id: 'night_owl', name: 'Night Owl', desc: 'Post between midnight and 5 AM', color: 'grape', test: (s) => s.nightPosts >= 1 },
  { id: 'club_hopper', name: 'Club Hopper', desc: 'Join 3 clubs', color: 'mint', test: (s) => s.clubs >= 3, goal: (s) => [s.clubs, 3] },
  { id: 'founder', name: 'Founder', desc: 'Create a club or a board', color: 'gold', test: (s) => s.founded >= 1 },
  { id: 'curator', name: 'Curator', desc: 'Bookmark 10 things', color: 'sky', test: (s) => s.bookmarks >= 10, goal: (s) => [s.bookmarks, 10] },
  { id: 'friendly', name: 'Friendly', desc: 'Follow 5 people', color: 'peach', test: (s) => s.following >= 5, goal: (s) => [s.following, 5] },
  { id: 'pollster', name: 'Pollster', desc: 'Run a poll', color: 'sky', test: (s) => s.polls >= 1 },
  { id: 'artist', name: 'Artist', desc: 'Start a thread in Fanart', color: 'rose', test: (s) => s.fanart >= 1 },
  { id: 'meme_lord', name: 'Meme Lord', desc: 'Start 3 threads in Meme', color: 'peach', test: (s) => s.memes >= 3, goal: (s) => [s.memes, 3] },
  { id: 'helpful', name: 'Helpful', desc: 'Leave 10 comments', color: 'mint', test: (s) => s.comments >= 10, goal: (s) => [s.comments, 10] },
  { id: 'popular', name: 'Popular', desc: 'Reach 10 followers', color: 'gold', test: (s) => s.followers >= 10, goal: (s) => [s.followers, 10] },
];

export const titleById = (id) => TITLES.find((t) => t.id === id);
