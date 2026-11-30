import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  emailInQuery,
  foldForSearch,
  memberKindForEmail,
  normalizeEmail,
  searchMembers,
  type SearchableMember,
} from '../src/index.ts';

const people = [
  { name: 'Núria Puig Serra', shortName: 'Núria', email: 'nuria@barrakudesbegur.org' },
  { name: 'Marcel·la Roca', shortName: 'Marcel·la', email: 'mroca@gmail.com' },
  { name: 'Joan Martí', shortName: 'Joan M', email: 'joan.marti@barrakudesbegur.org' },
  { name: 'Joan Bosch', shortName: 'Joan B', email: 'jbosch@example.cat' },
  { name: 'Anna Bosch', shortName: 'Anna', email: 'anna@barrakudesbegur.org' },
  { name: 'Pere Joanola', shortName: 'Pere', email: 'pere@barrakudesbegur.org' },
  { name: 'Laia Font', shortName: 'Laia' },
] as const satisfies readonly SearchableMember[];

const names = (query: string): string[] => searchMembers(people, query).map((member) => member.shortName);

describe('emails', () => {
  it('knows a Barrakudes account by its domain, whatever the case and spaces', () => {
    expect(memberKindForEmail('laia@barrakudesbegur.org')).toBe('barrakudes');
    expect(memberKindForEmail('  Laia@BarrakudesBegur.ORG ')).toBe('barrakudes');
    expect(memberKindForEmail('laia@gmail.com')).toBe('external');
    // Another domain that only ends the same way isn't Barrakudes.
    expect(memberKindForEmail('laia@notbarrakudesbegur.org')).toBe('external');
  });

  it('normalizes an address to lower case without spaces', () => {
    expect(normalizeEmail('  Anna.Bosch@Gmail.COM ')).toBe('anna.bosch@gmail.com');
  });

  it('reads a whole address as an email, and nothing less', () => {
    expect(emailInQuery(' Laia@Gmail.com ')).toBe('laia@gmail.com');
    expect(emailInQuery('laia@correu.example.cat')).toBe('laia@correu.example.cat');
    for (const partial of ['laia', 'laia@', 'laia@gmail', 'laia@gmail.', '@gmail.com', 'la ia@gmail.com', 'a@b@c.d']) {
      expect(emailInQuery(partial)).toBeUndefined();
    }
  });
});

describe('folding text for search', () => {
  it('drops accents and case, and reads punctuation as spaces', () => {
    expect(foldForSearch('Núria')).toBe('nuria');
    expect(foldForSearch('ÀNGELS Ç')).toBe('angels c');
    expect(foldForSearch('Marcel·la')).toBe('marcel la');
    expect(foldForSearch("  Joan-Pere  d'Urgell ")).toBe('joan pere d urgell');
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(foldForSearch(foldForSearch(text))).toBe(foldForSearch(text));
      }),
    );
  });
});

describe('searching members', () => {
  it('lists everyone by short name when nothing is typed', () => {
    expect(names('')).toEqual(['Anna', 'Joan B', 'Joan M', 'Laia', 'Marcel·la', 'Núria', 'Pere']);
    expect(names('   ')).toHaveLength(people.length);
  });

  it('ignores accents and case', () => {
    expect(names('nuria')).toEqual(['Núria']);
    expect(names('NÚRIA')).toEqual(['Núria']);
    expect(names('marcella')).toEqual(['Marcel·la']);
    expect(names('marcel la')).toEqual(['Marcel·la']);
  });

  it('ranks the start of the short name first, then a word of the name, then the email, then anywhere', () => {
    // «Joan M» and «Joan B» start with it; «Pere Joanola» only has a name word that starts with it.
    expect(names('joan')).toEqual(['Joan B', 'Joan M', 'Pere']);
    // «Bosch» starts a word of two names.
    expect(names('bosch')).toEqual(['Anna', 'Joan B']);
    // «mroca» is only the start of an email.
    expect(names('mroca')).toEqual(['Marcel·la']);
    // «uig» is inside «Puig».
    expect(names('uig')).toEqual(['Núria']);
  });

  it('needs every word to match', () => {
    expect(names('joan bosch')).toEqual(['Joan B']);
    expect(names('joan font')).toEqual([]);
  });

  it('finds by email, and a whole email finds only its member', () => {
    expect(names('gmail')).toEqual(['Marcel·la']);
    expect(names('Anna@BarrakudesBegur.org')).toEqual(['Anna']);
    expect(names('anna@gmail.com')).toEqual([]);
  });

  it('works for members without an email', () => {
    expect(names('laia')).toEqual(['Laia']);
    expect(names('font')).toEqual(['Laia']);
  });

  it('never invents or repeats a member', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (query) => {
        const found = searchMembers(people, query);
        expect(new Set(found).size).toBe(found.length);
        for (const member of found) expect(people).toContain(member);
      }),
    );
  });

  it('leaves the list it was given as it was', () => {
    const list = [...people];
    searchMembers(list, '');
    searchMembers(list, 'joan');
    expect(list).toEqual(people);
  });
});
