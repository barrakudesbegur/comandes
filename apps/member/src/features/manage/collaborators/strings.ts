/**
 * The «Col·laboradors» screen's texts, in short, informal Catalan. A collaborator is who helps make the event happen
 * without being a member (the DJ, the band, the crew, the town hall); their free drinks are «invitacions». Names go
 * after a colon or a preposition, never with an article (docs/plan.md › a11y).
 */
import type { CollaboratorKind } from '@comandes/domain';

import { remaining } from '@/strings';

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

export const collaboratorStrings = {
  title: 'Col·laboradors',
  hubHint: (n: number) => (n === 0 ? 'DJ, grups, muntatge i Ajuntament' : plural(n, 'col·laborador', 'col·laboradors')),
  intro: "Qui ajuda a fer l'esdeveniment, i quantes invitacions té.",
  kinds: {
    dj: 'DJ',
    band: 'Grup',
    crew: 'Muntatge',
    townHall: 'Ajuntament',
    other: 'Altres',
  } satisfies Record<CollaboratorKind, string>,
  used: (n: number) => plural(n, 'invitació', 'invitacions'),
  usedOf: (n: number, of: number) => `${String(n)} de ${String(of)} invitacions`,
  left: remaining,
  usedUp: 'Esgotades',
  over: (n: number) => `${String(n)} de més`,
  noLimit: 'Sense límit',
  setLimit: 'Posar límit',
  overHub: 'Passats de la previsió',
  oneLess: (name: string) => `Una invitació menys: ${name}`,
  oneMore: (name: string) => `Una invitació més: ${name}`,
  allowanceAria: (name: string, allowance: number, used: number) =>
    `${name}: ${String(used)} de ${String(allowance)} invitacions`,
  editAria: (name: string) => `Editar: ${name}`,

  add: 'Afegir',
  addTitle: 'Nou col·laborador',
  name: 'Nom',
  namePlaceholder: 'DJ Pau',
  nameMissing: 'Posa-hi un nom',
  nameTaken: "Ja n'hi ha un amb aquest nom",
  kind: 'Què fa?',
  allowance: 'Invitacions previstes',
  allowanceHint: 'Buit: sense límit.',
  allowanceInvalid: 'Un número de 0 a 999',
  note: 'Nota',
  notePlaceholder: 'Escenari, de 22 a 2 h',
  save: 'Desar',
  added: (name: string) => `Afegit: ${name}`,
  saved: (name: string) => `Desat: ${name}`,
  allowanceSaved: (name: string, n: number) => `${name}: ${plural(n, 'invitació prevista', 'invitacions previstes')}`,

  remove: 'Treure de la llista',
  removeAsk: (name: string) => `Treure de la llista: ${name}?`,
  removeDetail: 'Encara no ha tingut cap invitació.',
  removeYes: 'Sí, treure',
  removed: (name: string) => `Tret de la llista: ${name}`,
  removeBlocked: 'Ja ha tingut invitacions: es queda a la llista.',

  conflict: "Algú l'ha canviat. Torna-ho a mirar.",
  empty: 'Encara cap col·laborador',
  emptyDetail: 'Afegeix el DJ, el grup o el muntatge per comptar les seves invitacions.',
} as const;
