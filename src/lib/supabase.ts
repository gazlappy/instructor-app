import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

export const SUPABASE_URL = 'https://rqcpirygsctjngeozgtl.supabase.co';
// Publishable key: safe to ship. Row-level security decides what it can reach.
export const SUPABASE_KEY = 'sb_publishable_xNlIOQBjaYpSyo7MM3j6DQ_59DuRp9Y';

export const PUPIL_SITE_URL = 'https://pupils.devilsdriving.com';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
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

/** Emails a one-tap sign-in link that returns to `redirectTo`. */
export async function sendSignInLink(email: string, redirectTo: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim(),
    options: { emailRedirectTo: redirectTo },
  });
  return error ? error.message : null;
}
