import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AuthForm, NewPasswordForm } from '@/components/auth/auth-form';
import { BrandHeader, Mascot } from '@/components/brand';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useCloudSync } from '@/hooks/cloud-sync';
import { usePasswordRecovery } from '@/hooks/password-recovery';
import { authRedirect, hasStoredSignIn } from '@/lib/supabase';

const INSTRUCTOR_SITE_URL = 'https://app.devilsdriving.com';

function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <ThemedView style={styles.screen}>
      <BrandHeader />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.column}>{children}</View>
      </ScrollView>
    </ThemedView>
  );
}

/**
 * The instructor app opens only for a signed-in instructor, so the diary is always backed up.
 * A sign-in stored on the device is enough: it can't be checked offline, and the diary must
 * still open with no signal.
 */
export function InstructorGate({ children }: { children: ReactNode }) {
  const { session, sessionLoaded } = useCloudSync();
  const { recovering, finish } = usePasswordRecovery();
  const [stored, setStored] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    hasStoredSignIn().then((result) => live && setStored(result));
    return () => {
      live = false;
    };
  }, [session]);

  if (!sessionLoaded || stored === null) return null;

  if (session && recovering) {
    return (
      <AuthScreen>
        <ThemedText type="eyebrow">Instructor Pro</ThemedText>
        <ThemedText type="subtitle">Choose a new password</ThemedText>
        <NewPasswordForm email={session.user.email} onDone={finish} />
      </AuthScreen>
    );
  }

  if (session || stored) return children;

  return (
    <AuthScreen>
      <Mascot size={112} />
      <ThemedText type="eyebrow">Instructor Pro</ThemedText>
      <ThemedText type="title">Sign in</ThemedText>
      <ThemedText themeColor="textSecondary">
        Your diary, pupils and progress. Signing in keeps your whole diary backed up to the cloud.
      </ThemedText>
      <AuthForm allowSignUp={false} redirectTo={authRedirect(INSTRUCTOR_SITE_URL)} />
      <ThemedText type="small" themeColor="textSecondary">
        Signed in before with an emailed link? Tap “Forgot password?” to set a password for the
        same email.
      </ThemedText>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  scroll: {
    padding: Spacing.three,
    paddingTop: Spacing.five,
    paddingBottom: Spacing.six,
  },
  column: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    gap: Spacing.three,
  },
});
