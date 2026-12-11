/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

/**
 * Devils Driving brand, matching devilsdriving.com (`Devils Driving/site/styles.css`):
 * devil red on warm off-white and ink, Archivo Black headings over Inter text.
 * Green stays for passes and correct answers; the road motifs (dashed carriageway,
 * the car driving to a chequered flag) are kept in the new colours.
 */
export const Colors = {
  light: {
    text: '#1D1D1F',
    background: '#F6F4F2', // website --bg-alt
    backgroundElement: '#FFFFFF',
    backgroundSelected: '#EFEAE5',
    textSecondary: '#5F6368',
    tint: '#D7191F', // devil red
    tintBorder: '#F3C4C6',
    onTint: '#FFFFFF',
    success: '#00703C',
    danger: '#A50F14', // website --red-dark, so errors read apart from brand red
    roadLine: '#E6E1DC', // website --line
    roadDash: '#FFFFFF',
    nav: '#141414', // the website header
    navText: '#D9D9D9',
  },
  dark: {
    text: '#F4F1EE',
    background: '#141414', // website --ink
    backgroundElement: '#212121',
    backgroundSelected: '#2E2E2E',
    textSecondary: '#A6A6A6',
    tint: '#EF3B41',
    tintBorder: '#5A1A1D',
    onTint: '#FFFFFF',
    success: '#2FA36B',
    danger: '#FF7A7A',
    roadLine: '#2A2A2A',
    roadDash: '#5F5F5F',
    nav: '#0A0A0A',
    navText: '#D9D9D9',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/** Clearance for the bottom tab bar (native system tabs, or the web pill bar). */
export const BottomTabInset = Platform.select({ ios: 50, android: 80, web: 84 }) ?? 0;
export const MaxContentWidth = 800;
