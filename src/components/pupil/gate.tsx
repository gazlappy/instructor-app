import { Link, type Href } from 'expo-router';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthForm, NewPasswordForm } from '@/components/auth/auth-form';
import { Mascot } from '@/components/brand';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { usePupilSession } from '@/hooks/pupil-session';
import { PUPIL_SITE_URL, authRedirect } from '@/lib/supabase';

export function PrivacyLink() {
  return (
    <Link href={'/privacy' as Href}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.underline}>
        How we use your information
      </ThemedText>
    </Link>
  );
}

function SignIn() {
  return (
    <>
      <Mascot />
      <ThemedText type="eyebrow">Pupil area</ThemedText>
      <ThemedText type="title">
        My driving <ThemedText type="title" themeColor="tint">lessons</ThemedText>
      </ThemedText>
      <ThemedText themeColor="textSecondary">
        See your lessons and progress, practise for your theory test, and read the driving guides.
      </ThemedText>
      <AuthForm
        allowSignUp
        redirectTo={authRedirect(PUPIL_SITE_URL)}
        signUpHint={
          <ThemedText type="small" themeColor="textSecondary">
            Use the email address your instructor invited, so we can find your lessons.
          </ThemedText>
        }
      />
    </>
  );
}

/** What every pupil page shows until a signed-in, invited pupil's records have loaded. */
export function PupilGate() {
  const { state, signOut } = usePupilSession();

  let content;
  if (state.status === 'loading' || state.status === 'ready') {
    content = <ActivityIndicator style={styles.spinner} />;
  } else if (state.status === 'signedOut') {
    content = <SignIn />;
  } else if (state.status === 'setPassword') {
    content = (
      <>
        <ThemedText type="eyebrow">Pupil area</ThemedText>
        <ThemedText type="subtitle">Choose a new password</ThemedText>
        <NewPasswordForm email={state.email} onDone={state.finish} />
      </>
    );
  } else if (state.status === 'error') {
    content = (
      <>
        <ThemedText type="subtitle">Something went wrong</ThemedText>
        <ThemedText themeColor="textSecondary">{state.message}</ThemedText>
      </>
    );
  } else {
    content = (
      <>
        <ThemedText type="subtitle">Not set up yet</ThemedText>
        <ThemedText themeColor="textSecondary">
          {state.email} hasn’t been invited by an instructor yet. Ask your instructor to invite this
          email address, then sign in again.
        </ThemedText>
        <View style={styles.row}>
          <Chip label="Sign out" onPress={signOut} />
        </View>
      </>
    );
  }

  return (
    <ThemedView style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.card}>
            {content}
            {state.status !== 'loading' && <PrivacyLink />}
          </View>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  safe: {
    flex: 1,
    maxWidth: MaxContentWidth,
  },
  scroll: {
    padding: Spacing.three,
    paddingTop: Spacing.five,
  },
  card: {
    gap: Spacing.three,
    maxWidth: 480,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  spinner: {
    marginTop: Spacing.six,
  },
  underline: {
    textDecorationLine: 'underline',
  },
});
