import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { googleSignInAvailable, signInWithGoogle } from '@/lib/supabase';

function GoogleLogo() {
  return (
    <Svg width={18} height={18} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

/** "Continue with Google", shown only while Google sign-in is switched on in Supabase. */
export function GoogleButton({
  redirectTo,
  onProblem,
}: {
  redirectTo: string;
  onProblem: (message: string | null) => void;
}) {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    googleSignInAvailable().then((result) => live && setAvailable(result));
    return () => {
      live = false;
    };
  }, []);

  if (!available) return null;

  const onPress = async () => {
    onProblem(null);
    setBusy(true);
    const failure = await signInWithGoogle(redirectTo);
    // On success the browser is already leaving for Google.
    if (failure) {
      setBusy(false);
      onProblem(failure);
    }
  };

  return (
    <View style={styles.group}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.or}>
        or
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={onPress}
        style={({ pressed }) => [styles.button, (pressed || busy) && styles.pressed]}>
        {busy ? <ActivityIndicator color="#1F1F1F" /> : <GoogleLogo />}
        <ThemedText type="smallBold" style={styles.label}>
          Continue with Google
        </ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: Spacing.three,
  },
  or: {
    textAlign: 'center',
  },
  // Google's own colours for this button, the same in light and dark.
  button: {
    minHeight: 48,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#747775',
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
  },
  label: {
    color: '#1F1F1F',
  },
  pressed: {
    opacity: 0.8,
  },
});
