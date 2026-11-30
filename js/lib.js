// Single import point for the UI library so the rest of the app never
// needs to know where the vendored files live.
import { h as rawH, render, Fragment, createContext, toChildArray } from './vendor/preact.module.js';
import htm from './vendor/htm.module.js';
import { tr, t, hasDict, getLang } from './i18n.js';

const TRANSLATED_PROPS = ['placeholder', 'title', 'aria-label', 'alt'];

// Translates fixed text children and a few text attributes before handing
// off to Preact. Anything people wrote goes through raw() and is left alone.
function h(type, props, ...children) {
  if (hasDict()) {
    for (let i = 0; i < children.length; i++) if (typeof children[i] === 'string') children[i] = tr(children[i]);
    if (props && typeof type === 'string') {
      for (const k of TRANSLATED_PROPS) {
        if (typeof props[k] === 'string') { const v = tr(props[k]); if (v !== props[k]) props = { ...props, [k]: v }; }
      }
    }
  }
  return rawH(type, props, ...children);
}

// htm caches elements that have no dynamic parts, so each language gets its
// own cache; otherwise a switch would leave old text behind.
const bound = {};
export function html(strings, ...values) {
  const lang = getLang();
  const fn = bound[lang] || (bound[lang] = htm.bind(function () { return h.apply(this, arguments); }));
  return fn(strings, ...values);
}
// User-written text: rendered as-is, never run through the translator.
export const raw = (s) => (s == null || s === '' ? s : rawH(Fragment, null, s));
// A translated sentence with markup in it: tx('Sent to {email}.', { email: html`<b>…</b>` }).
export function tx(s, vars = {}) {
  const parts = t(s).split(/\{(\w+)\}/);
  return rawH(Fragment, null, ...parts.map((p, i) => (i % 2 ? (vars[p] ?? '') : p)));
}
export { t } from './i18n.js';
export { h, render, Fragment, createContext, toChildArray };
export {
  useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback,
  useReducer, useContext, useId,
} from './vendor/hooks.module.js';
