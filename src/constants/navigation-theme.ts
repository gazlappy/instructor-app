import { DarkTheme, DefaultTheme } from 'expo-router';

import { Colors } from './theme';

const font = (fontFamily: string) => ({ fontFamily, fontWeight: 'normal' as const });

/** React Navigation's theme (stack headers, modals) in the brand colours and fonts. */
export function navigationTheme(scheme: 'light' | 'dark' | null | undefined): typeof DefaultTheme {
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const c = Colors[scheme === 'dark' ? 'dark' : 'light'];
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: c.tint,
      background: c.background,
      card: c.backgroundElement,
      text: c.text,
      border: c.roadLine,
      notification: c.tint,
    },
    fonts: {
      regular: font('Inter_400Regular'),
      medium: font('Inter_500Medium'),
      bold: font('Inter_700Bold'),
      heavy: font('Inter_800ExtraBold'),
    },
  };
}
