import { useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useSQLiteContext } from 'expo-sqlite';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SyllabusEditor } from '@/components/syllabus-editor';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Chip } from '@/components/ui/chip';
import { FormInput } from '@/components/ui/form';
import { Stepper } from '@/components/ui/stepper';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { createBackup, getSchemaVersion, validateBackup } from '@/db/backup';
import { type CloudBackupInfo, fetchBackup, listBackups } from '@/db/cloud-backup';
import { createInstructor, listInstructors, setInstructorArchived, updateInstructor } from '@/db/queries';
import { seedSampleStudents } from '@/db/sample-data';
import { exclusive } from '@/db/exclusive';
import { IS_LIVE } from '@/db/sync/cloud';
import {
  CURRENCY_OPTIONS,
  DURATION_CANDIDATES,
  HOURLY_RATE_OPTIONS,
  sameSetting,
  SLOT_INTERVAL_OPTIONS,
  type AppSettings,
  type StudentSort,
  type ThemePreference,
  type WeekStart,
} from '@/db/settings';
import { INSTRUCTOR_COLORS, type Instructor, type LessonType } from '@/db/types';
import { useQuery } from '@/db/use-query';
import { useAppSettings } from '@/hooks/app-settings';
import { useCloudSync } from '@/hooks/cloud-sync';
import { useTabReset } from '@/hooks/tab-reset';
import { useTheme } from '@/hooks/use-theme';
import { confirmDestructive, showAlert } from '@/lib/alert';
import { pickBackupFile, saveBackupFile } from '@/lib/backup-io';
import { formatMinutes, todayKey } from '@/lib/dates';
import { PUPIL_SITE_URL, supabase } from '@/lib/supabase';

const DAY_START_OPTIONS = Array.from({ length: 17 }, (_, i) => 4 * 60 + i * 30); // 04:00–12:00
const DAY_END_OPTIONS = Array.from({ length: 22 }, (_, i) => 13 * 60 + i * 30); // 13:00–23:30

const THEME_LABELS: Record<ThemePreference, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const WEEK_START_LABELS: Record<WeekStart, string> = { monday: 'Mon', sunday: 'Sun' };
const LESSON_TYPE_SHORT: Record<LessonType, string> = { lesson: 'Lesson', mock_test: 'Mock', driving_test: 'Test' };
const STUDENT_SORT_LABELS: Record<StudentSort, string> = { name: 'Name', nextLesson: 'Next lesson' };

// --- building blocks ---

/** Accordion state shared by all sections: opening one closes the others. */
const AccordionContext = createContext<{ open: string | null; toggle: (title: string) => void }>({
  open: null,
  toggle: () => {},
});

/** Collapsible section, closed by default to keep the screen tidy. */
function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  const { open, toggle } = useContext(AccordionContext);
  const isOpen = open === title;
  const theme = useTheme();

  return (
    <View>
      <Pressable
        onPress={() => toggle(title)}
        style={({ pressed }) => [styles.sectionToggle, pressed && styles.pressed]}>
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={14}
          weight="bold"
          tintColor={theme.textSecondary}
          style={{ transform: [{ rotate: isOpen ? '90deg' : '0deg' }] }}
        />
        <ThemedText type="smallBold" themeColor="textSecondary">
          {title}
        </ThemedText>
      </Pressable>
      {isOpen && (
        <Animated.View entering={FadeIn.duration(150)} style={styles.sectionBody}>
          {children}
        </Animated.View>
      )}
    </View>
  );
}

function SettingRow({
  label,
  first,
  stack,
  children,
}: {
  label: string;
  first?: boolean;
  /** Render the control below the label (for wide controls like chip grids). */
  stack?: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        stack ? styles.settingRowStacked : styles.settingRow,
        !first && { borderTopColor: theme.backgroundSelected, borderTopWidth: StyleSheet.hairlineWidth },
      ]}>
      <ThemedText type="small" style={styles.settingLabel}>
        {label}
      </ThemedText>
      {children}
    </View>
  );
}

function ChipGroup<T extends string>({
  labels,
  value,
  onChange,
}: {
  labels: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.chipRow}>
      {(Object.keys(labels) as T[]).map((option) => (
        <Chip key={option} label={labels[option]} selected={value === option} onPress={() => onChange(option)} />
      ))}
    </View>
  );
}

function SettingSwitch({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  const theme = useTheme();
  return (
    <Switch
      value={value}
      onValueChange={onChange}
      trackColor={{ true: theme.tint, false: theme.backgroundSelected }}
    />
  );
}

// --- the draft-based settings form ---

interface SettingsDraft {
  draft: AppSettings;
  dirty: boolean;
  justSaved: boolean;
  set: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  onSave: () => Promise<void>;
  onDiscard: () => void;
}

const NO_EDITS = { values: {}, opened: {} };

/** Draft edits staged on top of the stored settings; nothing applies until saved. */
function useSettingsDraft(): SettingsDraft {
  const { settings, save } = useAppSettings();
  // Only edited fields live here; everything else follows the stored settings. `opened` is what each
  // was before it was edited: another device may change it meanwhile.
  const [edits, setEdits] = useState<{ values: Partial<AppSettings>; opened: Partial<AppSettings> }>(NO_EDITS);
  const [justSaved, setJustSaved] = useState(false);

  const draft: AppSettings = { ...settings, ...edits.values };
  const dirty = (Object.keys(edits.values) as (keyof AppSettings)[]).some(
    (key) => !sameSetting(edits.values[key], settings[key])
  );

  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setJustSaved(false);
    setEdits((current) => {
      const before = key in current.opened ? current.opened[key] : settings[key];
      const values = { ...current.values, [key]: value };
      const opened = { ...current.opened, [key]: before };
      if (sameSetting(value, before)) {
        // Set back to what it was: not an edit any more, so it follows the stored setting again.
        delete values[key];
        delete opened[key];
      }
      return { values, opened };
    });
  };

  const onSave = async () => {
    await save(edits.values, edits.opened);
    setEdits(NO_EDITS);
    setJustSaved(true);
  };

  const onDiscard = () => {
    setEdits(NO_EDITS);
    setJustSaved(false);
  };

  return { draft, dirty, justSaved, set, onSave, onDiscard };
}

function SettingsForm({ form }: { form: SettingsDraft }) {
  const { draft, set } = form;
  const theme = useTheme();
  const [blockHours, setBlockHours] = useState('');
  const [blockPrice, setBlockPrice] = useState('');

  const toggleDuration = (minutes: number) => {
    const enabled = new Set(draft.durationOptions);
    if (enabled.has(minutes)) enabled.delete(minutes);
    else enabled.add(minutes);
    if (enabled.size === 0) return; // keep at least one length offered
    const list = [...enabled].sort((a, b) => a - b);
    set('durationOptions', list);
    if (!list.includes(draft.defaultDurationMinutes)) set('defaultDurationMinutes', list[0]);
  };

  const addBlockPrice = () => {
    const hours = Number(blockHours);
    const price = Number(blockPrice);
    if (!Number.isFinite(hours) || hours <= 0 || !Number.isFinite(price) || price <= 0) {
      showAlert('Enter hours and price', 'Both must be numbers greater than zero, e.g. 10 hours for 320.');
      return;
    }
    const next = [...draft.blockPrices.filter((b) => b.hours !== hours), { hours, price }].sort(
      (a, b) => a.hours - b.hours
    );
    set('blockPrices', next);
    setBlockHours('');
    setBlockPrice('');
  };

  const defaultDurationChoices = [...draft.durationOptions].sort((a, b) => a - b);

  return (
    <>
      <SettingsSection title="GENERAL">
        <ThemedView type="backgroundElement" style={styles.settingsCard}>
          <SettingRow label="School name" first>
            <FormInput
              placeholder="Add name"
              value={draft.schoolName}
              onChangeText={(text) => set('schoolName', text)}
              style={[styles.settingInput, { backgroundColor: theme.background }]}
            />
          </SettingRow>
          <SettingRow label="Appearance">
            <ChipGroup labels={THEME_LABELS} value={draft.theme} onChange={(v) => set('theme', v)} />
          </SettingRow>
          <SettingRow label="Week starts">
            <ChipGroup labels={WEEK_START_LABELS} value={draft.weekStart} onChange={(v) => set('weekStart', v)} />
          </SettingRow>
          <SettingRow label="12-hour time">
            <SettingSwitch value={draft.use12HourTime} onChange={(v) => set('use12HourTime', v)} />
          </SettingRow>
        </ThemedView>
      </SettingsSection>

      <SettingsSection title="LESSONS">
        <ThemedView type="backgroundElement" style={styles.settingsCard}>
          <SettingRow label="Durations offered" first stack>
            <View style={styles.chipWrap}>
              {DURATION_CANDIDATES.map((minutes) => (
                <Chip
                  key={minutes}
                  label={`${minutes}`}
                  selected={draft.durationOptions.includes(minutes)}
                  onPress={() => toggleDuration(minutes)}
                />
              ))}
            </View>
            <ThemedText type="small" themeColor="textSecondary">
              Minutes per lesson shown when booking. Tap to toggle.
            </ThemedText>
          </SettingRow>
          <SettingRow label="Default duration">
            <Stepper
              value={draft.defaultDurationMinutes}
              options={defaultDurationChoices}
              format={(d) => `${d} min`}
              onChange={(v) => set('defaultDurationMinutes', v)}
            />
          </SettingRow>
          <SettingRow label="Default type">
            <ChipGroup
              labels={LESSON_TYPE_SHORT}
              value={draft.defaultLessonType}
              onChange={(v) => set('defaultLessonType', v)}
            />
          </SettingRow>
          <SettingRow label="Day starts">
            <Stepper
              value={draft.dayStartMinutes}
              options={DAY_START_OPTIONS}
              format={(m) => formatMinutes(m, draft.use12HourTime)}
              onChange={(v) => set('dayStartMinutes', v)}
            />
          </SettingRow>
          <SettingRow label="Day ends">
            <Stepper
              value={draft.dayEndMinutes}
              options={DAY_END_OPTIONS}
              format={(m) => formatMinutes(m, draft.use12HourTime)}
              onChange={(v) => set('dayEndMinutes', v)}
            />
          </SettingRow>
          <SettingRow label="Time slots every">
            <Stepper
              value={draft.slotIntervalMinutes}
              options={SLOT_INTERVAL_OPTIONS}
              format={(m) => `${m} min`}
              onChange={(v) => set('slotIntervalMinutes', v)}
            />
          </SettingRow>
          <SettingRow label="Hide cancelled">
            <SettingSwitch value={draft.hideCancelled} onChange={(v) => set('hideCancelled', v)} />
          </SettingRow>
        </ThemedView>
      </SettingsSection>

      <SettingsSection title="PRICING">
        <ThemedView type="backgroundElement" style={styles.settingsCard}>
          <SettingRow label="Currency" first>
            <View style={styles.chipRow}>
              {CURRENCY_OPTIONS.map((symbol) => (
                <Chip
                  key={symbol}
                  label={symbol}
                  selected={draft.currency === symbol}
                  onPress={() => set('currency', symbol)}
                />
              ))}
            </View>
          </SettingRow>
          <SettingRow label="Hourly rate">
            <Stepper
              value={draft.hourlyRate}
              options={HOURLY_RATE_OPTIONS}
              format={(rate) => `${draft.currency}${rate}`}
              onChange={(v) => set('hourlyRate', v)}
            />
          </SettingRow>
          <SettingRow label="Block booking deals" stack>
            {draft.blockPrices.map((block, index) => (
              <View key={block.hours} style={styles.blockRow}>
                <ThemedText type="small" style={styles.blockText}>
                  {block.hours} hours — {draft.currency}
                  {block.price}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {draft.currency}
                  {(block.price / block.hours).toFixed(2)}/hr
                </ThemedText>
                <Pressable
                  hitSlop={8}
                  accessibilityLabel={`Remove ${block.hours} hour deal`}
                  onPress={() =>
                    set(
                      'blockPrices',
                      draft.blockPrices.filter((_, i) => i !== index)
                    )
                  }>
                  <ThemedText type="small" style={{ color: theme.danger }}>
                    ✕
                  </ThemedText>
                </Pressable>
              </View>
            ))}
            <View style={styles.blockAddRow}>
              <FormInput
                placeholder="Hours"
                value={blockHours}
                onChangeText={setBlockHours}
                keyboardType="numeric"
                style={[styles.blockInput, { backgroundColor: theme.background }]}
              />
              <FormInput
                placeholder={`Price (${draft.currency})`}
                value={blockPrice}
                onChangeText={setBlockPrice}
                keyboardType="numeric"
                style={[styles.blockInput, { backgroundColor: theme.background }]}
              />
              <Chip label="Add" onPress={addBlockPrice} />
            </View>
            <ThemedText type="small" themeColor="textSecondary">
              Discounted packages, e.g. 10 hours for {draft.currency}320.
            </ThemedText>
          </SettingRow>
        </ThemedView>
      </SettingsSection>

      <SettingsSection title="STUDENTS">
        <ThemedView type="backgroundElement" style={styles.settingsCard}>
          <SettingRow label="Sort by" first>
            <ChipGroup
              labels={STUDENT_SORT_LABELS}
              value={draft.studentSort}
              onChange={(v) => set('studentSort', v)}
            />
          </SettingRow>
          <SettingRow label="Show passed">
            <SettingSwitch value={draft.showPassedStudents} onChange={(v) => set('showPassedStudents', v)} />
          </SettingRow>
        </ThemedView>
      </SettingsSection>

    </>
  );
}

/** Floating bar pinned to the bottom of the screen while there are unsaved changes. */
function SaveBar({ form }: { form: SettingsDraft }) {
  const { dirty, justSaved, onSave, onDiscard } = form;
  if (!dirty && !justSaved) return null;

  return (
    <View style={styles.saveBarContainer} pointerEvents="box-none">
      <ThemedView type="backgroundElement" style={styles.saveBar}>
        {justSaved && !dirty ? (
          <ThemedText type="small" themeColor="textSecondary">
            Settings saved ✓
          </ThemedText>
        ) : (
          <>
            <Chip label="Discard" onPress={onDiscard} />
            <Chip label="Save settings" selected onPress={onSave} />
          </>
        )}
      </ThemedView>
    </View>
  );
}

// --- instructors ---

function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const theme = useTheme();
  return (
    <View style={styles.colorRow}>
      {INSTRUCTOR_COLORS.map((color) => (
        <Pressable
          key={color}
          onPress={() => onChange(color)}
          style={[
            styles.swatch,
            { backgroundColor: color },
            value === color && { borderWidth: 3, borderColor: theme.text },
          ]}
        />
      ))}
    </View>
  );
}

function InstructorEditor({ instructor: opened, onDone }: { instructor: Instructor | null; onDone: () => void }) {
  // As it was when opened, so saving writes only what was changed here.
  const [instructor] = useState(opened);
  const db = useSQLiteContext();
  const theme = useTheme();
  const [name, setName] = useState(instructor?.name ?? '');
  const [color, setColor] = useState(instructor?.color ?? INSTRUCTOR_COLORS[0]);
  const [phone, setPhone] = useState(instructor?.phone ?? '');

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (instructor) {
      await updateInstructor(db, instructor, { name: trimmed, color, phone: phone.trim() || null });
    } else {
      await createInstructor(db, { name: trimmed, color, phone: phone.trim() || null });
    }
    onDone();
  };

  return (
    <ThemedView type="backgroundElement" style={styles.editor}>
      <FormInput placeholder="Name" value={name} onChangeText={setName} autoFocus={!instructor} />
      <FormInput placeholder="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      <ColorPicker value={color} onChange={setColor} />
      <View style={styles.editorButtons}>
        <Chip label="Cancel" onPress={onDone} />
        {instructor && (
          <Pressable
            onPress={() => {
              confirmDestructive(
                'Archive instructor?',
                `${instructor.name} will be hidden from pickers.`,
                'Archive',
                async () => {
                  await setInstructorArchived(db, instructor.id, true);
                  onDone();
                }
              );
            }}>
            <ThemedText type="small" style={{ color: theme.danger, padding: Spacing.two }}>
              Archive
            </ThemedText>
          </Pressable>
        )}
        <View style={styles.spacer} />
        <Chip label="Save" selected onPress={save} />
      </View>
    </ThemedView>
  );
}

function InstructorsSection() {
  const { data: instructors, refresh } = useQuery((db) => listInstructors(db));
  const [editingId, setEditingId] = useState<number | 'new' | null>(null);

  const closeEditor = () => {
    setEditingId(null);
    refresh();
  };

  return (
    <SettingsSection title="INSTRUCTORS">
      {editingId === 'new' ? (
        <InstructorEditor instructor={null} onDone={closeEditor} />
      ) : (
        <View style={styles.addRow}>
          <Chip label="Add instructor" onPress={() => setEditingId('new')} />
        </View>
      )}

      <View style={styles.list}>
        {(instructors ?? []).map((instructor) =>
          editingId === instructor.id ? (
            <InstructorEditor key={instructor.id} instructor={instructor} onDone={closeEditor} />
          ) : (
            <Pressable
              key={instructor.id}
              onPress={() => setEditingId(instructor.id)}
              style={({ pressed }) => pressed && styles.pressed}>
              <ThemedView type="backgroundElement" style={styles.row}>
                <View style={[styles.dot, { backgroundColor: instructor.color }]} />
                <View style={styles.rowBody}>
                  <ThemedText>{instructor.name}</ThemedText>
                  {instructor.phone && (
                    <ThemedText type="small" themeColor="textSecondary">
                      {instructor.phone}
                    </ThemedText>
                  )}
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  Edit
                </ThemedText>
              </ThemedView>
            </Pressable>
          )
        )}
      </View>
    </SettingsSection>
  );
}

// --- data section ---

function DataSection({ onErased }: { onErased: () => void }) {
  const db = useSQLiteContext();
  const theme = useTheme();
  const { restore, erase } = useCloudSync();

  const exportBackup = async () => {
    try {
      const backup = await exclusive(db, (tx) => createBackup(tx));
      await saveBackupFile(JSON.stringify(backup), `instructor-backup-${todayKey()}.json`);
    } catch (error) {
      showAlert('Export failed', error instanceof Error ? error.message : String(error));
    }
  };

  const importBackup = async () => {
    try {
      const text = await pickBackupFile();
      if (text === null) return;
      const backup = validateBackup(JSON.parse(text), await getSchemaVersion(db));
      const counts = `${backup.tables.students?.length ?? 0} students, ${backup.tables.lessons?.length ?? 0} lessons`;
      confirmDestructive(
        'Restore this backup?',
        `Your diary will be replaced with the backup from ${backup.exportedAt.slice(0, 10)} (${counts}), on every device that shares it.`,
        'Replace everything',
        async () => {
          // The callback outlives the try/catch below, so handle errors here.
          try {
            await restore(backup);
            onErased();
            showAlert('Backup restored', counts);
          } catch (error) {
            showAlert('Import failed', error instanceof Error ? error.message : String(error));
          }
        }
      );
    } catch (error) {
      showAlert(
        'Import failed',
        error instanceof SyntaxError
          ? 'This file is not valid JSON.'
          : error instanceof Error
            ? error.message
            : String(error)
      );
    }
  };

  const addSamples = async () => {
    const added = await seedSampleStudents(db);
    showAlert(
      added > 0 ? `Added ${added} sample students` : 'Sample students already added',
      added > 0 ? 'Find them in the Students tab.' : undefined
    );
  };

  const confirmErase = () => {
    confirmDestructive(
      'Erase this device?',
      'This clears every student, lesson and setting from this device and signs you out. Changes that haven’t synced yet are lost. The copy in the cloud and on your other devices stays, and comes back here if you sign in again.',
      'Erase this device',
      async () => {
        try {
          await erase();
          onErased();
        } catch (error) {
          showAlert('Erase failed', error instanceof Error ? error.message : String(error));
        }
      }
    );
  };

  return (
    <SettingsSection title="DATA">
      <Pressable onPress={exportBackup} style={({ pressed }) => pressed && styles.pressed}>
        <ThemedView type="backgroundElement" style={styles.row}>
          <View style={styles.rowBody}>
            <ThemedText type="small">Export backup</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Every student, lesson and setting as a JSON file.
            </ThemedText>
          </View>
        </ThemedView>
      </Pressable>
      <Pressable onPress={importBackup} style={({ pressed }) => pressed && styles.pressed}>
        <ThemedView type="backgroundElement" style={styles.row}>
          <View style={styles.rowBody}>
            <ThemedText type="small">Import backup…</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Replaces your diary, on every device, with a backup file.
            </ThemedText>
          </View>
        </ThemedView>
      </Pressable>
      <Pressable onPress={addSamples} style={({ pressed }) => pressed && styles.pressed}>
        <ThemedView type="backgroundElement" style={styles.row}>
          <ThemedText type="small">Add 10 sample students</ThemedText>
        </ThemedView>
      </Pressable>
      <Pressable onPress={confirmErase} style={({ pressed }) => pressed && styles.pressed}>
        <ThemedView type="backgroundElement" style={styles.row}>
          <ThemedText type="small" style={{ color: theme.danger }}>
            Erase this device
          </ThemedText>
        </ThemedView>
      </Pressable>
    </SettingsSection>
  );
}

// --- cloud backup & pupil app ---

const CLOUD_SECTION = 'CLOUD BACKUP & PUPIL APP';

const formatSaved = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

const describeBackup = (b: CloudBackupInfo) =>
  `${formatSaved(b.savedAt)} · ${b.studentCount} pupils, ${b.lessonCount} lessons`;

/** Restores a cloud backup after confirming; shared by the offer card and the backup list. */
function useCloudRestore(onRestored: () => void) {
  const db = useSQLiteContext();
  const { session, restore } = useCloudSync();
  return (info: CloudBackupInfo) => {
    const ownerId = session?.user.id;
    if (!ownerId) return;
    confirmDestructive(
      'Restore this backup?',
      `Your diary will be replaced, on every device, with the backup from ${formatSaved(info.savedAt)} (${info.studentCount} pupils, ${info.lessonCount} lessons). It is saved first, so you can go back.`,
      'Restore',
      async () => {
        try {
          const backup = validateBackup(await fetchBackup(ownerId, info.slot), await getSchemaVersion(db));
          await restore(backup);
          onRestored();
          showAlert('Backup restored', `${info.studentCount} pupils, ${info.lessonCount} lessons`);
        } catch (error) {
          showAlert('Restore failed', error instanceof Error ? error.message : String(error));
        }
      }
    );
  };
}

/** Shown above the settings list when this device is empty but the cloud holds a backup. */
function RestoreOfferCard({ onRestored }: { onRestored: () => void }) {
  const { restoreOffer } = useCloudSync();
  const restore = useCloudRestore(onRestored);
  if (!restoreOffer) return null;
  return (
    <ThemedView type="backgroundElement" style={styles.editor}>
      <ThemedText type="smallBold">Your diary is backed up in the cloud</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        This device is empty. The latest backup is from {describeBackup(restoreOffer)}.
      </ThemedText>
      <View style={styles.editorButtons}>
        <Chip label="Restore it" selected onPress={() => restore(restoreOffer)} />
      </View>
    </ThemedView>
  );
}

function BackupList({ onRestored }: { onRestored: () => void }) {
  const { session } = useCloudSync();
  const restore = useCloudRestore(onRestored);
  const [backups, setBackups] = useState<CloudBackupInfo[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const ownerId = session?.user.id;

  const load = async () => {
    if (!ownerId) return;
    try {
      setBackups(await listBackups(ownerId));
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  };

  if (backups === null) {
    return (
      <View style={styles.editorButtons}>
        <Chip label="Show saved backups" onPress={load} />
        {loadError && (
          <ThemedText type="small" themeColor="danger">
            {loadError}
          </ThemedText>
        )}
      </View>
    );
  }
  const shown = showAll ? backups : backups.slice(0, 5);
  return (
    <View style={styles.backupList}>
      {backups.length === 0 && (
        <ThemedText type="small" themeColor="textSecondary">
          No backups yet. The first one is saved within a minute of signing in.
        </ThemedText>
      )}
      {shown.map((b) => (
        <View key={b.slot} style={styles.backupRow}>
          <ThemedText type="small" style={styles.backupLabel}>
            {describeBackup(b)}
          </ThemedText>
          <Chip label="Restore" onPress={() => restore(b)} />
        </View>
      ))}
      <View style={styles.editorButtons}>
        {!showAll && backups.length > shown.length && (
          <Chip label={`Show all ${backups.length}`} onPress={() => setShowAll(true)} />
        )}
        <Chip label="Refresh" onPress={load} />
      </View>
    </View>
  );
}

function CloudSection({ onRestored }: { onRestored: () => void }) {
  const {
    session, syncing, lastSyncedAt, deviceEmpty, error, offline, problem, syncNow, confirmAccount,
    joinThisAccount,
  } = useCloudSync();
  const confirmJoin = () =>
    confirmDestructive(
      'Move this diary?',
      `The diary on this device joins the one in ${session?.user.email ?? 'this account'}, if it has one. The other account keeps its copy. If you invited pupils from it, remove their pupil app access there first.`,
      'Move it',
      joinThisAccount
    );
  const time = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  return (
    <SettingsSection title={CLOUD_SECTION}>
      <ThemedView type="backgroundElement" style={styles.editor}>
        {session ? (
          <>
            <ThemedText type="small">Signed in as {session.user.email}</ThemedText>
            {!IS_LIVE && (
              <ThemedText type="small" themeColor="textSecondary">
                This is a test copy. Its diary is separate from your real one, and pupils and your
                assistant never see it.
              </ThemedText>
            )}
            {problem ? (
              <>
                <ThemedText type="small" themeColor="danger">
                  {problem === 'confirm-account'
                    ? 'This account has no diary yet. Is it the right one for the diary on this device? If not, sign out and use the other account.'
                    : 'The diary on this device belongs to another account, so it isn’t syncing. Sign out and use that account, or move the diary to this one.'}
                </ThemedText>
                <View style={styles.editorButtons}>
                  {problem === 'confirm-account' ? (
                    <Chip label="Yes, use this account" selected onPress={confirmAccount} />
                  ) : (
                    <Chip label="Move it to this account" onPress={confirmJoin} />
                  )}
                </View>
              </>
            ) : (
              <ThemedText type="small" themeColor={error ? 'danger' : 'textSecondary'}>
                {error
                  ? `Last sync failed: ${error}`
                  : offline
                    ? 'No connection. Changes are kept here and sent when it’s back.'
                    : deviceEmpty
                      ? 'No diary yet. It syncs once you add a student.'
                      : syncing
                        ? 'Syncing…'
                        : lastSyncedAt
                          ? `Up to date at ${time(lastSyncedAt)}`
                          : 'Waiting to sync…'}
              </ThemedText>
            )}
            <ThemedText type="small" themeColor="textSecondary">
              Sign in on each of your devices and they share one diary, private notes included.
              Changes reach the others within a minute, or once they’re next online. It is also
              backed up: hourly copies are kept for two days and daily copies for 90 days. Pupils
              you invite (from their page) can see their own lessons and progress at{' '}
              {PUPIL_SITE_URL.replace('https://', '')}, but never your notes or other pupils.
              Your assistant can see every pupil’s lessons and progress, invited or not, but not your
              notes or their contact details.
            </ThemedText>
            <View style={styles.editorButtons}>
              <Chip label="Sync now" selected onPress={syncNow} />
              <Chip label="Sign out" onPress={() => supabase.auth.signOut({ scope: 'local' })} />
            </View>
            <BackupList onRestored={onRestored} />
          </>
        ) : (
          <>
            <ThemedText type="small" themeColor="danger">
              Your diary is not backed up right now.
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              This device is signed in, but the sign-in couldn’t be checked — usually because
              there’s no connection. Backups carry on by themselves once it’s back. If they don’t,
              sign in again (you’ll need a connection).
            </ThemedText>
            <View style={styles.editorButtons}>
              <Chip label="Sign in again" onPress={() => supabase.auth.signOut({ scope: 'local' })} />
            </View>
          </>
        )}
      </ThemedView>
    </SettingsSection>
  );
}

// --- screen ---

export default function SettingsScreen() {
  const { reload } = useAppSettings();
  const form = useSettingsDraft();
  // Bumped after "erase all data" to remount everything with fresh values.
  const [resetCount, setResetCount] = useState(0);
  const [openSection, setOpenSection] = useState<string | null>(null);
  // Links such as the Schedule's backup banner can ask for a section to be opened.
  const { open: requestedSection } = useLocalSearchParams<{ open?: string }>();
  const [handledRequest, setHandledRequest] = useState<string | undefined>(undefined);
  if (requestedSection !== handledRequest) {
    setHandledRequest(requestedSection);
    if (requestedSection) setOpenSection(requestedSection);
  }
  const accordion = useMemo(
    () => ({
      open: openSection,
      toggle: (title: string) => setOpenSection((current) => (current === title ? null : title)),
    }),
    [openSection]
  );

  // Re-tapping the Settings tab collapses everything back to the tidy list.
  // Unsaved draft edits are kept — only the accordion resets.
  useTabReset('/settings', () => setOpenSection(null));

  // After "erase all data" or a restore: reload settings and remount with fresh values.
  const remount = async () => {
    await reload();
    form.onDiscard();
    setResetCount((c) => c + 1);
  };

  return (
    <ThemedView style={styles.container}>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <ThemedText type="subtitle" style={styles.title}>
            Settings
          </ThemedText>

          <RestoreOfferCard onRestored={remount} />

          <AccordionContext.Provider value={accordion}>
            <View key={resetCount} style={styles.sections}>
              <SettingsForm form={form} />
              <SettingsSection title="PUPIL PROGRESS">
                <SyllabusEditor />
              </SettingsSection>
              <InstructorsSection />
              <CloudSection onRestored={remount} />
              <DataSection onErased={remount} />
            </View>
          </AccordionContext.Provider>

          <ThemedText type="small" themeColor="textSecondary" style={styles.footer}>
            Your diary is stored on this device and shared, through the cloud, with the others you
            sign in on.
          </ThemedText>
        </ScrollView>
        <SaveBar form={form} />
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  safeArea: {
    flex: 1,
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.three,
  },
  scroll: {
    gap: Spacing.three,
    paddingBottom: BottomTabInset + Spacing.six,
  },
  title: {
    paddingTop: Spacing.three,
  },
  backupList: {
    gap: Spacing.two,
  },
  backupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  backupLabel: {
    flex: 1,
  },
  sections: {
    gap: Spacing.three,
  },
  sectionToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
  },
  sectionBody: {
    gap: Spacing.two,
    paddingTop: Spacing.two,
  },
  list: {
    gap: Spacing.two,
  },
  addRow: {
    flexDirection: 'row',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Spacing.three,
  },
  rowBody: {
    flex: 1,
    gap: Spacing.half,
  },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  editor: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Spacing.three,
  },
  editorButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  spacer: {
    flex: 1,
  },
  colorRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    flexWrap: 'wrap',
  },
  swatch: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  settingsCard: {
    borderRadius: Spacing.three,
    paddingHorizontal: Spacing.three,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingVertical: Spacing.two,
    minHeight: 52,
  },
  settingRowStacked: {
    gap: Spacing.two,
    paddingVertical: Spacing.three,
  },
  settingLabel: {
    flexShrink: 0,
  },
  settingInput: {
    flex: 1,
    maxWidth: 260,
    paddingVertical: Spacing.two,
  },
  chipRow: {
    flexDirection: 'row',
    gap: Spacing.one,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
  },
  blockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  blockText: {
    flex: 1,
  },
  blockAddRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  blockInput: {
    flex: 1,
    paddingVertical: Spacing.two,
  },
  saveBarContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: BottomTabInset + Spacing.three,
    alignItems: 'center',
  },
  saveBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: 999,
    elevation: 6,
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
  },
  footer: {
    textAlign: 'center',
    paddingTop: Spacing.four,
  },
  pressed: {
    opacity: 0.7,
  },
});
