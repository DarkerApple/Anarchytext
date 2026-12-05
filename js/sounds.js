// Soundboard sounds for voice calls: meme sounds (free CC0 recordings from
// OpenGameArt, in assets/sounds; see CREDITS.txt there), a few made right
// in the browser, and Korean reactions spoken by each listener's own
// device (its built-in Korean voice), so they need no sound files at all.
// Anyone in a call can play one for everyone.
export const SOUNDS = [
  { id: 'bruh', emoji: '🗿', name: 'Bruh', file: 'bruh' },
  { id: 'auyeah', emoji: '😎', name: 'Au yeah', file: 'au-yeah' },
  { id: 'laugh', emoji: '😂', name: 'Laugh', file: 'laugh' },
  { id: 'boom', emoji: '💥', name: 'Boom', file: 'boom' },
  { id: 'airhorn', emoji: '📯', name: 'Airhorn' },
  { id: 'rimshot', emoji: '🥁', name: 'Ba-dum-tss' },
  { id: 'trombone', emoji: '🎺', name: 'Sad trombone' },
  { id: 'boing', emoji: '🤸', name: 'Boing', file: 'boing' },
  { id: 'gong', emoji: '🔔', name: 'Gong', file: 'gong' },
  { id: 'splash', emoji: '💦', name: 'Splash', file: 'splash' },
  { id: 'flush', emoji: '🚽', name: 'Flush', file: 'flush' },
  { id: 'crickets', emoji: '🦗', name: 'Crickets' },
  { id: 'applause', emoji: '👏', name: 'Applause' },
  { id: 'tada', emoji: '🎉', name: 'Ta-da' },
  // 한국어: said by the device's Korean voice (rate and pitch give each its mood).
  { id: 'ko-daebak', set: 'ko', emoji: '🤯', name: '대박', say: '대박!', rate: 1.05, pitch: 1.2 },
  { id: 'ko-heol', set: 'ko', emoji: '😱', name: '헐', say: '헐.', rate: 0.8, pitch: 0.9 },
  { id: 'ko-aigoo', set: 'ko', emoji: '😩', name: '아이고', say: '아이고~', rate: 0.75, pitch: 0.8 },
  { id: 'ko-kkk', set: 'ko', emoji: '🤭', name: '크크크', say: '크크크크크', rate: 1.3, pitch: 1.3 },
  { id: 'ko-oye', set: 'ko', emoji: '🙌', name: '오예', say: '오예!', rate: 1.1, pitch: 1.35 },
  { id: 'ko-fighting', set: 'ko', emoji: '💪', name: '화이팅', say: '화이팅!', rate: 1.05, pitch: 1.25 },
  { id: 'ko-jinjja', set: 'ko', emoji: '🤨', name: '진짜?', say: '진짜?', rate: 0.95, pitch: 1.15 },
  { id: 'ko-michyeotda', set: 'ko', emoji: '🔥', name: '미쳤다', say: '미쳤다!', rate: 1.0, pitch: 1.1 },
  { id: 'ko-eotteokae', set: 'ko', emoji: '😭', name: '어떡해', say: '어떡해!', rate: 0.95, pitch: 1.2 },
  { id: 'ko-jalhaesseo', set: 'ko', emoji: '👍', name: '잘했어', say: '잘했어!', rate: 1.0, pitch: 1.1 },
  { id: 'ko-annyeong', set: 'ko', emoji: '👋', name: '안녕', say: '안녕!', rate: 1.0, pitch: 1.2 },
  { id: 'ko-mwoya', set: 'ko', emoji: '❓', name: '뭐야?', say: '뭐야?', rate: 0.95, pitch: 1.0 },
];
// The soundboard's tabs.
export const SETS = [{ id: 'meme', name: 'Memes' }, { id: 'ko', name: '한국어', lang: 'ko' }];
export const soundsIn = (set) => SOUNDS.filter((s) => (s.set || 'meme') === set);

// Spoken ones: the device's voice for that language, if it has one.
const voiceFor = (lang) => (window.speechSynthesis?.getVoices() || []).find((v) => v.lang?.toLowerCase().startsWith(lang)) || null;
export const canSay = (lang) => !!window.speechSynthesis && !!voiceFor(lang);
if (window.speechSynthesis) window.speechSynthesis.getVoices(); // starts loading the list
export const soundById = (id) => SOUNDS.find((s) => s.id === id) || null;

let ctx = null;
const audio = () => {
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume?.();
  return ctx;
};
function noise(c, seconds) {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  return src;
}
// A note: oscillator -> envelope -> out.
function tone(c, out, { type = 'sine', freq, to, at = 0, dur = 0.3, vol = 0.3, attack = 0.01, vibrato = 0 }) {
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  if (vibrato) {
    const lfo = c.createOscillator();
    const lg = c.createGain();
    lfo.frequency.value = 6;
    lg.gain.value = vibrato;
    lfo.connect(lg).connect(o.frequency);
    lfo.start(t);
    lfo.stop(t + dur);
  }
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}
function hiss(c, out, { at = 0, dur = 0.3, vol = 0.3, type = 'highpass', freq = 6000, q = 0.7, attack = 0.005 }) {
  const t = c.currentTime + at;
  const n = noise(c, dur + 0.05);
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(out);
  n.start(t);
  n.stop(t + dur + 0.05);
}

const MAKERS = {
  airhorn(c, o) {
    for (const [at, dur] of [[0, 0.22], [0.28, 0.22], [0.56, 0.75]]) for (const f of [349, 440, 523]) tone(c, o, { type: 'sawtooth', freq: f, at, dur, vol: 0.12, attack: 0.02 });
  },
  rimshot(c, o) {
    tone(c, o, { freq: 220, to: 90, dur: 0.18, vol: 0.6 });
    tone(c, o, { freq: 200, to: 80, at: 0.2, dur: 0.18, vol: 0.6 });
    hiss(c, o, { at: 0.42, dur: 0.9, vol: 0.35, freq: 7000 });
  },
  applause(c, o) {
    for (let i = 0; i < 70; i++) hiss(c, o, { at: Math.random() * 1.8, dur: 0.05 + Math.random() * 0.05, vol: 0.08 + Math.random() * 0.12, type: 'bandpass', freq: 1500 + Math.random() * 2500, q: 1.2 });
  },
  trombone(c, o) {
    [[294, 0, 0.35], [277, 0.4, 0.35], [262, 0.8, 0.35], [247, 1.2, 1.1]].forEach(([f, at, dur], i) => tone(c, o, { type: 'sawtooth', freq: f, to: i === 3 ? 230 : undefined, at, dur, vol: 0.16, attack: 0.04, vibrato: i === 3 ? 6 : 2 }));
  },
  crickets(c, o) {
    for (let r = 0; r < 3; r++) for (let i = 0; i < 4; i++) tone(c, o, { type: 'triangle', freq: 4400, at: r * 0.55 + i * 0.05, dur: 0.035, vol: 0.12, attack: 0.003 });
  },
  tada(c, o) {
    [[523, 0], [659, 0.08], [784, 0.16]].forEach(([f, at]) => tone(c, o, { type: 'triangle', freq: f, at, dur: 0.15, vol: 0.25 }));
    for (const f of [523, 659, 784, 1047]) tone(c, o, { type: 'triangle', freq: f, at: 0.3, dur: 1, vol: 0.18, attack: 0.02 });
  },
};

// The recorded ones, loaded once.
const loaded = new Map();
function load(file) {
  if (!loaded.has(file)) {
    const p = fetch(new URL(`assets/sounds/${file}.mp3`, document.baseURI)).then((r) => r.arrayBuffer()).then((b) => audio().decodeAudioData(b));
    p.catch(() => loaded.delete(file));
    loaded.set(file, p);
  }
  return loaded.get(file);
}
export function preloadSounds() { for (const s of SOUNDS) if (s.file) load(s.file).catch(() => {}); }

// Play one (volume 0..1).
export async function playSound(id, volume = 0.8) {
  const s = soundById(id);
  if (!s) return;
  try {
    const c = audio();
    const out = c.createGain();
    out.gain.value = Math.max(0, Math.min(1, volume));
    out.connect(c.destination);
    if (s.say) {
      const synth = window.speechSynthesis;
      if (!synth) return;
      const u = new SpeechSynthesisUtterance(s.say);
      u.lang = 'ko-KR';
      const v = voiceFor('ko');
      if (v) u.voice = v;
      u.rate = s.rate || 1;
      u.pitch = s.pitch || 1;
      u.volume = Math.max(0, Math.min(1, volume));
      synth.speak(u);
      out.disconnect();
    } else if (s.file) {
      const src = c.createBufferSource();
      src.buffer = await load(s.file);
      src.connect(out);
      src.start();
      src.onended = () => out.disconnect();
    } else {
      MAKERS[id]?.(c, out);
      setTimeout(() => out.disconnect(), 3500);
    }
  } catch { /* no sound in this browser */ }
}
