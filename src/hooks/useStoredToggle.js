import { useCallback, useState } from 'react';

/** A boolean kept in localStorage, so panel/sidebar states survive reloads. */
export function useStoredToggle(key, initial = false) {
  const [value, setValue] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v === null ? initial : v === '1';
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next) =>
      setValue((prev) => {
        const v = typeof next === 'function' ? next(prev) : next;
        try {
          localStorage.setItem(key, v ? '1' : '0');
        } catch {
          /* storage unavailable */
        }
        return v;
      }),
    [key],
  );
  return [value, set];
}
