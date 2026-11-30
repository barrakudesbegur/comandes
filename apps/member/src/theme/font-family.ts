import { fonts, type FontRole, type FontWeight } from '@comandes/theme';

/**
 * React Native has no font weights for custom fonts: each weight is its own family, named as @expo-google-fonts
 * names it (`Nunito_700Bold`). Text picks its family here, never with `fontWeight`.
 */
const weightNames: Record<FontWeight, string> = {
  600: '600SemiBold',
  700: '700Bold',
  800: '800ExtraBold',
};

export function fontFamily(role: FontRole, weight: FontWeight): string {
  return `${fonts[role].family.replaceAll(' ', '')}_${weightNames[weight]}`;
}
