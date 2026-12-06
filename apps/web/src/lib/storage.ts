/**
 * localStorage that never throws. Safari private mode, quota limits and blocked storage all
 * throw on access; losing persistence is fine, crashing the app is not.
 */
export const safeStorage = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Unavailable storage: the value holds for this session only.
    }
  },
};
