import { useFonts } from 'expo-font';
import { Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteProvider, type SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import '@/lib/database-release';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { InstructorGate, PasswordResetGate } from '@/components/auth/instructor-gate';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { DISPLAY_FONT, FONT_ASSETS } from '@/constants/fonts';
import { navigationTheme } from '@/constants/navigation-theme';
import { Colors, Spacing } from '@/constants/theme';
import { installGate } from '@/db/exclusive';
import { DATABASE_NAME, migrateDb } from '@/db/schema';
import { AppSettingsProvider, useAppColorScheme } from '@/hooks/app-settings';
import { CloudSyncProvider } from '@/hooks/cloud-sync';
import { canRetryDatabase, resetDatabaseRetries, retryDatabase } from '@/lib/database-retry';

SplashScreen.preventAutoHideAsync();

function ThemedNavigator() {
  const colorScheme = useAppColorScheme();

  return (
    <ThemeProvider value={navigationTheme(colorScheme)}>
      <AnimatedSplashOverlay />
      <InstructorGate>
        <Stack
        screenOptions={{
          // The website's ink header bar.
          headerStyle: { backgroundColor: Colors[colorScheme === 'dark' ? 'dark' : 'light'].nav },
          headerTintColor: '#FFFFFF',
          headerTitleStyle: { fontFamily: DISPLAY_FONT },
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="student/new" options={{ title: 'New student', presentation: 'modal' }} />
        <Stack.Screen name="student/[id]/index" options={{ title: 'Student' }} />
        <Stack.Screen name="student/[id]/edit" options={{ title: 'Edit student', presentation: 'modal' }} />
        <Stack.Screen name="student/[id]/mock-test" options={{ title: 'Mock test', presentation: 'modal' }} />
        <Stack.Screen name="lesson/new" options={{ title: 'New lesson', presentation: 'modal' }} />
        <Stack.Screen name="lesson/[id]" options={{ title: 'Lesson', presentation: 'modal' }} />
        <Stack.Screen name="lesson/recap" options={{ title: 'Lesson recap', presentation: 'modal' }} />
        </Stack>
      </InstructorGate>
    </ThemeProvider>
  );
}

async function openDatabase(db: SQLiteDatabase) {
  installGate(db);
  await migrateDb(db);
  resetDatabaseRetries();
}

/** Shown when the on-device database can't be opened, most often because another tab has it. */
function DatabaseUnavailable({ error }: { error: Error }) {
  // Chrome's wording, then Safari's.
  const otherTab = /access handle|NoModificationAllowed|locked|invalid (vfs )?state|invalidstate/i.test(error.message);
  const [retrying] = useState(() => otherTab && canRetryDatabase());

  useEffect(() => (retrying ? retryDatabase() : undefined), [retrying]);

  const tryAgain = () => {
    resetDatabaseRetries();
    window.location.reload();
  };

  if (retrying) {
    return (
      <ThemedView style={styles.unavailable}>
        <ThemedText themeColor="textSecondary">Opening your diary…</ThemedText>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.unavailable}>
      <View style={styles.unavailableCard}>
        <ThemedText type="subtitle">
          {otherTab ? 'Instructor Pro is open in another tab' : 'Couldn’t open your data'}
        </ThemedText>
        <ThemedText themeColor="textSecondary">
          {otherTab
            ? 'Your diary can only be open in one tab at a time. If you came here from a sign-in email, you’re now signed in, so switch back to your other tab. Otherwise, close the other tab and try again.'
            : error.message}
        </ThemedText>
        <View style={styles.unavailableButtons}>
          <Chip label="Try again" selected onPress={tryAgain} />
        </View>
      </View>
    </ThemedView>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  const [dbError, setDbError] = useState<Error | null>(null);
  // The provider reports the error during render, so defer the state update.
  const onDbError = useCallback((error: Error) => {
    queueMicrotask(() => setDbError((current) => current ?? error));
  }, []);

  if (!fontsLoaded && !fontError) return null;

  return (
    <PasswordResetGate>
      {dbError ? (
        <DatabaseUnavailable error={dbError} />
      ) : (
        <SQLiteProvider databaseName={DATABASE_NAME} onInit={openDatabase} onError={onDbError}>
          <AppSettingsProvider>
            <CloudSyncProvider>
              <ThemedNavigator />
            </CloudSyncProvider>
          </AppSettingsProvider>
        </SQLiteProvider>
      )}
    </PasswordResetGate>
  );
}

const styles = StyleSheet.create({
  unavailable: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  unavailableCard: {
    maxWidth: 480,
    gap: Spacing.three,
  },
  unavailableButtons: {
    flexDirection: 'row',
  },
});
