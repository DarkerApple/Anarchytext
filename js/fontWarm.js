// Korean (and Japanese) web fonts come in many small pieces, each loaded the
// first time one of its letters shows up. Type fast and new letters appear
// before their piece arrives, so they show in a backup font for a moment (or,
// in some browsers, until the text is redrawn). So when someone starts typing,
// fetch the pieces with the most-used letters up front (once per font), and
// redraw the box being typed in whenever more pieces arrive.
//
// The pieces run from the least to the most common letters, so the last ones
// hold the everyday syllables: the last 24 cover well over half of the 2,350
// everyday syllables, including nearly every common one.
import { getLang } from './i18n.js';

const KO_PIECES = 24;
const FIELD = 'input, textarea, [contenteditable="true"], [contenteditable=""]';

let families = { ko: [], ja: [] };
const done = new Set();

// The fonts the current look uses for Korean and Japanese.
export function setWarmFamilies(next) { families = { ko: next.ko || [], ja: next.ja || [] }; }

// Does a font piece cover any of [lo, hi]?
function covers(face, lo, hi) {
  return String(face.unicodeRange || '').split(',').some((part) => {
    const m = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part.trim());
    if (!m) return false;
    const a = parseInt(m[1].replace(/\?/g, '0'), 16), b = m[2] ? parseInt(m[2], 16) : parseInt(m[1].replace(/\?/g, 'f'), 16);
    return a <= hi && b >= lo;
  });
}
// Regular weight (or a variable font that includes it).
function regular(face) {
  const w = String(face.weight || 'normal');
  if (w === 'normal') return true;
  const [lo, hi = lo] = w.split(/\s+/).map(Number);
  return lo <= 400 && 400 <= hi;
}
// The pieces of one font that hold letters in [lo, hi], in stylesheet order.
function piecesOf(fam, lo, hi) {
  const out = [];
  if (!document.fonts || !document.fonts.forEach) return out;
  document.fonts.forEach((f) => { if (f.family.replace(/["']/g, '') === fam && regular(f) && covers(f, lo, hi)) out.push(f); });
  return out;
}

function warm(kind) {
  for (const fam of families[kind]) {
    const key = kind + ':' + fam;
    if (done.has(key)) continue;
    const pieces = kind === 'ko'
      ? [...piecesOf(fam, 0xac00, 0xd7a3).slice(-KO_PIECES), ...piecesOf(fam, 0x3131, 0x318e)] // syllables, and the single letters typed on the way
      : piecesOf(fam, 0x3040, 0x30ff); // kana
    if (!pieces.length) continue; // its styles haven't arrived yet: try again on the next keystroke
    done.add(key);
    Promise.allSettled([...new Set(pieces)].filter((f) => f.status === 'unloaded').map((f) => f.load())).then(redraw);
  }
}

// Ask the box being typed in to lay its text out again, with the pieces that just arrived.
function redraw() {
  const el = document.activeElement;
  if (!el || !el.matches || !el.matches(FIELD)) return;
  el.style.fontKerning = el.style.fontKerning === 'normal' ? 'auto' : 'normal';
}

const textOf = (el) => String(el.value ?? el.textContent ?? '');
export function watchTyping() {
  const onField = (e) => {
    const el = e.target;
    if (!el || !el.matches || !el.matches(FIELD)) return;
    const lang = getLang();
    const text = textOf(el);
    if (lang === 'ko' || /[ㄱ-ㆎ가-힣]/.test(text) || (navigator.languages || []).some((l) => /^ko\b/i.test(l))) warm('ko');
    if (lang === 'ja' || /[぀-ヿ]/.test(text)) warm('ja');
  };
  document.addEventListener('focusin', onField);
  document.addEventListener('input', onField);
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', redraw);
}
