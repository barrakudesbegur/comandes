import { describe, expect, it } from 'vitest';

import { display } from '../lib/proc.ts';

describe('display', () => {
  it('masks secrets passed as arguments', () => {
    expect(
      display(
        'gradlew',
        ['-Pandroid.injected.signing.store.password=hunter2', '-Pandroid.injected.signing.key.alias=a1'],
        ['hunter2', 'a1'],
      ),
    ).toBe('gradlew -Pandroid.injected.signing.store.password=*** -Pandroid.injected.signing.key.alias=***');
  });

  it('quotes words with spaces or quotes', () => {
    expect(display('git', ['commit', '-m', "it's done"])).toBe(`git commit -m 'it'\\''s done'`);
  });
});
