import { ArchivoBlack_400Regular } from '@expo-google-fonts/archivo-black/400Regular';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { type TextStyle } from 'react-native';

/** The website's fonts, bundled with the app (no request to Google). Load with `useFonts`. */
export const FONT_ASSETS = {
  ArchivoBlack_400Regular,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
};

/** Headings, as on devilsdriving.com. */
export const DISPLAY_FONT = 'ArchivoBlack_400Regular';

/**
 * Each weight is its own font family, so text picks the family for its weight and
 * drops `fontWeight` (otherwise browsers fake-bold an already bold face).
 */
export function interFor(weight: TextStyle['fontWeight']): string {
  const w = Number(weight === 'bold' ? 700 : weight === 'normal' || weight == null ? 400 : weight);
  if (w >= 800) return 'Inter_800ExtraBold';
  if (w >= 700) return 'Inter_700Bold';
  if (w >= 600) return 'Inter_600SemiBold';
  if (w >= 500) return 'Inter_500Medium';
  return 'Inter_400Regular';
}

/** Resolves a text style to the bundled fonts: Inter by weight unless a family is already set. */
export function withBrandFont(style: TextStyle): TextStyle {
  if (style.fontFamily === DISPLAY_FONT) return { ...style, fontWeight: undefined };
  if (style.fontFamily) return style;
  return { ...style, fontFamily: interFor(style.fontWeight), fontWeight: undefined };
}
