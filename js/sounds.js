// Soundboard sounds for voice calls, made right in the browser (no sound
// files): short, silly effects anyone in a call can play for everyone.
export const SOUNDS = [
  { id: 'airhorn', emoji: '📯', name: 'Airhorn' },
  { id: 'rimshot', emoji: '🥁', name: 'Ba-dum-tss' },
  { id: 'applause', emoji: '👏', name: 'Applause' },
  { id: 'trombone', emoji: '🎺', name: 'Sad trombone' },
  { id: 'boing', emoji: '🤸', name: 'Boing' },
  { id: 'ding', emoji: '🔔', name: 'Ding' },
  { id: 'crickets', emoji: '🦗', name: 'Crickets' },
  { id: 'tada', emoji: '🎉', name: 'Ta-da' },
];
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
  boing(c, o) {
    tone(c, o, { freq: 120, to: 520, dur: 0.12, vol: 0.4 });
    tone(c, o, { freq: 520, to: 160, at: 0.12, dur: 0.5, vol: 0.35, vibrato: 30 });
  },
  ding(c, o) {
    for (const [f, v] of [[1318, 0.3], [2636, 0.1], [3955, 0.05]]) tone(c, o, { freq: f, dur: 1.4, vol: v, attack: 0.003 });
  },
  crickets(c, o) {
    for (let r = 0; r < 3; r++) for (let i = 0; i < 4; i++) tone(c, o, { type: 'triangle', freq: 4400, at: r * 0.55 + i * 0.05, dur: 0.035, vol: 0.12, attack: 0.003 });
  },
  tada(c, o) {
    [[523, 0], [659, 0.08], [784, 0.16]].forEach(([f, at]) => tone(c, o, { type: 'triangle', freq: f, at, dur: 0.15, vol: 0.25 }));
    for (const f of [523, 659, 784, 1047]) tone(c, o, { type: 'triangle', freq: f, at: 0.3, dur: 1, vol: 0.18, attack: 0.02 });
  },
};

// Play one (volume 0..1).
export function playSound(id, volume = 0.8) {
  const make = MAKERS[id];
  if (!make) return;
  try {
    const c = audio();
    const out = c.createGain();
    out.gain.value = Math.max(0, Math.min(1, volume));
    out.connect(c.destination);
    make(c, out);
    setTimeout(() => out.disconnect(), 3500);
  } catch { /* no sound in this browser */ }
}
