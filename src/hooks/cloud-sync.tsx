import { type Session } from '@supabase/supabase-js';
import { type SQLiteDatabase, useSQLiteContext } from 'expo-sqlite';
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
import { AppState, Platform } from 'react-native';

import { type Backup, createBackup, restoreBackup } from '@/db/backup';
import {
  backupFingerprint,
  backupHasRecords,
  type CloudBackupInfo,
  listBackups,
  uploadBackup,
} from '@/db/cloud-backup';
import { exclusive } from '@/db/exclusive';
import { eraseAllData, forgetCloudCopy } from '@/db/schema';
import { supabaseCloud } from '@/db/sync/cloud';
import { getDeviceId, getLinkedOwner, syncDiary, type SyncResult } from '@/db/sync/engine';
import { useAppSettings } from '@/hooks/app-settings';
import { supabase } from '@/lib/supabase';

const SYNC_INTERVAL_MS = 20_000;
/** A changed diary is backed up at most this often (forced syncs back up at once). */
const BACKUP_INTERVAL_MS = 60_000;

/** Why the diary isn't being synced, when that needs the instructor. */
export type SyncProblem = 'confirm-account' | 'other-account' | null;

interface CloudSyncValue {
  session: Session | null;
  /** False until the stored sign-in has been read, so screens don't flash "signed out". */
  sessionLoaded: boolean;
  syncing: boolean;
  lastSyncedAt: Date | null;
  error: string | null;
  /** The last try didn't reach the cloud. Changes are kept and sent later. */
  offline: boolean;
  problem: SyncProblem;
  /** Neither this device nor the cloud has a diary yet. */
  deviceEmpty: boolean;
  /** The newest cloud backup with records, offered while there is no diary anywhere. */
  restoreOffer: CloudBackupInfo | null;
  /** Goes up whenever a sync changes this device's diary, so open screens can refetch. */
  diaryVersion: number;
  syncNow: () => Promise<void>;
  /** Answers `confirm-account`: this is the right account for the diary on this device. */
  confirmAccount: () => Promise<void>;
  /** Answers `other-account`: keep this device's diary but join it to the account signed in now. */
  joinThisAccount: () => Promise<void>;
  /** Replaces the diary, here and on every device that shares it. */
  restore: (backup: Backup) => Promise<void>;
  /** Clears this device and signs it out. The cloud and other devices keep the diary. */
  erase: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncValue>({
  session: null,
  sessionLoaded: false,
  syncing: false,
  lastSyncedAt: null,
  error: null,
  offline: false,
  problem: null,
  deviceEmpty: false,
  restoreOffer: null,
  diaryVersion: 0,
  syncNow: async () => {},
  confirmAccount: async () => {},
  joinThisAccount: async () => {},
  restore: async () => {},
  erase: async () => {},
});

const snapshot = (db: SQLiteDatabase) => exclusive(db, (tx) => createBackup(tx));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isOffline = (message: string) =>
  /failed to fetch|load failed|networkerror|network request failed|timed out|aborted/i.test(message);

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const { reload: reloadSettings } = useAppSettings();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [problem, setProblem] = useState<SyncProblem>(null);
  const [deviceEmpty, setDeviceEmpty] = useState(false);
  const [restoreOffer, setRestoreOffer] = useState<CloudBackupInfo | null>(null);
  const [diaryVersion, setDiaryVersion] = useState(0);
  const lastBackup = useRef<{ fingerprint: string; at: number } | null>(null);
  const offerCheckedFor = useRef<string | null>(null);
  const confirmedOwner = useRef<string | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const rerun = useRef(false);
  const ownerId = session?.user.id ?? null;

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
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    lastBackup.current = null;
    offerCheckedFor.current = null;
  }, [ownerId]);

  const diaryChanged = useCallback(async () => {
    await reloadSettings();
    setDiaryVersion((v) => v + 1);
  }, [reloadSettings]);

  const newestBackup = useCallback(
    async (owner: string) =>
      (await listBackups(owner)).find((b) => b.studentCount + b.lessonCount > 0) ?? null,
    []
  );

  const backUp = useCallback(
    async (owner: string, force: boolean) => {
      const previous = lastBackup.current;
      if (previous && !force && Date.now() - previous.at < BACKUP_INTERVAL_MS) return;
      const backup = await snapshot(db);
      const fingerprint = backupFingerprint(backup);
      if (!backupHasRecords(backup) || fingerprint === previous?.fingerprint) return;
      await uploadBackup(backup, owner, await getDeviceId(db));
      lastBackup.current = { fingerprint, at: Date.now() };
    },
    [db]
  );

  /** Whether a diary that has never synced may go into this account. */
  const mayStart = useCallback(
    async (owner: string) => confirmedOwner.current === owner || (await newestBackup(owner)) !== null,
    [newestBackup]
  );

  const syncOnce = useCallback(
    async (owner: string, force: boolean): Promise<SyncResult> => {
      const result = await syncDiary(db, {
        owner,
        cloud: supabaseCloud(owner),
        mayStart: () => mayStart(owner),
        onChanged: diaryChanged,
        keepBackup: async () => uploadBackup(await snapshot(db), owner, await getDeviceId(db), 'first-sync'),
      }).catch(async (e) => {
        // While syncing is broken, backups are the only copy off this device.
        const linked = await getLinkedOwner(db);
        if (linked ? linked === owner : await mayStart(owner)) await backUp(owner, false);
        throw e;
      });
      setProblem(
        result.status === 'confirm' ? 'confirm-account' : result.status === 'other-account' ? 'other-account' : null
      );
      setDeviceEmpty(result.status === 'empty');
      if (result.status === 'empty') {
        if (offerCheckedFor.current !== owner) {
          setRestoreOffer(await newestBackup(owner));
          offerCheckedFor.current = owner;
        }
      } else {
        setRestoreOffer(null);
        offerCheckedFor.current = null;
      }
      if (result.status === 'synced') {
        setLastSyncedAt(new Date());
        await backUp(owner, force);
      }
      return result;
    },
    [backUp, db, diaryChanged, mayStart, newestBackup]
  );

  /** Runs `task` once no sync is under way, and keeps others from starting until it ends. */
  const alone = useCallback(async (task: () => Promise<void>): Promise<void> => {
    while (running.current) await running.current;
    const run = task();
    const settled = run
      .catch(() => {})
      .finally(() => {
        running.current = null;
      });
    running.current = settled;
    await run;
  }, []);

  const sync = useCallback(
    async (force: boolean): Promise<void> => {
      if (!ownerId) return;
      if (running.current) {
        // Don't drop a request that arrives mid-sync: go again once it finishes.
        if (force) rerun.current = true;
        return running.current;
      }
      const run = async () => {
        do {
          rerun.current = false;
          if (force) setSyncing(true);
          try {
            const { warning } = await syncOnce(ownerId, force);
            if (warning) throw warning;
            setError(null);
            setOffline(false);
          } catch (e) {
            const message = messageOf(e);
            setOffline(isOffline(message));
            setError(isOffline(message) ? null : message);
          }
          force = true;
        } while (rerun.current);
      };
      running.current = run().finally(() => {
        running.current = null;
        setSyncing(false);
      });
      return running.current;
    },
    [ownerId, syncOnce]
  );

  useEffect(() => {
    if (!ownerId) return;
    const soon = () => void sync(false);
    const first = setTimeout(soon, 500);
    const timer = setInterval(soon, SYNC_INTERVAL_MS);
    // Coming back to the app, leaving it, or getting a signal are the moments that matter.
    const appState = AppState.addEventListener('change', soon);
    const onWeb = Platform.OS === 'web' && typeof window !== 'undefined';
    if (onWeb) window.addEventListener('online', soon);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      appState.remove();
      if (onWeb) window.removeEventListener('online', soon);
    };
  }, [ownerId, sync]);

  const confirmAccount = useCallback(async () => {
    confirmedOwner.current = ownerId;
    await sync(true);
  }, [ownerId, sync]);

  const joinThisAccount = useCallback(async () => {
    await alone(() => exclusive(db, forgetCloudCopy));
    await sync(true);
  }, [alone, db, sync]);

  const restore = useCallback(
    async (backup: Backup) => {
      await alone(async () => {
        if (ownerId) {
          // Hear about the other devices' changes first, so that the restore replaces those too.
          const { status } = await syncOnce(ownerId, false);
          if (status === 'other-account') {
            throw new Error('This device’s diary belongs to another account. Sort that out first, under Cloud backup.');
          }
          if (status === 'confirm') {
            throw new Error('First confirm that this is the right account for your diary, under Cloud backup.');
          }
          const current = await snapshot(db);
          if (backupHasRecords(current)) {
            await uploadBackup(current, ownerId, await getDeviceId(db), 'before-restore');
          }
        }
        await restoreBackup(db, backup);
        await diaryChanged();
      });
      await sync(true);
    },
    [alone, db, diaryChanged, ownerId, sync, syncOnce]
  );

  const erase = useCallback(async () => {
    await alone(async () => {
      await exclusive(db, eraseAllData);
      await supabase.auth.signOut({ scope: 'local' });
    });
    await diaryChanged();
  }, [alone, db, diaryChanged]);

  const syncNow = useCallback(() => sync(true), [sync]);

  const value = useMemo(
    () => ({
      session, sessionLoaded, syncing, lastSyncedAt, error, offline, problem, deviceEmpty, restoreOffer,
      diaryVersion, syncNow, confirmAccount, joinThisAccount, restore, erase,
    }),
    [
      session, sessionLoaded, syncing, lastSyncedAt, error, offline, problem, deviceEmpty, restoreOffer,
      diaryVersion, syncNow, confirmAccount, joinThisAccount, restore, erase,
    ]
  );
  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
}

export function useCloudSync(): CloudSyncValue {
  return useContext(CloudSyncContext);
}
