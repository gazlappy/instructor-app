import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { Spacing } from '@/constants/theme';
import { clearAssistantNotices, listAssistantNotices } from '@/db/queries';
import { useQuery } from '@/db/use-query';
import { useCloudSync } from '@/hooks/cloud-sync';

/** Lists what the assistant booked, moved or couldn't, until the instructor has seen it. */
export function AssistantBanner() {
  const db = useSQLiteContext();
  const { diaryVersion } = useCloudSync();
  const { data: notices, refresh } = useQuery((db) => listAssistantNotices(db), [diaryVersion]);
  if (!notices?.length) return null;

  const dismiss = async () => {
    await clearAssistantNotices(db);
    refresh();
  };

  return (
    <ThemedView type="backgroundElement" style={styles.banner}>
      <ThemedText type="smallBold" themeColor="tint">
        From your assistant
      </ThemedText>
      {notices.map((notice, index) => (
        <ThemedText key={index} type="small">
          {notice}
        </ThemedText>
      ))}
      <View style={styles.actions}>
        <Chip label="OK" onPress={dismiss} />
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.one,
    marginBottom: Spacing.two,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
