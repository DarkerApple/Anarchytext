import { contrast, ensureContrast, mix, isHex } from './utils.js';
import { getLang, onLangChange } from './i18n.js';
import { setWarmFamilies } from './fontWarm.js';

// Each theme only defines a few base colours; everything else is derived so
// custom accents stay readable on any background.
export const THEMES = {
  graphite: { name: 'Graphite', dark: false, bg: '#f6f6f7', surface: '#ffffff', sunken: '#efeff1', border: '#e3e3e7', text: '#18181b', text2: '#67676f', accent: '#3f3f46' },
  marshmallow: { name: 'Marshmallow', dark: false, bg: '#fff8fb', surface: '#ffffff', sunken: '#fdeff5', border: '#f2dce6', text: '#34262e', text2: '#84707a', accent: '#ec5f93' },
  mint: { name: 'Mint Soda', dark: false, bg: '#f5fcf9', surface: '#ffffff', sunken: '#e8f6f0', border: '#d3ebe2', text: '#1f3530', text2: '#5c7a72', accent: '#1fa584' },
  peach: { name: 'Peach Cream', dark: false, bg: '#fffaf5', surface: '#ffffff', sunken: '#ffefe3', border: '#f3dfd0', text: '#3a2a22', text2: '#8a7163', accent: '#f0743f' },
  sky: { name: 'Cloudy Sky', dark: false, bg: '#f6faff', surface: '#ffffff', sunken: '#eaf3fd', border: '#d6e6f5', text: '#1d2c3c', text2: '#5c7186', accent: '#2f8be0' },
  lavender: { name: 'Lavender Milk', dark: false, bg: '#faf9ff', surface: '#ffffff', sunken: '#f0eefb', border: '#e1ddf4', text: '#2b2740', text2: '#6f698b', accent: '#7a64e4' },
  lemon: { name: 'Lemon Tart', dark: false, bg: '#fffdf2', surface: '#ffffff', sunken: '#fbf5d9', border: '#eee4bd', text: '#33301b', text2: '#7b7452', accent: '#f2c12e' },
  paper: { name: 'Paper', dark: false, bg: '#fbfaf8', surface: '#ffffff', sunken: '#f2f1ee', border: '#e4e2dd', text: '#1f1e1c', text2: '#6d6a64', accent: '#2b2a28' },
  charcoal: { name: 'Charcoal', dark: true, bg: '#111113', surface: '#18181b', sunken: '#0c0c0e', border: '#2a2a2f', text: '#ececef', text2: '#9d9da6', accent: '#d4d4d8' },
  midnight: { name: 'Midnight', dark: true, bg: '#14141e', surface: '#1b1b28', sunken: '#10101a', border: '#2b2b3d', text: '#edecf6', text2: '#9c9ab3', accent: '#ff8fb8' },
  cocoa: { name: 'Cocoa', dark: true, bg: '#1b1512', surface: '#231c18', sunken: '#16110e', border: '#3a2f28', text: '#f4eae3', text2: '#b19e91', accent: '#f4b07a' },
  matcha: { name: 'Matcha Night', dark: true, bg: '#111915', surface: '#17211c', sunken: '#0d1410', border: '#263a30', text: '#e5f2e9', text2: '#91ac9c', accent: '#86d4a2' },
  ocean: { name: 'Deep Ocean', dark: true, bg: '#0e1621', surface: '#141f2e', sunken: '#0a111a', border: '#233348', text: '#e5eef8', text2: '#8ea2ba', accent: '#68b6ff' },
  oled: { name: 'Pure Black', dark: true, bg: '#000000', surface: '#0a0a0c', sunken: '#000000', border: '#232327', text: '#f2f2f3', text2: '#8c8c93', accent: '#ff8fb8' },
};

export const ACCENT_SWATCHES = ['#3f3f46', '#ec5f93', '#ff7a6b', '#f0743f', '#f2c12e', '#8bc34a', '#1fa584', '#26b4c9', '#2f8be0', '#5b6cf0', '#7a64e4', '#b55fd6', '#8a6a55'];

// Each look is a set of fonts that match: one for Latin letters (with
// accents, Vietnamese and Cyrillic, so no letter drops into another font),
// one for Korean, and ones for Japanese and Chinese. The page's language
// decides which of the East Asian ones comes first.
const GF = (spec) => `https://fonts.googleapis.com/css2?family=${spec}&display=swap`;
const PRETENDARD = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css';
const SANS = 'system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const SERIF = 'Georgia, "Times New Roman", "AppleMyungjo", serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const NOTO_SANS = { sc: ['Noto Sans SC'], tc: ['Noto Sans TC'], scCss: GF('Noto+Sans+SC:wght@400..800'), tcCss: GF('Noto+Sans+TC:wght@400..800') };
const NOTO_SERIF = { sc: ['Noto Serif SC'], tc: ['Noto Serif TC'], scCss: GF('Noto+Serif+SC:wght@400..800'), tcCss: GF('Noto+Serif+TC:wght@400..800') };
const HAND_ZH = { sc: ['ZCOOL KuaiLe', 'Noto Sans SC'], tc: ['LXGW WenKai TC'], scCss: GF('ZCOOL+KuaiLe'), tcCss: GF('LXGW+WenKai+TC:wght@400;700') };

export const FONTS = {
  rounded: { name: 'Rounded', sample: 'Soft & friendly', latin: ['Nunito'], ko: ['Pretendard Variable', 'Pretendard'], ja: ['M PLUS Rounded 1c'], ...NOTO_SANS, fallback: SANS,
    css: { latin: GF('Nunito:ital,wght@0,400..900;1,400..700'), ko: PRETENDARD, ja: GF('M+PLUS+Rounded+1c:wght@400;500;700;800') } },
  clean: { name: 'Clean', sample: 'Crisp & neutral', latin: ['Pretendard Variable', 'Pretendard', 'Inter'], ko: ['Pretendard Variable'], ja: ['Noto Sans JP'], ...NOTO_SANS, fallback: SANS,
    css: { latin: GF('Inter:wght@400..800'), ko: PRETENDARD, ja: GF('Noto+Sans+JP:wght@400..800') } },
  soft: { name: 'Gentle', sample: 'Soft & airy', latin: ['Mulish'], ko: ['Gowun Dodum'], ja: ['Zen Maru Gothic'], ...NOTO_SANS, fallback: SANS,
    css: { latin: GF('Mulish:wght@400..900'), ko: GF('Gowun+Dodum'), ja: GF('Zen+Maru+Gothic:wght@400;500;700') } },
  modern: { name: 'Modern', sample: 'Sharp & tidy', latin: ['IBM Plex Sans'], ko: ['IBM Plex Sans KR'], ja: ['IBM Plex Sans JP'], ...NOTO_SANS, fallback: SANS,
    css: { latin: GF('IBM+Plex+Sans:wght@400;500;600;700'), ko: GF('IBM+Plex+Sans+KR:wght@400;500;600;700'), ja: GF('IBM+Plex+Sans+JP:wght@400;500;600;700') } },
  serif: { name: 'Bookish', sample: 'Cozy serif', latin: ['Lora'], ko: ['Gowun Batang'], ja: ['Noto Serif JP'], ...NOTO_SERIF, fallback: SERIF, scale: 1.02,
    css: { latin: GF('Lora:ital,wght@0,400..700;1,400..700'), ko: GF('Gowun+Batang:wght@400;700'), ja: GF('Noto+Serif+JP:wght@400..800') } },
  classic: { name: 'Classic', sample: 'Old-school serif', latin: ['Noto Serif'], ko: ['Nanum Myeongjo'], ja: ['Noto Serif JP'], ...NOTO_SERIF, fallback: SERIF,
    css: { latin: GF('Noto+Serif:wght@400..800'), ko: GF('Nanum+Myeongjo:wght@400;700;800'), ja: GF('Noto+Serif+JP:wght@400..800') } },
  // Gaegu has the 2,350 everyday syllables; rarer ones come from a look-alike.
  hand: { name: 'Handwritten', sample: 'Diary vibes', latin: ['Pangolin'], ko: ['Gaegu', 'Poor Story'], ja: ['Yomogi'], ...HAND_ZH, fallback: SANS, scale: 1.1,
    css: { latin: GF('Pangolin'), ko: GF('Gaegu:wght@400;700') + '\n' + GF('Poor+Story'), ja: GF('Yomogi') } },
  doodle: { name: 'Doodle', sample: 'Playful scribbles', latin: ['Patrick Hand', 'Pangolin'], ko: ['Gamja Flower'], ja: ['Hachi Maru Pop'], ...HAND_ZH, fallback: SANS, scale: 1.06,
    css: { latin: GF('Patrick+Hand') + '\n' + GF('Pangolin'), ko: GF('Gamja+Flower'), ja: GF('Hachi+Maru+Pop') } },
  pen: { name: 'Pen', sample: 'Quick notes', latin: ['Caveat', 'Patrick Hand'], ko: ['Nanum Pen Script'], ja: ['Klee One'], ...HAND_ZH, fallback: SANS, scale: 1.25,
    css: { latin: GF('Caveat:wght@400..700') + '\n' + GF('Patrick+Hand'), ko: GF('Nanum+Pen+Script'), ja: GF('Klee+One:wght@400;600') } },
  mono: { name: 'Typewriter', sample: 'Even letters', latin: ['IBM Plex Mono'], ko: ['Nanum Gothic Coding'], ja: ['M PLUS 1 Code'], ...NOTO_SANS, fallback: MONO, scale: 0.94,
    css: { latin: GF('IBM+Plex+Mono:wght@400;500;600;700'), ko: GF('Nanum+Gothic+Coding:wght@400;700'), ja: GF('M+PLUS+1+Code:wght@400..700') } },
};

// The East Asian fonts in the order the page's language wants them.
const cjkOrder = (lang) => (lang === 'ja' ? ['ja', 'ko', 'sc', 'tc'] : lang === 'zh-CN' ? ['sc', 'tc', 'ja', 'ko'] : lang === 'zh-TW' ? ['tc', 'sc', 'ja', 'ko'] : ['ko', 'ja', 'sc', 'tc']);
export function fontStack(f, lang = getLang()) {
  const names = [...new Set([...f.latin, ...cjkOrder(lang).flatMap((k) => f[k] || [])])];
  return names.map((n) => `"${n}"`).join(', ') + ', ' + f.fallback;
}
// Stylesheets for a look: its Latin and Korean fonts always (they only download
// the letters actually shown), plus Japanese or Chinese for those languages.
function fontCss(f, lang) {
  const out = [f.css.latin, f.css.ko];
  if (lang === 'ja') out.push(f.css.ja);
  if (lang === 'zh-CN') out.push(f.scCss, f.tcCss);
  if (lang === 'zh-TW') out.push(f.tcCss, f.scCss);
  return out.flatMap((x) => String(x || '').split('\n')).filter(Boolean);
}
// The Appearance page shows every look, so it loads their (small) Latin and Korean styles.
export function previewFonts() {
  for (const f of Object.values(FONTS)) fontCss(f, 'en').forEach(ensureCss);
}

export const DEFAULT_APPEARANCE = {
  mode: 'system',
  light: 'graphite',
  dark: 'charcoal',
  accent: null,
  font: 'rounded',
  textSize: 15,
  radius: 'soft',
  density: 'comfy',
  motion: 'system',
  threadView: 'cards',
  navLabels: true,
  cute: true,
};

const STORE_KEY = 'anarchytext:appearance';

// Only looks someone actually picked are kept; untouched (or older) saved
// settings follow the current defaults.
export function normalizeAppearance(saved) {
  if (!saved || !saved.customized) return { ...DEFAULT_APPEARANCE };
  return { ...DEFAULT_APPEARANCE, ...saved };
}

export function loadDeviceAppearance() {
  try { return normalizeAppearance(JSON.parse(localStorage.getItem(STORE_KEY) || 'null')); } catch { return { ...DEFAULT_APPEARANCE }; }
}

const systemDark = () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
const systemReduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function resolveTheme(app) {
  const dark = app.mode === 'dark' || (app.mode === 'system' && systemDark());
  const key = dark ? app.dark : app.light;
  return { key, theme: THEMES[key] || (dark ? THEMES.charcoal : THEMES.graphite) };
}

export function themeVars(theme, accentOverride) {
  const t = theme;
  const accent = isHex(accentOverride) ? accentOverride : t.accent;
  const white = '#ffffff';
  const onAccent = contrast(white, accent) >= 2.9 ? white : mix(accent, '#000000', 0.78);
  const accentText = ensureContrast(accent, t.surface, 4.5);
  const soft = mix(t.surface, accent, t.dark ? 0.18 : 0.12);
  const softer = mix(t.surface, accent, t.dark ? 0.1 : 0.06);
  return {
    '--bg': t.bg,
    '--surface': t.surface,
    '--sunken': t.sunken,
    '--border': t.border,
    '--border-strong': mix(t.border, t.text, 0.18),
    '--hover': mix(t.surface, t.text, t.dark ? 0.06 : 0.04),
    '--press': mix(t.surface, t.text, t.dark ? 0.1 : 0.07),
    '--text': t.text,
    '--text-2': t.text2,
    '--text-3': mix(t.text2, t.bg, 0.35),
    '--accent': accent,
    '--accent-hover': mix(accent, t.dark ? '#ffffff' : '#000000', 0.08),
    '--accent-text': accentText,
    '--accent-soft': soft,
    '--accent-softer': softer,
    '--on-accent': onAccent,
    '--like': t.dark ? '#ff6b9a' : '#e83e75',
    '--like-soft': mix(t.surface, '#ff4f86', t.dark ? 0.18 : 0.1),
    '--repost': t.dark ? '#3fd19a' : '#13a06c',
    '--repost-soft': mix(t.surface, '#19b97c', t.dark ? 0.18 : 0.1),
    '--up': t.dark ? '#ff8a5c' : '#e8582a',
    '--up-soft': mix(t.surface, '#ff6a3d', t.dark ? 0.18 : 0.1),
    '--down': t.dark ? '#8ea6ff' : '#4a68e8',
    '--down-soft': mix(t.surface, '#5b7cfa', t.dark ? 0.2 : 0.1),
    '--danger': t.dark ? '#ff6b6b' : '#d93b3b',
    '--danger-soft': mix(t.surface, '#e5484d', t.dark ? 0.2 : 0.09),
    '--gold': t.dark ? '#f5c451' : '#b7860b',
    '--overlay': t.dark ? 'rgba(0,0,0,.6)' : 'rgba(40,24,34,.38)',
    '--glass': hexA(t.bg, 0.82),
    '--shadow-color': t.dark ? '0 0% 0%' : '330 25% 30%',
  };
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const loadedCss = new Set();
function ensureCss(href) {
  if (loadedCss.has(href)) return;
  loadedCss.add(href);
  if (document.querySelector(`link[href="${href}"]`)) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = href; l.crossOrigin = 'anonymous';
  document.head.appendChild(l);
}

// The look's fonts, in the order the current language wants.
let lastFont = null;
function applyFont(a) {
  lastFont = a;
  const lang = getLang();
  const font = FONTS[a.font] || FONTS.rounded;
  fontCss(font, lang).forEach(ensureCss);
  const root = document.documentElement;
  root.style.setProperty('--font', fontStack(font, lang));
  root.style.setProperty('--fs', `${(a.textSize || 15) * (font.scale || 1)}px`);
  setWarmFamilies({ ko: font.ko.slice(0, 1), ja: lang === 'ja' ? font.ja : [] });
}
onLangChange(() => { if (lastFont) applyFont(lastFont); });

export function applyAppearance(app, { persist = true } = {}) {
  const a = { ...DEFAULT_APPEARANCE, ...app };
  const { key, theme } = resolveTheme(a);
  const vars = themeVars(theme, a.accent);
  vars['--brand'] = theme.dark ? '#f4f4f5' : '#1d1d21';
  vars['--brand-ink'] = theme.dark ? '#18181b' : '#ffffff';
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  applyFont(a);
  root.dataset.scheme = theme.dark ? 'dark' : 'light';
  root.dataset.theme = key;
  root.dataset.radius = a.radius;
  root.dataset.density = a.density;
  root.dataset.motion = a.motion === 'reduce' || (a.motion === 'system' && systemReduce()) ? 'reduce' : 'full';
  root.dataset.navlabels = a.navLabels ? 'on' : 'off';
  root.style.colorScheme = theme.dark ? 'dark' : 'light';
  let meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme.bg);
  if (persist) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(a));
      localStorage.setItem('anarchytext:boot', JSON.stringify({ bg: theme.bg, text: theme.text, scheme: theme.dark ? 'dark' : 'light' }));
    } catch { /* storage full or blocked */ }
  }
  return a;
}

export function watchSystemChanges(getAppearance) {
  if (!window.matchMedia) return;
  const re = () => applyAppearance(getAppearance(), { persist: false });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', re);
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', re);
}

export const BANNERS = [
  'linear-gradient(135deg,#ffd1e1 0%,#ffe9c9 100%)',
  'linear-gradient(135deg,#c9f0e4 0%,#d7e9ff 100%)',
  'linear-gradient(135deg,#e4dcff 0%,#ffd6ea 100%)',
  'linear-gradient(135deg,#fff1b8 0%,#ffd1b3 100%)',
  'linear-gradient(135deg,#bfe3ff 0%,#e9f7ff 60%,#fff 100%)',
  'linear-gradient(160deg,#2c2a4a 0%,#5b4b8a 55%,#f0a6ca 100%)',
  'linear-gradient(135deg,#1f3b37 0%,#3f7d6b 100%)',
  'linear-gradient(135deg,#ffe3ec 0%,#fff 50%,#e3f4ff 100%)',
  'radial-gradient(circle at 20% 30%,#ffd6e7 0 18%,transparent 19%),radial-gradient(circle at 70% 60%,#d6ecff 0 14%,transparent 15%),radial-gradient(circle at 45% 85%,#e8ffd6 0 10%,transparent 11%),#fff7fb',
  'repeating-linear-gradient(45deg,#fff3f7 0 14px,#ffe4ee 14px 28px)',
  'repeating-linear-gradient(90deg,#eef7ff 0 18px,#e0efff 18px 36px)',
  'linear-gradient(135deg,#3a2b24 0%,#8a5a44 100%)',
];
