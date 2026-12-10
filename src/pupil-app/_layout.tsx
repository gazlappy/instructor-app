import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';

import { PupilNavBar } from '@/components/pupil/nav';
import { useAppColorScheme } from '@/hooks/app-settings';
import { PupilSessionProvider } from '@/hooks/pupil-session';

export default function PupilLayout() {
  const colorScheme = useAppColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <PupilSessionProvider>
        <Stack screenOptions={{ headerShown: false, animation: 'none' }} />
        <PupilNavBar />
      </PupilSessionProvider>
    </ThemeProvider>
  );
}
