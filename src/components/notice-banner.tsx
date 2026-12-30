import { useSQLiteContext } from 'expo-sqlite';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { Spacing } from '@/constants/theme';
import { dismissNotices, listNotices } from '@/db/sync/notices';
import { useQuery } from '@/db/use-query';

const TITLES = {
  assistant: 'From your assistant',
  sync: 'Changed on two devices',
};

/** What an assistant did to the diary, and what two devices disagreed on, until it has been seen. */
export function NoticeBanner() {
  const db = useSQLiteContext();
  const { data: notices, refresh } = useQuery((db) => listNotices(db));

  return (['assistant', 'sync'] as const).map((from) => {
    const shown = (notices ?? []).filter((n) => n.from === from);
    if (shown.length === 0) return null;
    const dismiss = async () => {
      await dismissNotices(db, shown.map((n) => n.key));
      refresh();
    };
    return (
      <ThemedView key={from} type="backgroundElement" style={styles.banner}>
        <ThemedText type="smallBold" themeColor="tint">
          {TITLES[from]}
        </ThemedText>
        <ScrollView style={styles.lines} contentContainerStyle={styles.linesContent}>
          {shown.flatMap((n) =>
            n.lines.map((line, index) => (
              <ThemedText key={`${n.key}-${index}`} type="small">
                {line}
              </ThemedText>
            ))
          )}
        </ScrollView>
        <View style={styles.actions}>
          <Chip label="OK" onPress={dismiss} />
        </View>
      </ThemedView>
    );
  });
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.one,
    marginBottom: Spacing.two,
  },
  lines: {
    maxHeight: 180,
  },
  linesContent: {
    gap: Spacing.one,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
