import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

export const SUPABASE_URL = 'https://rqcpirygsctjngeozgtl.supabase.co';
// Publishable key: safe to ship. Row-level security decides what it can reach.
export const SUPABASE_KEY = 'sb_publishable_xNlIOQBjaYpSyo7MM3j6DQ_59DuRp9Y';

export const PUPIL_SITE_URL = 'https://pupils.devilsdriving.com';

/**
 * True when this page was opened from a "reset your password" email. Read before the
 * client starts, because it consumes the link's tokens and clears them from the address.
 */
export const OPENED_FOR_PASSWORD_RESET =
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  /type=recovery/.test(window.location.hash);

const TIME_LIMIT_MS = 3 * 60_000;

/**
 * Android and iOS set no time limit of their own, so a connection that dies silently would hold up
 * the request, and every later sync, until the app is restarted.
 */
const fetchWithLimit: typeof fetch = async (input, init) => {
  const controller = new AbortController();
  // Left running, since the reply may also stall partway.
  setTimeout(() => controller.abort(), TIME_LIMIT_MS);
  const cancel = () => controller.abort();
  if (init?.signal?.aborted) cancel();
  init?.signal?.addEventListener('abort', cancel);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && !init?.signal?.aborted) throw new TypeError('The connection timed out.');
    throw error;
  }
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  global: { fetch: fetchWithLimit },
  auth: {
    storage: Platform.OS === 'web' ? undefined : AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === 'web',
    // Sign-in links must work when opened in a different browser from the one that
    // asked for them (e.g. a mail app's built-in browser), which PKCE would refuse.
    flowType: 'implicit',
  },
});

const AUTH_STORAGE_KEY = 'sb-rqcpirygsctjngeozgtl-auth-token';

/**
 * Whether this device holds a sign-in, even one that can't be refreshed right now (offline,
 * or the server is down). The diary opens on this alone, so a dropped signal never locks it.
 */
export async function hasStoredSignIn(): Promise<boolean> {
  try {
    if (Platform.OS === 'web') {
      return typeof localStorage !== 'undefined' && localStorage.getItem(AUTH_STORAGE_KEY) !== null;
    }
    return (await AsyncStorage.getItem(AUTH_STORAGE_KEY)) !== null;
  } catch {
    return false;
  }
}

export const MIN_PASSWORD_LENGTH = 8;

/**
 * Where links in sign-up and password emails return to. The trailing slash matters: Supabase's
 * allowed addresses end in `/**`, and one that doesn't match falls back to the instructor app.
 */
export function authRedirect(fallback: string): string {
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : fallback;
  return `${origin}/`;
}

function friendly(message: string): string {
  if (/invalid login credentials/i.test(message)) {
    return 'That email and password don’t match. If you’ve only ever signed in with an emailed link, tap “Forgot password?” to set a password.';
  }
  if (/email not confirmed/i.test(message)) {
    return 'Confirm your email first: tap the link in the email we sent when you created your account.';
  }
  if (/rate limit|too many/i.test(message)) {
    return 'Too many attempts. Wait a few minutes and try again.';
  }
  if (/failed to fetch|network/i.test(message)) {
    return 'Couldn’t reach the server. Check your connection and try again.';
  }
  return message;
}

/** Signs in with email and password; returns a message to show, or null on success. */
export async function signInWithPassword(email: string, password: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  return error ? friendly(error.message) : null;
}

/** Whether Google sign-in is switched on for the project. Web only: it works by leaving the page. */
export async function googleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== 'web') return false;
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_KEY } });
    return response.ok && (await response.json()).external?.google === true;
  } catch {
    return false;
  }
}

/** Sends the browser to Google, which returns to `redirectTo` signed in. */
export async function signInWithGoogle(redirectTo: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  return error ? friendly(error.message) : null;
}

export type SignUpResult = { error: string } | { signedIn: boolean } | { alreadyRegistered: true };

/** Creates an account. Unless email confirmation is off, it only becomes usable from the emailed link. */
export async function createAccount(
  email: string,
  password: string,
  redirectTo: string
): Promise<SignUpResult> {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: redirectTo },
  });
  if (error) {
    if (/already registered|already exists/i.test(error.message)) return { alreadyRegistered: true };
    return { error: friendly(error.message) };
  }
  // Supabase hides whether an address is taken: an existing account comes back with no identities.
  if (data.user && data.user.identities?.length === 0) return { alreadyRegistered: true };
  return { signedIn: Boolean(data.session) };
}

/** Emails a link that opens the site ready to choose a new password. */
export async function sendPasswordReset(email: string, redirectTo: string): Promise<string | null> {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  return error ? friendly(error.message) : null;
}

export async function setNewPassword(password: string): Promise<string | null> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error && /different from the old/i.test(error.message)) {
    return 'That’s your current password. Choose a different one, or just carry on.';
  }
  return error ? friendly(error.message) : null;
}
