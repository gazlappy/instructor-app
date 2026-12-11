import {
  Tabs,
  TabList,
  TabTrigger,
  TabSlot,
  TabTriggerSlotProps,
  TabListProps,
} from 'expo-router/ui';
import { Pressable } from 'react-native';

import { NavButtonFace, NavPill, navBarStyles } from './nav-bar';

import { emitTabReset } from '@/hooks/tab-reset';

export default function AppTabs() {
  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList asChild>
        <CustomTabList>
          <TabTrigger name="index" href="/" asChild>
            <TabButton route="/">Schedule</TabButton>
          </TabTrigger>
          <TabTrigger name="students" href="/students" asChild>
            <TabButton route="/students">Students</TabButton>
          </TabTrigger>
          <TabTrigger name="theory" href="/theory" asChild>
            <TabButton route="/theory">Theory</TabButton>
          </TabTrigger>
          <TabTrigger name="help" href="/help" asChild>
            <TabButton route="/help">Help</TabButton>
          </TabTrigger>
          <TabTrigger name="settings" href="/settings" asChild>
            <TabButton route="/settings">Settings</TabButton>
          </TabTrigger>
        </CustomTabList>
      </TabList>
    </Tabs>
  );
}

export function TabButton({
  children,
  isFocused,
  route,
  onPress,
  ...props
}: TabTriggerSlotProps & { route: string }) {
  return (
    <Pressable
      {...props}
      onPress={(event) => {
        onPress?.(event);
        // Re-tapping the active tab returns that screen to its landing view.
        if (isFocused) emitTabReset(route);
      }}
      style={({ pressed }) => pressed && navBarStyles.pressed}>
      <NavButtonFace label={children} active={Boolean(isFocused)} />
    </Pressable>
  );
}

export function CustomTabList(props: TabListProps) {
  return <NavPill>{props.children}</NavPill>;
}
