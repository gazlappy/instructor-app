import { usePathname, useRouter } from 'expo-router';
import { type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { ThemedText } from './themed-text';

import { Spacing } from '@/constants/theme';
import { emitTabReset } from '@/hooks/tab-reset';
import { useTheme } from '@/hooks/use-theme';

/** The five main sections, with the paths each one "owns" for active highlighting. */
export const NAV_ITEMS = [
  { href: '/', label: 'Schedule', owns: (p: string) => p === '/' || p.startsWith('/lesson') },
  { href: '/students', label: 'Students', owns: (p: string) => p.startsWith('/student') },
  { href: '/theory', label: 'Theory', owns: (p: string) => p.startsWith('/theory') },
  { href: '/help', label: 'Help', owns: (p: string) => p.startsWith('/help') },
  { href: '/settings', label: 'Settings', owns: (p: string) => p.startsWith('/settings') },
] as const;

/** Shared styling so the tab-group pill and the standalone bar look identical. */
export const navBarStyles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: Spacing.three,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    pointerEvents: 'box-none',
  },
  pill: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    elevation: 4,
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  button: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: 999,
  },
  pressed: {
    opacity: 0.7,
  },
});

/** Below this width the five sections only fit with less room around them. */
const NARROW = 430;

/** The bottom bar itself: an ink pill like the website's header. */
export function NavPill({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={navBarStyles.container} pointerEvents="box-none">
      <View style={[navBarStyles.pill, styles.pillEdge, { backgroundColor: theme.nav }]}>{children}</View>
    </View>
  );
}

/** How one section looks in the bar; the active one is a red pill, like the website's button. */
export function NavButtonFace({ label, active }: { label: ReactNode; active: boolean }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  return (
    <View style={[navBarStyles.button, width < NARROW && styles.narrow, active && { backgroundColor: theme.tint }]}>
      <ThemedText
        type={active ? 'smallBold' : 'small'}
        style={{ color: active ? theme.onTint : theme.navText }}>
        {label}
      </ThemedText>
    </View>
  );
}

export function NavButton({
  label,
  active,
  onPress,
}: {
  label: ReactNode;
  active: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => pressed && navBarStyles.pressed}>
      <NavButtonFace label={label} active={active} />
    </Pressable>
  );
}

/**
 * The bottom nav pill for screens outside the tab group (e.g. a student's
 * page), so the sections stay one tap away. Web only — native stack screens
 * keep the platform back button, and native tab screens use the system bar.
 */
export function GlobalNavBar() {
  const router = useRouter();
  const pathname = usePathname();
  if (Platform.OS !== 'web') return null;

  return (
    <NavPill>
      {NAV_ITEMS.map((item) => {
        const active = item.owns(pathname);
        return (
          <NavButton
            key={item.href}
            label={item.label}
            active={active}
            onPress={() => {
              router.navigate(item.href);
              // Re-tapping the section you're in returns it to its landing view.
              if (active) emitTabReset(item.href);
            }}
          />
        );
      })}
    </NavPill>
  );
}

const styles = StyleSheet.create({
  narrow: {
    paddingHorizontal: Spacing.two,
  },
  // Keeps the ink pill visible on the dark theme's ink background.
  pillEdge: {
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
});
