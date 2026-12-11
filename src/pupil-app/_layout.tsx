import { useFonts } from 'expo-font';
import { Stack, ThemeProvider } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { BrandHeader } from '@/components/brand';
import { PupilNavBar } from '@/components/pupil/nav';
import { FONT_ASSETS } from '@/constants/fonts';
import { navigationTheme } from '@/constants/navigation-theme';
import { useAppColorScheme } from '@/hooks/app-settings';
import { PupilSessionProvider } from '@/hooks/pupil-session';

export default function PupilLayout() {
  const colorScheme = useAppColorScheme();
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  if (!fontsLoaded && !fontError) return null;
  return (
    <ThemeProvider value={navigationTheme(colorScheme)}>
      <PupilSessionProvider>
        <View style={styles.page}>
          <BrandHeader />
          <Stack screenOptions={{ headerShown: false, animation: 'none' }} />
        </View>
        <PupilNavBar />
      </PupilSessionProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
  },
});
