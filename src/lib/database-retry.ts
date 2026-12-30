import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';

const STORAGE_KEY = 'databaseRetries';
/** Waits before each reload. Together they outlast the browser letting go of the previous page. */
const DELAYS_MS = [300, 700, 1500];
/** Attempts older than this are forgotten. */
const FORGET_AFTER_MS = 15 * 1000;

function attemptsSoFar(): number {
  try {
    const { count, at } = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}');
    const age = Date.now() - at;
    return age >= 0 && age < FORGET_AFTER_MS ? count : 0;
  } catch {
    // Attempts can't be counted without storage, so don't make any.
    return DELAYS_MS.length;
  }
}

/**
 * After a reload, or on the way back from Google, the browser can still be holding the database
 * for the page before, which looks just like another tab having it. True while it's worth reloading.
 */
export function canRetryDatabase(): boolean {
  return Platform.OS === 'web' && attemptsSoFar() < DELAYS_MS.length;
}

/** Forgets past attempts, once the database has opened or the user asks to try again. */
export function resetDatabaseRetries() {
  if (Platform.OS !== 'web') return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored.
  }
}

/** Reloads the page after a short wait. Returns a function that cancels it. */
export function retryDatabase(): () => void {
  const attempt = attemptsSoFar();
  let cancelled = false;
  const wait = new Promise((resolve) => setTimeout(resolve, DELAYS_MS[attempt] ?? 0));
  // A sign-in link's tokens are in the address until the client has stored them.
  Promise.all([wait, supabase.auth.getSession().catch(() => null)]).then(() => {
    if (cancelled) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ count: attempt + 1, at: Date.now() }));
    } catch {
      // Without a record of the attempts this could reload forever.
      return;
    }
    window.location.reload();
  });
  return () => {
    cancelled = true;
  };
}
