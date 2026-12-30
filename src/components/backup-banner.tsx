import { useRouter } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { IS_LIVE } from '@/db/sync/cloud';
import { useCloudSync } from '@/hooks/cloud-sync';

/** Says on the Schedule when the diary isn't reaching the cloud, or could be filled from it. */
export function BackupBanner() {
  const router = useRouter();
  const { session, restoreOffer, problem, error } = useCloudSync();

  const message = !session
    ? {
        title: 'Your diary is not backed up ››',
        body: 'If this browser’s data is cleared, everything is lost. Turn on cloud backup in Settings.',
      }
    : problem
      ? {
          title: 'Your diary is not syncing ››',
          body: 'Check which account this device should use, in Settings.',
        }
      : error
        ? { title: 'Your diary couldn’t sync ››', body: 'It is safe on this device. See Settings for details.' }
        : restoreOffer
          ? {
              title: 'Restore your diary from the cloud ››',
              body: 'This device is empty, but your cloud backup has your pupils and lessons.',
            }
          : null;
  if (!message) {
    return IS_LIVE ? null : (
      <ThemedText type="small" themeColor="textSecondary">
        Test copy: separate from your real diary.
      </ThemedText>
    );
  }

  return (
    <Pressable
      onPress={() => router.navigate({ pathname: '/settings', params: { open: 'CLOUD BACKUP & PUPIL APP' } })}
      style={({ pressed }) => pressed && styles.pressed}>
      <ThemedView type="backgroundElement" style={styles.banner}>
        <ThemedText type="smallBold" themeColor={restoreOffer ? 'tint' : 'danger'}>
          {message.title}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {message.body}
        </ThemedText>
      </ThemedView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.one,
    marginBottom: Spacing.two,
  },
  pressed: {
    opacity: 0.7,
  },
});
