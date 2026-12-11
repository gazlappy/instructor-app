import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { DISPLAY_FONT } from '@/constants/fonts';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** The website's header mark: the devil badge and "Devils Driving" with Driving in red. */
export function BrandMark({ onDark = false }: { onDark?: boolean }) {
  const theme = useTheme();
  return (
    <View style={styles.mark}>
      <View style={styles.badge}>
        <Image source={require('@/assets/images/brand/badge.png')} style={styles.badgeImage} />
      </View>
      <ThemedText style={[styles.wordmark, { color: onDark ? '#FFFFFF' : theme.text }]}>
        Devils <ThemedText style={[styles.wordmark, { color: theme.tint }]}>Driving</ThemedText>
      </ThemedText>
    </View>
  );
}

/** The website's ink header bar, full width, with the mark lined up with the content. */
export function BrandHeader() {
  const theme = useTheme();
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: theme.nav }}>
      <View style={styles.headerInner}>
        <BrandMark onDark />
      </View>
    </SafeAreaView>
  );
}

/** The 3D devil from the website hero, in its red-ringed circle. */
export function Mascot({ size = 140 }: { size?: number }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.mascot,
        { width: size, height: size, borderRadius: size / 2, borderColor: theme.tint },
      ]}>
      <Image source={require('@/assets/images/brand/mascot.jpg')} style={styles.mascotImage} />
    </View>
  );
}

const styles = StyleSheet.create({
  headerInner: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: 14,
  },
  mark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  badge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    padding: 3,
  },
  badgeImage: {
    width: '100%',
    height: '100%',
  },
  wordmark: {
    fontFamily: DISPLAY_FONT,
    fontSize: 20,
    lineHeight: 26,
  },
  mascot: {
    borderWidth: 5,
    overflow: 'hidden',
  },
  mascotImage: {
    width: '100%',
    height: '100%',
  },
});
