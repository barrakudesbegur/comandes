import type { MemberKind } from './enums.ts';

/**
 * Finding a member to add to an event (the member picker: managers, assigned tables, invitations, the admin's
 * «Membres»). The picker searches everyone comandes knows on the phone itself, so it answers as the manager types,
 * even on a weak signal. When the text is an email nobody has, the picker offers to invite it instead.
 */

/** The Google Workspace domain of Barrakudes: its accounts sign in without an invitation (GLOSSARY › Member). */
export const BARRAKUDES_EMAIL_DOMAIN = 'barrakudesbegur.org';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** `barrakudes` for an @barrakudesbegur.org address, `external` for any other. */
export function memberKindForEmail(email: string): MemberKind {
  return normalizeEmail(email).endsWith(`@${BARRAKUDES_EMAIL_DOMAIN}`) ? 'barrakudes' : 'external';
}

/** A whole address, as someone types it: one @, no spaces, and a dot in the domain. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;

/** The email in what was typed, normalized, if the whole text is one. */
export function emailInQuery(query: string): string | undefined {
  const text = query.trim();
  return EMAIL.test(text) ? normalizeEmail(text) : undefined;
}

/**
 * Text as search compares it: lower case, without accents (à, é, ï, ç, ñ…), and with the punctuation that names and
 * emails carry (· in «l·l», dots, dashes, apostrophes) read as spaces, so «Núria» is found by «nuria» and «Marcel·la»
 * by «marcel la» (and, through `searchMembers`, by «marcella»).
 */
export function foldForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[·.\-_'’]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export interface SearchableMember {
  readonly name: string;
  readonly shortName: string;
  readonly email?: string;
}

/** How well one typed word matches a member: lower is better, undefined is no match. */
function wordScore(word: string, fields: Fields): number | undefined {
  if (fields.short.startsWith(word)) return 0;
  if (fields.nameWords.some((part) => part.startsWith(word))) return 1;
  if (fields.emailLocal.startsWith(word)) return 2;
  if (fields.joined.includes(word)) return 3;
  return undefined;
}

interface Fields {
  readonly short: string;
  readonly nameWords: readonly string[];
  readonly emailLocal: string;
  /** Each field, with and without its spaces, for matches inside a word: «marcella» finds «Marcel·la». */
  readonly joined: string;
}

function fieldsOf(member: SearchableMember): Fields {
  const short = foldForSearch(member.shortName);
  const name = foldForSearch(member.name);
  const email = member.email === undefined ? '' : normalizeEmail(member.email);
  const emailLocal = foldForSearch(email.split('@')[0] ?? '');
  const parts = [short, name, foldForSearch(email)];
  return {
    short,
    nameWords: name.split(' '),
    emailLocal,
    joined: [...parts, ...parts.map((part) => part.replaceAll(' ', '')), email].join('  '),
  };
}

function byShortName(a: SearchableMember, b: SearchableMember): number {
  const short = a.shortName.localeCompare(b.shortName, 'ca');
  return short === 0 ? a.name.localeCompare(b.name, 'ca') : short;
}

/**
 * The members that match what was typed, best first. Every typed word must match: the start of the short name is
 * best, then the start of a word of the full name, then the start of the email, then anywhere in them. Accents and
 * case don't count. Ties, and an empty search, go by short name.
 */
export function searchMembers<T extends SearchableMember>(members: readonly T[], query: string): T[] {
  const words = foldForSearch(query)
    .split(' ')
    .filter((word) => word !== '');
  const exact = emailInQuery(query);
  if (words.length === 0) return [...members].sort(byShortName);
  const scored: { readonly member: T; readonly score: number }[] = [];
  for (const member of members) {
    // A whole email matches only its own member: «anna@x.org» mustn't also list every Anna.
    if (exact !== undefined) {
      if (member.email !== undefined && normalizeEmail(member.email) === exact) scored.push({ member, score: 0 });
      continue;
    }
    const fields = fieldsOf(member);
    let score = 0;
    let matched = true;
    for (const word of words) {
      const one = wordScore(word, fields);
      if (one === undefined) {
        matched = false;
        break;
      }
      score += one;
    }
    if (matched) scored.push({ member, score });
  }
  return scored
    .sort((a, b) => (a.score === b.score ? byShortName(a.member, b.member) : a.score - b.score))
    .map(({ member }) => member);
}
