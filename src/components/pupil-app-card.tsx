import * as Clipboard from 'expo-clipboard';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { FormInput } from '@/components/ui/form';
import { Spacing } from '@/constants/theme';
import { setPupilEmail } from '@/db/queries';
import { type Student } from '@/db/types';
import { useAppSettings } from '@/hooks/app-settings';
import { useCloudSync } from '@/hooks/cloud-sync';
import { useTheme } from '@/hooks/use-theme';
import { confirmDestructive, showAlert } from '@/lib/alert';
import { PUPIL_SITE_URL } from '@/lib/supabase';

/** Invite a pupil to view their own lessons and progress in the pupil app. */
export function PupilAppCard({ student, onChange }: { student: Student; onChange: () => void }) {
  const db = useSQLiteContext();
  const theme = useTheme();
  const { settings } = useAppSettings();
  const { session, syncNow } = useCloudSync();
  const [email, setEmail] = useState(student.email ?? '');

  const inviteMessage =
    `Hi ${student.firstName}, you can now see your lessons and progress, practise for your theory test and read our driving guides` +
    `${settings.schoolName ? ` with ${settings.schoolName}` : ''} at ${PUPIL_SITE_URL}. ` +
    `The first time, tap "Create your account" and use this email: ${student.pupilEmail ?? email.trim()}`;

  const invite = async () => {
    const address = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(address)) {
      showAlert('Enter the pupil’s email address', 'They sign in to the pupil app with it.');
      return;
    }
    await setPupilEmail(db, student.id, address);
    onChange();
    await syncNow();
  };

  const remove = () =>
    confirmDestructive(
      'Remove pupil app access?',
      `${student.firstName} will no longer be able to see their lessons and progress, and what they saw is removed from the pupil app, their theory practice there included.`,
      'Remove access',
      async () => {
        await setPupilEmail(db, student.id, null);
        onChange();
        await syncNow();
      }
    );

  const copyInvite = async () => {
    await Clipboard.setStringAsync(inviteMessage);
    showAlert('Invite copied', 'Paste it into a text or WhatsApp to the pupil.');
  };

  return (
    <ThemedView type="backgroundElement" style={styles.card}>
      {student.pupilEmail ? (
        <>
          <ThemedText type="small">
            Invited as <ThemedText type="smallBold">{student.pupilEmail}</ThemedText>
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            They sign in at {PUPIL_SITE_URL.replace('https://', '')} to see their lessons, progress and
            lesson notes. Your private notes are never shared.
          </ThemedText>
          <View style={styles.buttons}>
            <Chip label="Copy invite message" selected onPress={copyInvite} />
            <Chip label="Remove access" onPress={remove} />
          </View>
        </>
      ) : session ? (
        <>
          <ThemedText type="small" themeColor="textSecondary">
            Let {student.firstName} see their own lessons and progress online.
          </ThemedText>
          <FormInput
            placeholder="Pupil’s email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            style={{ backgroundColor: theme.background }}
          />
          <View style={styles.buttons}>
            <Chip label="Invite to pupil app" selected onPress={invite} />
          </View>
        </>
      ) : (
        <ThemedText type="small" themeColor="textSecondary">
          To invite {student.firstName} to the pupil app, first sign in under Settings → Cloud backup & pupil app.
        </ThemedText>
      )}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
});
