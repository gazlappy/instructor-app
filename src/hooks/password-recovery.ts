import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { OPENED_FOR_PASSWORD_RESET, supabase } from '@/lib/supabase';

/**
 * When a password reset was opened and not finished. Kept in the browser, because the link's
 * tokens are gone after a reload and the user may carry on in another tab of the same site.
 */
const STORAGE_KEY = 'passwordResetOpenedAt';
/** An abandoned reset stops asking after this, so it can't stand between someone and the app. */
const EXPIRES_MS = 60 * 60 * 1000;

const storage = Platform.OS === 'web' && typeof window !== 'undefined' ? window.localStorage : null;

function markPending(pending: boolean) {
  if (pending) storage?.setItem(STORAGE_KEY, String(Date.now()));
  else storage?.removeItem(STORAGE_KEY);
}

function isPending(): boolean {
  const age = Date.now() - Number(storage?.getItem(STORAGE_KEY) ?? 0);
  return age >= 0 && age < EXPIRES_MS;
}

if (OPENED_FOR_PASSWORD_RESET) markPending(true);

/** Whether the user arrived from a password-reset email and still needs to choose a password. */
export function usePasswordRecovery() {
  const [recovering, setRecovering] = useState(isPending);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') markPending(true);
      else if (event === 'SIGNED_OUT') markPending(false);
      setRecovering(isPending());
    });
    // Another tab opened or finished the reset.
    const onStorage = () => setRecovering(isPending());
    if (storage) window.addEventListener('storage', onStorage);
    return () => {
      data.subscription.unsubscribe();
      if (storage) window.removeEventListener('storage', onStorage);
    };
  }, []);

  const finish = useCallback(() => {
    markPending(false);
    setRecovering(false);
  }, []);
  return { recovering, finish };
}
