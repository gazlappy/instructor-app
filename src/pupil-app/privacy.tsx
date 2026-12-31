import { Link, type Href } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MaxContentWidth, Spacing } from '@/constants/theme';

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: 'Who looks after your information',
    body: [
      'Devils Driving, your driving school, decides what is shared here and why. Questions about your information go to your instructor.',
    ],
  },
  {
    heading: 'What this site shows you',
    body: [
      'Everything your driving school holds about you as a pupil: your name and contact details, pickup address, date of birth, licence number, the email address you sign in with, your booked and past lessons (date, time, test time, type, pickup point, and whether one was cancelled), your progress through the driving syllabus, the notes your instructor writes for you after a lesson, your mock test results, and your theory and practical test dates and centre.',
      'When you practise for your theory test here, your scores and the questions you got wrong are saved to your record too.',
      'The only things not shown are your instructor’s own diary and the private working notes they keep for themselves.',
    ],
  },
  {
    heading: 'Why we use it',
    body: [
      'So you can see your own record, follow your lessons and progress, and practise between lessons. We rely on our legitimate interest in teaching you to drive, and on the lessons you have agreed to take with us. Nothing here is used for marketing, and it is never sold.',
    ],
  },
  {
    heading: 'Who else handles it',
    body: [
      'Supabase stores it, in a data centre in London, and runs the sign-in. Resend sends your account emails (confirming your address, resetting your password), from Ireland. Cloudflare serves this website. Each handles your information only on our instructions, under their data processing terms.',
      'If you choose “Continue with Google”, Google confirms who you are and passes us your name, email address and profile picture, which Supabase keeps with your sign-in account. Google learns that you signed in here, but not what is on your record.',
      'Your instructor also uses an AI assistant, provided by Meta through its Muse service, to help run the school. Whether or not you use this site, when your instructor asks it to, it can read your name, your lessons and the notes written for you after them, your syllabus progress, your mock test and theory practice results, and your test dates and centre. It is not given your date of birth, licence number, address, pickup points or contact details, or your instructor’s private notes. When your instructor asks it to, it can also book a lesson for you, add one you have already had, move or cancel one, change its length or type, or mark it as completed or missed; it cannot change anything else on your record. Meta handles what it reads under the Muse Privacy Policy (muse.ai/privacy).',
      'Apart from those services, only you and your driving school can see your records. Other pupils cannot, and you cannot see theirs.',
    ],
  },
  {
    heading: 'How long we keep it',
    body: [
      'While you have access to this site. When your instructor removes your access, you can no longer see your record here, and your theory practice, contact details, date of birth, licence number and pickup points are deleted from this site the next time your instructor’s app updates, usually within a minute. Your name, lessons, progress, mock tests and test dates stay in the copy the assistant above can read until the school deletes your record. Your sign-in account itself — your email address and your password, stored only in scrambled form that nobody can read — is deleted when you ask. Your driving school keeps its own lesson records separately, as any business must. They are held on your instructor’s devices and, so that those stay in step, in a private copy with Supabase in London, which includes your instructor’s own notes. Only the school can open that copy or its backups. If the school deletes your record, your details and your theory practice are cleared from both within about 90 days.',
    ],
  },
  {
    heading: 'Your rights',
    body: [
      'You can ask to see the information we hold about you, have it corrected, or have it deleted, and you can object to how we use it. Ask your instructor and we will respond within one month.',
      'If you are unhappy with how we have handled your information, you can complain to the Information Commissioner’s Office (ico.org.uk).',
    ],
  },
  {
    heading: 'Cookies',
    body: [
      'This site stores your sign-in in your browser so you stay signed in. It uses no advertising or tracking cookies.',
    ],
  },
];

export default function Privacy() {
  return (
    <ThemedView style={styles.screen}>
      <SafeAreaView edges={['top']} style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <Link href={'/' as Href}>
            <ThemedText type="link">‹ Back</ThemedText>
          </Link>
          <ThemedText type="subtitle">Your privacy</ThemedText>
          {SECTIONS.map((section) => (
            <View key={section.heading} style={styles.section}>
              <ThemedText type="smallBold">{section.heading}</ThemedText>
              {section.body.map((paragraph) => (
                <ThemedText key={paragraph} type="small" themeColor="textSecondary">
                  {paragraph}
                </ThemedText>
              ))}
            </View>
          ))}
          <ThemedText type="small" themeColor="textSecondary">
            Last updated 30 December 2026.
          </ThemedText>
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  safe: {
    flex: 1,
    maxWidth: MaxContentWidth,
  },
  scroll: {
    padding: Spacing.three,
    paddingTop: Spacing.five,
    gap: Spacing.three,
  },
  section: {
    gap: Spacing.one,
  },
});
