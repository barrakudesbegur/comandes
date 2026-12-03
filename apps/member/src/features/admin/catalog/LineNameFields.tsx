import type { ReactNode } from 'react';
import { View } from 'react-native';

import { MAX_LINE_NAME_LENGTH } from '@comandes/contract';
import type { LineName } from '@comandes/domain';

import { Text, TextField } from '@/ui';

import { a } from '../strings.ts';
import { lineNameSample, shownLineName, type LineNameDraft } from './line-names.ts';

/**
 * A «Nom a la comanda» in singular and plural, side by side (they wrap on a narrow phone), like a localisation tool's
 * plural forms: one field per CLDR category, with a sample of how a line reads under them. The placeholders show what
 * an empty name falls back to; a plural the editor wrote is marked as suggested until it's saved or the manager types their own.
 */
export function LineNameFields({
  what,
  value,
  fallback,
  error,
  onSingular,
  onPlural,
}: {
  /** Whose name it is, for screen readers: «Pernil». */
  readonly what: string;
  readonly value: LineNameDraft;
  /** What the pick reads as with this one empty. */
  readonly fallback: LineName;
  readonly error: string | undefined;
  readonly onSingular: (one: string) => void;
  readonly onPlural: (other: string) => void;
}): ReactNode {
  const shown = shownLineName(value);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <TextField
          label={a.product.lineName}
          accessibilityLabel={a.product.lineNameFor(what)}
          value={value.one}
          placeholder={fallback.one}
          maxLength={MAX_LINE_NAME_LENGTH}
          autoCorrect={false}
          style={{ flexGrow: 1, flexBasis: 150 }}
          onChangeText={onSingular}
          {...(error === undefined ? {} : { error })}
        />
        <TextField
          label={a.product.lineNamePlural}
          accessibilityLabel={a.product.lineNamePluralFor(what)}
          value={value.other}
          placeholder={fallback.other}
          maxLength={MAX_LINE_NAME_LENGTH}
          autoCorrect={false}
          style={{ flexGrow: 1, flexBasis: 150 }}
          onChangeText={onPlural}
          {...(value.suggested ? { hint: a.product.lineNameSuggested } : {})}
        />
      </View>
      <Text variant="sub" tone={shown === undefined ? 'tertiary' : 'secondary'}>
        {lineNameSample(shown ?? fallback)}
      </Text>
    </View>
  );
}
