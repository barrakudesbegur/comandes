import { describe, expect, it } from 'vitest';

import { MAX_PAUSE_MESSAGE_LENGTH, messageToSend, PAUSE_REASONS, reasonOf } from '../src/features/manage/pause.ts';
import { m } from '../src/features/manage/strings.ts';

const texts = m.hub.pauseTexts;

describe('pausing customer orders: what customers read', () => {
  it('sends no message while the bar is full: the apps say that by themselves', () => {
    expect(messageToSend(texts.full, texts)).toBeUndefined();
    expect(messageToSend(`  ${texts.full} `, texts)).toBeUndefined();
    expect(messageToSend('   ', texts)).toBeUndefined();
  });

  it("sends that the bar isn't open yet, as written or changed", () => {
    expect(messageToSend(texts.notOpenYet, texts)).toBe(texts.notOpenYet);
    expect(messageToSend(' La barra encara no ha obert.\nObrim a les 17:00. ', texts)).toBe(
      'La barra encara no ha obert. Obrim a les 17:00.',
    );
  });

  it('marks the reason whose text it still is, and none once changed', () => {
    for (const reason of PAUSE_REASONS) expect(reasonOf(texts[reason], texts)).toBe(reason);
    expect(reasonOf('Obrim a les 17:00', texts)).toBeUndefined();
  });

  it('every text fits what the API takes', () => {
    for (const reason of PAUSE_REASONS) expect(texts[reason].length).toBeLessThanOrEqual(MAX_PAUSE_MESSAGE_LENGTH);
  });
});
