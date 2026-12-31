import { Platform } from 'react-native';

import { type LessonRequest, REQUEST_ACTIONS } from '../lesson-requests';
import { type Cloud, type PullReply, type PushReply } from './engine';

import { supabase } from '@/lib/supabase';

const TIMEOUT_MS = 60_000;

/**
 * False on localhost and preview sites. They sign in to the same account, so they get a diary of
 * their own and never touch the real one, its backups, or what pupils and helpers see.
 */
export const IS_LIVE =
  Platform.OS !== 'web' || (typeof window !== 'undefined' && window.location.host === 'app.devilsdriving.com');

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  // Without a limit, a connection that dies silently would hold up every later sync.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const { data, error } = await supabase.rpc(name, args).abortSignal(controller.signal);
    if (error) throw new Error(controller.signal.aborted ? 'The connection timed out.' : error.message);
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function supabaseCloud(owner: string): Cloud {
  const space = IS_LIVE ? 'live' : 'test';
  return {
    pull: (epoch, cursor) =>
      call<PullReply>('pull_diary', { p_owner: owner, p_space: space, p_epoch: epoch, p_cursor: cursor }),
    push: (epoch, cursor, device, changes, outcomes = []) =>
      call<PushReply>('push_diary', {
        p_owner: owner,
        p_space: space,
        p_epoch: epoch,
        p_cursor: cursor,
        p_device: device,
        p_changes: changes.map(({ kind, uid, data, deleted, cause, changedAt }) => ({
          kind, uid, data, deleted, cause, changedAt,
        })),
        p_outcomes: outcomes,
      }),
    live: IS_LIVE
      ? {
          publish: async () => {
            await call('publish_diary', { p_owner: owner });
          },
          claim: async (device, cursor) => {
            const requests = await call<(LessonRequest & { created_at: string })[]>('claim_lesson_requests', {
              p_owner: owner,
              p_device: device,
              p_cursor: cursor,
              // The last says that this version keeps the test time of a driving test.
              p_actions: [...REQUEST_ACTIONS, 'test_time'],
            });
            return requests.sort((a, b) => a.created_at.localeCompare(b.created_at));
          },
        }
      : undefined,
  };
}
