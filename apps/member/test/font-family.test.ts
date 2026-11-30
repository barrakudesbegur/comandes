import { describe, expect, it } from 'vitest';

import { fontFamily } from '../src/theme/font-family.ts';

describe('fontFamily', () => {
  it('names the @expo-google-fonts face for a role and weight', () => {
    expect(fontFamily('display', 800)).toBe('BricolageGrotesque_800ExtraBold');
    expect(fontFamily('body', 600)).toBe('Nunito_600SemiBold');
  });
});
