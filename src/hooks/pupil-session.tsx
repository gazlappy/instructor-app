import { type Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { usePasswordRecovery } from '@/hooks/password-recovery';
import { loadPupilData, type PupilData } from '@/lib/pupil-data';
import { supabase } from '@/lib/supabase';

export type PupilSessionState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'setPassword'; email: string; finish: () => void }
  | { status: 'notInvited'; email: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: PupilData };

interface PupilSessionValue {
  state: PupilSessionState;
  reload: () => void;
  signOut: () => void;
}

const PupilSessionContext = createContext<PupilSessionValue | null>(null);

/** The pupil site's signed-in pupil and their records, shared by every page. */
export function PupilSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [data, setData] = useState<PupilData | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const { recovering, finish } = usePasswordRecovery();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: result }) => setSession(result.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);

  const email = session?.user.email ?? null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (email !== loadedFor) {
    // Adjust during render: start afresh when the signed-in pupil changes.
    setLoadedFor(email);
    setData(undefined);
    setError(null);
  }

  useEffect(() => {
    if (!email) return;
    let live = true;
    loadPupilData(email)
      .then((result) => live && setData(result))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [email, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const signOut = useCallback(() => {
    supabase.auth.signOut();
  }, []);

  const state: PupilSessionState = useMemo(() => {
    if (session === undefined) return { status: 'loading' };
    if (!session) return { status: 'signedOut' };
    if (recovering) return { status: 'setPassword', email: email ?? '', finish };
    if (error) return { status: 'error', message: error };
    if (data === undefined) return { status: 'loading' };
    if (!data) return { status: 'notInvited', email: email ?? '' };
    return { status: 'ready', data };
  }, [session, error, data, email, recovering, finish]);

  const value = useMemo(() => ({ state, reload, signOut }), [state, reload, signOut]);
  return <PupilSessionContext.Provider value={value}>{children}</PupilSessionContext.Provider>;
}

export function usePupilSession(): PupilSessionValue {
  const value = useContext(PupilSessionContext);
  if (!value) throw new Error('usePupilSession must be used inside PupilSessionProvider');
  return value;
}

/** The signed-in pupil's records. Only for pages the layout shows once they've loaded. */
export function usePupilData(): PupilData {
  const { state } = usePupilSession();
  if (state.status !== 'ready') throw new Error('Pupil data is not loaded');
  return state.data;
}
