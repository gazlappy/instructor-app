import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';

import { useAppColorScheme } from '@/hooks/app-settings';

export default function PupilLayout() {
  const colorScheme = useAppColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
