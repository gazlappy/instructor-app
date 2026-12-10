import { usePathname, useRouter, type Href } from 'expo-router';
import { Pressable, View } from 'react-native';

import { navBarStyles } from '@/components/nav-bar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { usePupilSession } from '@/hooks/pupil-session';
import { emitTabReset } from '@/hooks/tab-reset';

const PUPIL_NAV = [
  { href: '/', label: 'My lessons' },
  { href: '/theory', label: 'Theory' },
  { href: '/help', label: 'Help' },
] as const;

/** The pupil site's bottom pill, in the same style as the instructor app's. */
export function PupilNavBar() {
  const router = useRouter();
  const pathname = usePathname();
  const { state } = usePupilSession();
  if (state.status !== 'ready' || pathname === '/privacy') return null;

  return (
    <View style={navBarStyles.container} pointerEvents="box-none">
      <ThemedView type="backgroundElement" style={navBarStyles.pill}>
        {PUPIL_NAV.map((item) => {
          const active = pathname === item.href;
          return (
            <Pressable
              key={item.href}
              onPress={() => {
                router.navigate(item.href as Href);
                if (active) emitTabReset(item.href);
              }}
              style={({ pressed }) => pressed && navBarStyles.pressed}>
              <ThemedView
                type={active ? 'backgroundSelected' : 'backgroundElement'}
                style={navBarStyles.button}>
                <ThemedText type="small" themeColor={active ? 'tint' : 'textSecondary'}>
                  {item.label}
                </ThemedText>
              </ThemedView>
            </Pressable>
          );
        })}
      </ThemedView>
    </View>
  );
}
