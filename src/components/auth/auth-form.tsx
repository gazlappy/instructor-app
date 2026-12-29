import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { GoogleButton } from '@/components/auth/google-button';
import { ThemedText } from '@/components/themed-text';
import { Field, FormInput } from '@/components/ui/form';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  MIN_PASSWORD_LENGTH,
  createAccount,
  sendPasswordReset,
  setNewPassword,
  signInWithPassword,
} from '@/lib/supabase';

const looksLikeEmail = (email: string) => /^\S+@\S+\.\S+$/.test(email.trim());

/** The website's red pill button, full width. */
export function AuthButton({
  label,
  busy,
  onPress,
}: {
  label: string;
  busy?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: theme.tint },
        (pressed || busy) && styles.pressed,
      ]}>
      {busy ? (
        <ActivityIndicator color={theme.onTint} />
      ) : (
        <ThemedText type="smallBold" style={{ color: theme.onTint }}>
          {label}
        </ThemedText>
      )}
    </Pressable>
  );
}

export function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={6}>
      <ThemedText type="smallBold" themeColor="tint">
        {label}
      </ThemedText>
    </Pressable>
  );
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <ThemedText type="small" themeColor="danger" accessibilityRole="alert">
      {text}
    </ThemedText>
  ) : null;
}

type Mode = 'signIn' | 'signUp' | 'forgot';

/**
 * Email-and-password sign-in, with "Forgot password?" and, where allowed, account creation.
 * Links in the emails it sends return to `redirectTo`.
 */
export function AuthForm({
  allowSignUp,
  redirectTo,
  signUpHint,
}: {
  allowSignUp: boolean;
  redirectTo: string;
  /** Shown above the create-account form, e.g. which email to use. */
  signUpHint?: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const switchTo = (next: Mode) => {
    setMode(next);
    setProblem(null);
    setNotice(null);
    setPassword('');
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    if (!looksLikeEmail(email)) {
      setProblem('Enter your email address.');
      return;
    }
    if (mode === 'forgot') {
      void run(async () => {
        const failure = await sendPasswordReset(email, redirectTo);
        setProblem(failure);
        if (!failure) {
          setNotice(
            `If ${email.trim()} has an account, we’ve emailed it a link to choose a new password. It can take a minute to arrive, so check your spam folder too.`
          );
        }
      });
      return;
    }
    if (!password) {
      setProblem('Enter your password.');
      return;
    }
    if (mode === 'signIn') {
      void run(async () => setProblem(await signInWithPassword(email, password)));
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setProblem(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    void run(async () => {
      const result = await createAccount(email, password, redirectTo);
      if ('error' in result) setProblem(result.error);
      else if ('alreadyRegistered' in result) {
        setMode('signIn');
        setPassword('');
        setProblem(null);
        setNotice(
          'You already have an account with that email. Sign in below, or tap “Forgot password?” if you’ve never set one.'
        );
      } else if (!result.signedIn) {
        setProblem(null);
        setNotice(
          `Nearly there: we’ve emailed ${email.trim()} a link to confirm it’s you. Tap it to finish, then you’re signed in.`
        );
      }
    });
  };

  const emailInput = (
    <Field label="Email">
      <FormInput
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="username"
        onSubmitEditing={submit}
      />
    </Field>
  );

  return (
    <View style={styles.form}>
      {mode === 'signUp' && signUpHint}
      {mode === 'forgot' && (
        <ThemedText type="small" themeColor="textSecondary">
          Enter your email and we’ll send you a link to choose a new password.
        </ThemedText>
      )}
      {emailInput}
      {mode !== 'forgot' && (
        <Field label={mode === 'signUp' ? `Choose a password (${MIN_PASSWORD_LENGTH}+ characters)` : 'Password'}>
          <FormInput
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
            textContentType={mode === 'signUp' ? 'newPassword' : 'password'}
            onSubmitEditing={submit}
          />
        </Field>
      )}
      {notice && <ThemedText type="small">{notice}</ThemedText>}
      <Problem text={problem} />
      <AuthButton
        label={mode === 'signIn' ? 'Sign in' : mode === 'signUp' ? 'Create account' : 'Email me a reset link'}
        busy={busy}
        onPress={submit}
      />
      {mode !== 'forgot' && <GoogleButton redirectTo={redirectTo} onProblem={setProblem} />}
      <View style={styles.links}>
        {mode === 'signIn' ? (
          <>
            <TextLink label="Forgot password?" onPress={() => switchTo('forgot')} />
            {allowSignUp && (
              <View style={styles.linkRow}>
                <ThemedText type="small" themeColor="textSecondary">
                  New here?
                </ThemedText>
                <TextLink label="Create your account" onPress={() => switchTo('signUp')} />
              </View>
            )}
          </>
        ) : (
          <TextLink label="Back to sign in" onPress={() => switchTo('signIn')} />
        )}
      </View>
    </View>
  );
}

/** Shown after following a reset link: the user is signed in and chooses a new password. */
export function NewPasswordForm({ email, onDone }: { email?: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    if (password.length < MIN_PASSWORD_LENGTH) {
      setProblem(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== again) {
      setProblem('The two passwords don’t match.');
      return;
    }
    setBusy(true);
    const failure = await setNewPassword(password);
    setBusy(false);
    if (failure) setProblem(failure);
    else onDone();
  };

  return (
    <View style={styles.form}>
      <ThemedText type="small" themeColor="textSecondary">
        {email ? `Choose a new password for ${email}.` : 'Choose a new password.'} You’ll use it with
        your email to sign in from now on.
      </ThemedText>
      <Field label={`New password (${MIN_PASSWORD_LENGTH}+ characters)`}>
        <FormInput
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          onSubmitEditing={save}
        />
      </Field>
      <Field label="Type it again">
        <FormInput
          value={again}
          onChangeText={setAgain}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          onSubmitEditing={save}
        />
      </Field>
      <Problem text={problem} />
      <AuthButton label="Save password" busy={busy} onPress={save} />
      <TextLink label="Not now" onPress={onDone} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: Spacing.three,
  },
  button: {
    minHeight: 48,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
  },
  pressed: {
    opacity: 0.8,
  },
  links: {
    gap: Spacing.two,
    alignItems: 'flex-start',
  },
  linkRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
});
