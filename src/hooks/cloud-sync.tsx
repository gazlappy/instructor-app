import { type Session } from '@supabase/supabase-js';
import { useSQLiteContext } from 'expo-sqlite';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { buildSnapshot, pushSnapshot } from '@/db/cloud-sync';
import { supabase } from '@/lib/supabase';

const SYNC_INTERVAL_MS = 20_000;

interface CloudSyncValue {
  session: Session | null;
  syncing: boolean;
  lastSyncedAt: Date | null;
  error: string | null;
  /** Uploads now, even if nothing changed since the last upload. */
  syncNow: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncValue>({
  session: null,
  syncing: false,
  lastSyncedAt: null,
  error: null,
  syncNow: async () => {},
});

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [session, setSession] = useState<Session | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastPushed = useRef<string | null>(null);
  const running = useRef(false);
  const rerun = useRef(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      lastPushed.current = null;
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const sync = useCallback(
    async (force: boolean) => {
      const ownerId = session?.user.id;
      if (!ownerId) return;
      if (running.current) {
        // Don't drop a request that arrives mid-upload: run again once it finishes.
        if (force) rerun.current = true;
        return;
      }
      running.current = true;
      try {
        const snapshot = await buildSnapshot(db);
        const serialized = JSON.stringify(snapshot);
        if (!force && serialized === lastPushed.current) return;
        setSyncing(true);
        await pushSnapshot(snapshot, ownerId);
        lastPushed.current = serialized;
        setLastSyncedAt(new Date());
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        running.current = false;
        setSyncing(false);
        if (rerun.current) {
          rerun.current = false;
          void sync(true);
        }
      }
    },
    [db, session]
  );

  useEffect(() => {
    if (!session) return;
    const first = setTimeout(() => sync(false), 1000);
    const timer = setInterval(() => sync(false), SYNC_INTERVAL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [session, sync]);

  const value = useMemo(
    () => ({ session, syncing, lastSyncedAt, error, syncNow: () => sync(true) }),
    [session, syncing, lastSyncedAt, error, sync]
  );
  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
}

export function useCloudSync(): CloudSyncValue {
  return useContext(CloudSyncContext);
}
