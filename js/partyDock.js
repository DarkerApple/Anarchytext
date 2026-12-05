// Which Watch Party keeps playing while you look around the rest of the site.
// The party page puts the player in its spot (the "slot"); anywhere else it
// shows as a small floating player.
import { useEffect, useReducer } from './lib.js';

const KEY = 'anarchytext.partyDock';
const fns = new Set();
let dockId = (() => { try { return sessionStorage.getItem(KEY) || null; } catch { return null; } })();
let slotEl = null;

const emit = () => fns.forEach((fn) => fn());
const save = () => { try { if (dockId) sessionStorage.setItem(KEY, dockId); else sessionStorage.removeItem(KEY); } catch { /* private window */ } };

export function dockParty(id) {
  if (!id || dockId === id) return;
  dockId = id;
  save();
  emit();
}
export function undockParty(id) {
  if (!dockId || (id && dockId !== id)) return;
  dockId = null;
  save();
  emit();
}
export const dockedParty = () => dockId;

export function setDockSlot(el) {
  if (slotEl === el) return;
  slotEl = el;
  emit();
}

export function useDock() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => { fns.add(force); return () => { fns.delete(force); }; }, []);
  return { id: dockId, slot: slotEl };
}
