// Overdub: dub a scene with your own voice. Scenes come from "Dub Mode"
// packs for The Choicer Voicer on GameBanana: a .zip with the scene
// (dub_video.ogv), its sound without the voices (_backing_track.mp3), and
// for each line its text, a picture and the original voice
// (01_Name.txt / .png / .mp3). The .txt says when the line starts.
//
// Everything stays on your device: the pack is opened in the browser and
// your recordings are never uploaded. The list of new packs comes from
// GameBanana's public API; you download a pack there and drop it here.
import { openZip, decodeText } from './zip.js';

export const GAME_ID = 20674; // The Choicer Voicer
const API = 'https://api.gamebanana.com';

// ------------------------------------------------------------- the packs ---
const base = (name) => name.split('/').pop();
const stem = (name) => base(name).replace(/\.[^.]+$/, '');
const ext = (name) => (base(name).match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const TYPES = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ogv: 'video/ogg', webm: 'video/webm', mp4: 'video/mp4' };

// The pack's little .ini/.txt files: key = value lines (values in quotes or [lists]).
export function parseInfo(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][\w]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('[')) {
      try { v = JSON.parse(v); } catch { v = v.slice(1, -1).split(',').map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean); }
    } else if (v.startsWith('"')) v = v.replace(/^"|"$/g, '').replace(/\\"/g, '"');
    else if (/^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
    out[m[1]] = v;
  }
  return out;
}
// "[Twitchy] “Hey looky looky”" -> { who: 'Twitchy', text: 'Hey looky looky' }
export function splitCaption(c) {
  const m = /^\s*\[([^\]]+)\]\s*(.*)$/.exec(String(c || ''));
  const text = (m ? m[2] : String(c || '')).trim().replace(/^[“"]\s*|\s*[”"]$/g, '').trim();
  return { who: m ? m[1].trim() : '', text };
}

const MAX_PACK = 400 * 1024 * 1024;
export async function openPack(file) {
  if (file.size > MAX_PACK) throw new Error('That pack is too big to open here');
  const zip = await openZip(file);
  const files = new Map(zip.entries.map((e) => [e.name, e]));
  const byStem = new Map();
  for (const e of zip.entries) {
    const k = stem(e.name);
    if (!byStem.has(k)) byStem.set(k, {});
    byStem.get(k)[ext(e.name)] = e;
  }
  const text = async (e) => decodeText(await zip.read(e));
  const url = async (e) => (e ? URL.createObjectURL(new Blob([await zip.read(e)], { type: TYPES[ext(e.name)] || 'application/octet-stream' })) : null);
  const find = (re) => zip.entries.find((e) => re.test(base(e.name))) || null;
  const infoEntry = find(/^_pack_info\.ini$/i);
  const info = infoEntry ? parseInfo(await text(infoEntry)) : {};
  const lines = [];
  for (const [k, group] of byStem) {
    if (!group.txt || k.startsWith('_')) continue;
    const d = parseInfo(await text(group.txt));
    const times = Array.isArray(d.dub_timestamps) ? d.dub_timestamps : d.dub_timestamps != null ? [d.dub_timestamps] : [];
    if (!times.length) continue;
    const cap = splitCaption(d.caption);
    const who = (Array.isArray(d.dub_characters) && d.dub_characters[0]) || cap.who || k.replace(/^\d+_?/, '') || '?';
    const imgEntry = (d.image && [...files.values()].find((e) => base(e.name) === d.image)) || group.png || group.jpg || group.webp || null;
    const voice = group.mp3 || group.ogg || group.wav || group.m4a || null;
    lines.push({ key: k, who: String(who), text: cap.text, at: Number(times[0]) || 0, image: await url(imgEntry), original: await url(voice) });
  }
  if (!lines.length) throw new Error('No dub lines in this pack. Is it a Dub Mode pack for The Choicer Voicer?');
  lines.sort((a, b) => a.at - b.at);
  const videoEntry = find(/^dub_video\.(ogv|webm|mp4)$/i);
  const backingEntry = find(/^_backing_track\.(mp3|ogg|wav|m4a)$/i);
  const video = await url(videoEntry);
  const backing = await url(backingEntry);
  const videoType = videoEntry ? TYPES[ext(videoEntry.name)] : '';
  const canVideo = !!(video && document.createElement('video').canPlayType(videoType === 'video/ogg' ? 'video/ogg; codecs="theora"' : videoType));
  const title = info.title || stem(file.name);
  const authors = Array.isArray(info.authors) ? info.authors : info.authors ? [info.authors] : [];
  const pack = { title: String(title), authors, lines, video: canVideo ? video : null, backing, characters: [...new Set(lines.map((l) => l.who))] };
  pack.id = packId(pack);
  return pack;
}
// The same pack on everyone's device gets the same id (so a party knows
// everyone dropped the same one).
export function packId(pack) {
  const s = pack.title + '|' + pack.lines.map((l) => l.key + '@' + l.at).join(',');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + pack.lines.length.toString(36);
}

// --------------------------------------------------------- translations ---
// Lines can carry a translation (Korean for now), written by players or made
// on the device by the browser's built-in translator where there is one.
// Kept on this device, per pack; a party shares the host's.
export const TR_LANGS = [{ id: 'ko', name: '한국어' }];
const trKey = (id, lang) => `anarchytext.dubTr.${id}.${lang}`;
export function loadTr(id, lang = 'ko') { try { return JSON.parse(localStorage.getItem(trKey(id, lang)) || '{}') || {}; } catch { return {}; } }
export function saveTr(id, map, lang = 'ko') { try { localStorage.setItem(trKey(id, lang), JSON.stringify(map)); } catch { /* private window */ } }
export const canTranslate = () => typeof window.Translator !== 'undefined';
// Translate every line on this device. Returns { key: text }.
export async function translateLines(lines, lang = 'ko', from = 'en', onProgress) {
  if (!canTranslate()) throw new Error('This browser can’t translate on the device. Type the translations instead.');
  const ok = await window.Translator.availability({ sourceLanguage: from, targetLanguage: lang });
  if (ok === 'unavailable') throw new Error('This browser can’t translate this language yet. Type the translations instead.');
  const tr = await window.Translator.create({ sourceLanguage: from, targetLanguage: lang });
  const out = {};
  let n = 0;
  for (const l of lines) { out[l.key] = await tr.translate(l.text); onProgress?.(++n, lines.length); }
  return out;
}
// Packs whose title says they're in a language (e.g. "[KOR]", "한국어", "korean dub").
const LANG_TAGS = { ko: /\[(KOR?|KR)\]|한국|korean|\p{Script=Hangul}/iu, ru: /\[RUS?\]|russian/i, th: /thai|\p{Script=Thai}/iu, ja: /\[(JPN?|JA)\]|japanese|\p{Script=Hiragana}|\p{Script=Katakana}/iu, es: /\[(ESP?|SPA)\]|spanish|español/i };
export function packLang(title) { for (const [k, re] of Object.entries(LANG_TAGS)) if (re.test(title || '')) return k; return null; }
export const searchUrl = (words) => `https://gamebanana.com/search?_sSearchString=${encodeURIComponent(words)}&_idGameRow=${GAME_ID}`;

export function closePack(pack) {
  if (!pack) return;
  for (const u of [pack.video, pack.backing, ...pack.lines.flatMap((l) => [l.image, l.original])]) if (u) URL.revokeObjectURL(u);
}

// ------------------------------------------- new packs on GameBanana ---
// The newest Dub Mode packs (GameBanana's public API: the game's feed of
// new mods, then each one's details for its category and download).
export async function newPacks() {
  const r = await fetch(`${API}/Rss/New?gameid=${GAME_ID}&itemtype=Mod`);
  if (!r.ok) throw new Error('GameBanana didn’t answer. Try again later.');
  const doc = new DOMParser().parseFromString(await r.text(), 'text/xml');
  const items = [...doc.querySelectorAll('item')].map((it) => ({
    title: it.querySelector('title')?.textContent || '',
    link: it.querySelector('link')?.textContent || '',
    image: it.querySelector('image')?.textContent || '',
  })).map((x) => ({ ...x, id: Number((/\/mods\/(\d+)/.exec(x.link) || [])[1]) })).filter((x) => x.id);
  const details = await Promise.all(items.map(async (x) => {
    try {
      const u = new URL(`${API}/Core/Item/Data`);
      u.searchParams.set('itemtype', 'Mod');
      u.searchParams.set('itemid', x.id);
      u.searchParams.set('fields', 'RootCategory().name,Owner().name,Files().aFiles()');
      u.searchParams.set('return_keys', '1');
      u.searchParams.set('format', 'json');
      const j = await (await fetch(u)).json();
      const file = Object.values(j['Files().aFiles()'] || {}).find((f) => /\.zip$/i.test(f._sFile || '')) || null;
      return { ...x, category: j['RootCategory().name'] || '', by: j['Owner().name'] || '', download: file?._sDownloadUrl || null, size: file?._nFilesize || 0 };
    } catch { return { ...x, category: '', download: null }; }
  }));
  return details.filter((x) => /dub/i.test(x.category) && /^https:\/\/(images\.)?gamebanana\.com\//.test(x.image || 'https://gamebanana.com/') && (!x.download || /^https:\/\/gamebanana\.com\/dl\/\d+$/.test(x.download)));
}
export const modUrl = (id) => `https://gamebanana.com/mods/${id}`;
export const gameUrl = () => `https://gamebanana.com/mods/games/${GAME_ID}`;

// --------------------------------------------------------------- the mic ---
// Why this browser can't use the microphone (null: it can). In-app browsers
// (KakaoTalk, Instagram, LINE…) often don't let pages use it at all.
const IN_APP = /KAKAOTALK|Instagram|FBAN|FBAV|FB_IAB|Line\/|NAVER\(inapp|DaumApps|everytimeApp|Snapchat|Twitter|BAND\//i;
export const inApp = () => IN_APP.test(navigator.userAgent || '');
export function micProblem() {
  if (navigator.mediaDevices?.getUserMedia) return null;
  if (!window.isSecureContext) return 'insecure';
  return inApp() ? 'inapp' : 'nomic';
}
export const MIC_PROBLEMS = {
  insecure: 'Recording needs the secure (https) address of the site.',
  inapp: 'This app’s built-in browser can’t use the microphone. Open the page in your browser (Chrome, Safari…).',
  nomic: 'This browser can’t use the microphone. Try Chrome, Safari or Firefox, or use a recording file.',
};
// Open this page in the phone's real browser (from KakaoTalk, LINE…).
export function openInBrowser() {
  const url = location.href;
  const ua = navigator.userAgent || '';
  if (/KAKAOTALK/i.test(ua)) { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url); return true; }
  if (/Line\//i.test(ua)) { location.href = url + (url.includes('?') ? '&' : '?') + 'openExternalBrowser=1'; return true; }
  if (/Android/i.test(ua)) { location.href = 'intent://' + url.replace(/^https?:\/\//, '') + '#Intent;scheme=https;end'; return true; }
  return false;
}

// Record one line. Returns { stop(): Promise<{ url, blob, seconds }>, cancel() }.
export async function record() {
  const problem = micProblem();
  if (problem) throw new Error(MIC_PROBLEMS[problem]);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { throw new Error('Allow the microphone to record your lines'); }
  const end = () => stream.getTracks().forEach((t) => t.stop());
  const t0 = performance.now();
  let rec = null;
  if (window.MediaRecorder) {
    try {
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    } catch { rec = null; }
  }
  if (!rec) return wavRecorder(stream, end, t0);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start();
  return {
    stop: () => new Promise((resolve) => {
      rec.onstop = () => { end(); const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' }); resolve({ blob, url: URL.createObjectURL(blob), seconds: (performance.now() - t0) / 1000 }); };
      rec.stop();
    }),
    cancel: () => { rec.onstop = end; try { rec.stop(); } catch { end(); } },
  };
}
// For browsers with a microphone but no recorder: catch the sound as it
// comes and make a small .wav (mono, 16 kHz).
function wavRecorder(stream, end, t0) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume?.();
  const src = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  const parts = [];
  node.onaudioprocess = (e) => parts.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(node);
  node.connect(ctx.destination);
  let closed = false;
  const close = () => { if (closed) return; closed = true; try { node.disconnect(); src.disconnect(); } catch { /* gone */ } end(); ctx.close?.().catch(() => {}); };
  return {
    stop: async () => {
      close();
      const rate = 16000;
      const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      const step = ctx.sampleRate / rate;
      const n = Math.floor(all.length / step);
      const out = new DataView(new ArrayBuffer(44 + n * 2));
      const str = (at, x) => { for (let i = 0; i < x.length; i++) out.setUint8(at + i, x.charCodeAt(i)); };
      str(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
      out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, rate, true);
      out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) { const v = Math.max(-1, Math.min(1, all[Math.floor(i * step)])); out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
      const blob = new Blob([out], { type: 'audio/wav' });
      return { blob, url: URL.createObjectURL(blob), seconds: (performance.now() - t0) / 1000 };
    },
    cancel: close,
  };
}
// A recording someone picked from their files (or made in their phone's recorder app).
export function takeFromFile(file) {
  if (!file || !/^audio\//.test(file.type || 'audio/')) throw new Error('Pick a sound file');
  if (file.size > 8 * 1024 * 1024) throw new Error('That recording is too long');
  return { blob: file, url: URL.createObjectURL(file), seconds: 0 };
}

// ------------------------------------------------------------- playback ---
async function decode(ctx, url) {
  const buf = await (await fetch(url)).arrayBuffer();
  return ctx.decodeAudioData(buf);
}
// The finished dub: the backing track with each line's voice (yours, or the
// original where nobody recorded one, if wanted) at its moment.
async function schedule(ctx, pack, takes, { originals = true } = {}) {
  const parts = [];
  if (pack.backing) parts.push({ at: 0, buf: await decode(ctx, pack.backing), gain: 0.9 });
  for (const l of pack.lines) {
    const url = takes[l.key]?.url || (originals ? l.original : null);
    if (url) parts.push({ at: l.at, buf: await decode(ctx, url), gain: 1 });
  }
  return parts;
}
export function sceneLength(pack, parts) {
  return Math.max(pack.lines[pack.lines.length - 1].at + 4, ...parts.map((p) => p.at + p.buf.duration));
}
// Play it: returns { stop(), length, start (ctx time) }.
export async function play(pack, takes, opts) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const parts = await schedule(ctx, pack, takes, opts);
  const start = ctx.currentTime + 0.3;
  const nodes = parts.map((p) => {
    const src = ctx.createBufferSource();
    src.buffer = p.buf;
    const g = ctx.createGain();
    g.gain.value = p.gain;
    src.connect(g).connect(ctx.destination);
    src.start(start + p.at);
    return src;
  });
  return { ctx, start, length: sceneLength(pack, parts), stop: () => { nodes.forEach((n) => { try { n.stop(); } catch { /* done */ } }); ctx.close(); } };
}
// Save it as a sound file (.wav).
export async function mixdown(pack, takes, opts) {
  const probe = new (window.AudioContext || window.webkitAudioContext)();
  const parts = await schedule(probe, pack, takes, opts);
  probe.close();
  const rate = 44100;
  const length = Math.ceil(sceneLength(pack, parts) * rate);
  const off = new OfflineAudioContext(2, length, rate);
  for (const p of parts) {
    const src = off.createBufferSource();
    src.buffer = p.buf;
    const g = off.createGain();
    g.gain.value = p.gain;
    src.connect(g).connect(off.destination);
    src.start(p.at);
  }
  return wav(await off.startRendering());
}
function wav(buf) {
  const ch = buf.numberOfChannels;
  const n = buf.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([out], { type: 'audio/wav' });
}
