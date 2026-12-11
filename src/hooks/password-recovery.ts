import { useCallback, useEffect, useState } from 'react';

import { OPENED_FOR_PASSWORD_RESET, supabase } from '@/lib/supabase';

let pending = OPENED_FOR_PASSWORD_RESET;

/** Whether the user arrived from a password-reset email and still needs to choose a password. */
export function usePasswordRecovery() {
  const [recovering, setRecovering] = useState(pending);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        pending = true;
        setRecovering(true);
      } else if (event === 'SIGNED_OUT') {
        pending = false;
        setRecovering(false);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const finish = useCallback(() => {
    pending = false;
    setRecovering(false);
  }, []);
  return { recovering, finish };
}
