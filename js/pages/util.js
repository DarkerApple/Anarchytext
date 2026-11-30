import { useEffect } from '../lib.js';

export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · Anarchytext` : 'Anarchytext';
  }, [title]);
}
