import { Link, type Href } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Mascot } from '@/components/brand';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { FormInput } from '@/components/ui/form';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { usePupilSession } from '@/hooks/pupil-session';
import { sendSignInLink } from '@/lib/supabase';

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
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setProblem('Enter the email address your instructor invited.');
      return;
    }
    setSending(true);
    const failure = await sendSignInLink(email, window.location.origin);
    setSending(false);
    if (failure) setProblem(`The sign-in email couldn’t be sent: ${failure}`);
    else {
      setProblem(null);
      setSentTo(email.trim());
    }
  };

  return (
    <>
      <Mascot />
      <ThemedText type="eyebrow">Pupil area</ThemedText>
      <ThemedText type="title">
        My driving <ThemedText type="title" themeColor="tint">lessons</ThemedText>
      </ThemedText>
      {sentTo ? (
        <>
          <ThemedText>Check your inbox at {sentTo}.</ThemedText>
          <ThemedText themeColor="textSecondary">
            Tap the link in the email to sign in. It can take a minute to arrive, so check your spam
            folder too.
          </ThemedText>
          <View style={styles.row}>
            <Chip label="Use a different email" onPress={() => setSentTo(null)} />
          </View>
        </>
      ) : (
        <>
          <ThemedText themeColor="textSecondary">
            See your lessons and progress, practise for your theory test, and read the driving guides.
            Enter the email your instructor invited and we’ll send you a sign-in link — no password
            needed.
          </ThemedText>
          <FormInput
            placeholder="Your email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={send}
          />
          {problem && <ThemedText themeColor="danger">{problem}</ThemedText>}
          <View style={styles.row}>
            <Chip label={sending ? 'Sending…' : 'Email me a sign-in link'} selected onPress={send} />
          </View>
        </>
      )}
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
