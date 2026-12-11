import { useRouter } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { useCloudSync } from '@/hooks/cloud-sync';

/** Nags on the Schedule until the diary is backed up, and points an empty device at its backup. */
export function BackupBanner() {
  const router = useRouter();
  const { session, restoreOffer } = useCloudSync();
  if (session && !restoreOffer) return null;

  return (
    <Pressable
      onPress={() => router.navigate({ pathname: '/settings', params: { open: 'CLOUD BACKUP & PUPIL APP' } })}
      style={({ pressed }) => pressed && styles.pressed}>
      <ThemedView type="backgroundElement" style={styles.banner}>
        <ThemedText type="smallBold" themeColor={restoreOffer ? 'tint' : 'danger'}>
          {restoreOffer ? 'Restore your diary from the cloud ››' : 'Your diary is not backed up ››'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {restoreOffer
            ? 'This device is empty, but your cloud backup has your pupils and lessons.'
            : 'If this browser’s data is cleared, everything is lost. Turn on cloud backup in Settings.'}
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
