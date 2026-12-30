import { useFocusEffect } from 'expo-router';
import { type SQLiteDatabase, useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';

import { useCloudSync } from '@/hooks/cloud-sync';

/**
 * Runs a query whenever the screen gains focus (so edits made on other
 * screens show up on return), whenever `deps` change, and whenever a sync brings
 * in changes from another device. Returns a `refresh` for after local mutations.
 */
export function useQuery<T>(
  query: (db: SQLiteDatabase) => Promise<T>,
  deps: readonly unknown[] = []
): { data: T | undefined; refresh: () => void } {
  const db = useSQLiteContext();
  const { diaryVersion } = useCloudSync();
  const [data, setData] = useState<T>();
  const [version, setVersion] = useState(0);
  // Callers pass inline query closures, so depend on the serialized deps
  // instead of the function identity to avoid refetching every render.
  const depsKey = JSON.stringify(deps);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      query(db).then((result) => {
        if (live) setData(result);
      });
      return () => {
        live = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [db, version, depsKey, diaryVersion])
  );

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { data, refresh };
}

/**
 * The last value that wasn't missing. Keeps a form and what has been typed in it on screen when
 * its record is deleted on another device.
 */
export function useLastPresent<T>(value: T | null | undefined): T | null {
  const [last, setLast] = useState<T | null>(value ?? null);
  if (value && value !== last) setLast(value);
  return value ?? last;
}
