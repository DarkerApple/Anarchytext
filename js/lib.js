// Single import point for the UI library so the rest of the app never
// needs to know where the vendored files live.
import { h, render, Fragment, createContext, toChildArray } from './vendor/preact.module.js';
import htm from './vendor/htm.module.js';

export const html = htm.bind(h);
export { h, render, Fragment, createContext, toChildArray };
export {
  useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback,
  useReducer, useContext, useId,
} from './vendor/hooks.module.js';
