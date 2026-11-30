import { useEffect, t } from '../lib.js';

export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${t(title)} · Anarchytext` : 'Anarchytext';
  }, [title]);
}
