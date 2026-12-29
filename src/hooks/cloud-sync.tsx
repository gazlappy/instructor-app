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
import { Platform } from 'react-native';

import { createBackup } from '@/db/backup';
import {
  backupFingerprint,
  backupHasRecords,
  type CloudBackupInfo,
  listBackups,
  uploadBackup,
} from '@/db/cloud-backup';
import { buildSnapshot, pushSnapshot } from '@/db/cloud-sync';
import { applyLessonRequests, pruneLessonRequests } from '@/db/lesson-requests';
import { supabase } from '@/lib/supabase';

const SYNC_INTERVAL_MS = 20_000;
/** A changed diary is backed up at most this often (forced syncs back up at once). */
const BACKUP_INTERVAL_MS = 60_000;

interface CloudSyncValue {
  session: Session | null;
  /** False until the stored sign-in has been read, so screens don't flash "signed out". */
  sessionLoaded: boolean;
  syncing: boolean;
  lastSyncedAt: Date | null;
  error: string | null;
  lastBackedUpAt: Date | null;
  /** This device has no pupils or lessons, so nothing is uploaded or deleted from it. */
  deviceEmpty: boolean;
  /** The newest cloud backup with records, offered when this device is empty. */
  restoreOffer: CloudBackupInfo | null;
  /** Goes up when the assistant's requests change the diary, so open screens can refetch. */
  diaryVersion: number;
  /** Uploads now, even if nothing changed since the last upload. */
  syncNow: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncValue>({
  session: null,
  sessionLoaded: false,
  syncing: false,
  lastSyncedAt: null,
  error: null,
  lastBackedUpAt: null,
  deviceEmpty: false,
  restoreOffer: null,
  diaryVersion: 0,
  syncNow: async () => {},
});

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastBackedUpAt, setLastBackedUpAt] = useState<Date | null>(null);
  const [deviceEmpty, setDeviceEmpty] = useState(false);
  const [restoreOffer, setRestoreOffer] = useState<CloudBackupInfo | null>(null);
  const [diaryVersion, setDiaryVersion] = useState(0);
  const lastPushed = useRef<string | null>(null);
  const lastBackup = useRef<{ fingerprint: string; at: number } | null>(null);
  const offerCheckedFor = useRef<string | null>(null);
  const running = useRef(false);
  const rerun = useRef(false);

  useEffect(() => {
    // Ask the browser not to evict the diary under storage pressure.
    if (Platform.OS === 'web' && typeof navigator !== 'undefined') {
      void navigator.storage?.persist?.().catch(() => false);
    }
  }, []);

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .finally(() => setSessionLoaded(true));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setSessionLoaded(true);
      lastPushed.current = null;
      lastBackup.current = null;
      offerCheckedFor.current = null;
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
        let backup = await createBackup(db);
        if (!backupHasRecords(backup)) {
          // An empty device (new browser, cleared storage) must never overwrite the
          // backups or delete the pupils' cloud records. Offer a restore instead.
          setDeviceEmpty(true);
          if (offerCheckedFor.current !== ownerId) {
            const backups = await listBackups(ownerId);
            offerCheckedFor.current = ownerId;
            setRestoreOffer(backups.find((b) => b.studentCount + b.lessonCount > 0) ?? null);
          }
          setError(null);
          return;
        }
        setDeviceEmpty(false);
        setRestoreOffer(null);
        offerCheckedFor.current = null;

        // A problem here must not hold up the diary's own upload and backup below.
        let requestsError: unknown = null;
        try {
          if ((await applyLessonRequests(db, ownerId)) > 0) setDiaryVersion((v) => v + 1);
        } catch (e) {
          requestsError = e;
        }
        backup = await createBackup(db);

        const snapshot = await buildSnapshot(db);
        const serialized = JSON.stringify(snapshot);
        if (force || serialized !== lastPushed.current) {
          setSyncing(true);
          await pushSnapshot(snapshot, ownerId);
          lastPushed.current = serialized;
          setLastSyncedAt(new Date());
          try {
            await pruneLessonRequests(ownerId, snapshot.students.map((s) => s.uid as string));
          } catch (e) {
            requestsError ??= e;
          }
        }

        const fingerprint = backupFingerprint(backup);
        const previous = lastBackup.current;
        if (
          !previous ||
          (fingerprint !== previous.fingerprint && (force || Date.now() - previous.at >= BACKUP_INTERVAL_MS))
        ) {
          setSyncing(true);
          await uploadBackup(backup, ownerId);
          lastBackup.current = { fingerprint, at: Date.now() };
          setLastBackedUpAt(new Date());
        }
        if (requestsError) throw requestsError;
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
    () => ({
      session,
      sessionLoaded,
      syncing,
      lastSyncedAt,
      error,
      lastBackedUpAt,
      deviceEmpty,
      restoreOffer,
      diaryVersion,
      syncNow: () => sync(true),
    }),
    [
      session, sessionLoaded, syncing, lastSyncedAt, error, lastBackedUpAt, deviceEmpty, restoreOffer,
      diaryVersion, sync,
    ]
  );
  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
}

export function useCloudSync(): CloudSyncValue {
  return useContext(CloudSyncContext);
}
