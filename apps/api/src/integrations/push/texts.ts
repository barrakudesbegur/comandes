import type { CancellationKind } from '@comandes/domain';

/**
 * The pushes' texts, in Catalan: short, natural, a few words (CLAUDE.md › UI). `number` is the order number to call
 * out; orders without one (paid now and not paid yet) are «la teva comanda».
 */

export interface PushText {
  readonly title: string;
  readonly body: string;
}

export type Destination =
  | { readonly kind: 'pickup' }
  | { readonly kind: 'onTheSpot' }
  | { readonly kind: 'table'; readonly label: string }
  | { readonly kind: 'place'; readonly place: string };

function orderName(number: number | undefined): string {
  return number === undefined ? 'Comanda nova' : `Comanda ${String(number)}`;
}

/** The most lines a push names: «Llest: Estrella, Clara, Aigua i 2 més». */
const MAX_NAMED = 3;

/** «Llest: 2 Estrelles, Bikini de pernil», or undefined when nothing is named. */
function readyNames(names: readonly string[]): string | undefined {
  if (names.length === 0) return undefined;
  const shown = names.slice(0, MAX_NAMED).join(', ');
  const more = names.length - MAX_NAMED;
  return `Llest: ${more > 0 ? `${shown} i ${String(more)} més` : shown}`;
}

function destinationText(destination: Destination): string {
  switch (destination.kind) {
    case 'pickup':
      return 'Per recollir';
    case 'onTheSpot':
      return 'Ara · Ho esperen a la barra';
    case 'table':
      return `Per portar a ${destination.label}`;
    case 'place':
      return `Per portar: ${destination.place}`;
  }
}

export const memberTexts = {
  /** To the devices of the order's stations (the bar view). */
  orderPlaced: (number: number | undefined, destination: Destination): PushText => ({
    title: orderName(number),
    body: destinationText(destination),
  }),
  /** To the members who have the delivery's table, or everyone on the floor. */
  orderReady: (number: number | undefined, destination: Destination): PushText => ({
    title: number === undefined ? 'Comanda llesta' : `Comanda ${String(number)} llesta`,
    body:
      destination.kind === 'table'
        ? `Porta-la a ${destination.label}`
        : destination.kind === 'place'
          ? `Porta-la: ${destination.place}`
          : 'A punt per recollir',
  }),
  /**
   * Part of a delivery is ready while the rest is still prepared (ADR 0010): the same members, told what it is by its
   * line names (ADR 0011): «Llest: 2 Estrelles. Porta-ho a 🌵».
   */
  partReady: (number: number | undefined, destination: Destination, names: readonly string[] = []): PushText => {
    const title = number === undefined ? 'Una part llesta' : `Part de la ${String(number)} llesta`;
    const named = readyNames(names);
    if (named === undefined) {
      return {
        title,
        body:
          destination.kind === 'table'
            ? `Porta-la a ${destination.label}`
            : destination.kind === 'place'
              ? `Porta-la: ${destination.place}`
              : 'A punt per recollir',
      };
    }
    const bring =
      destination.kind === 'table'
        ? `Porta-ho a ${destination.label}`
        : destination.kind === 'place'
          ? `Porta-ho: ${destination.place}`
          : 'A punt per recollir';
    return { title, body: `${named}. ${bring}` };
  },
  /**
   * A pickup a member is bringing instead (ADR 0014), to the others who have its table, while something of it is ready
   * and nobody carries it: «La 23 va a la taula B3».
   */
  pickupBrought: (
    number: number | undefined,
    destination: Extract<Destination, { kind: 'table' | 'place' }>,
    waited: boolean,
  ): PushText => {
    const order = number === undefined ? 'Una comanda' : `La ${String(number)}`;
    return {
      title:
        destination.kind === 'table'
          ? `${order} va a la taula ${destination.label}`
          : `${order} va a: ${destination.place}`,
      body: waited ? 'Ningú l’ha vinguda a buscar. Porta-la.' : 'Era per recollir. Porta-la.',
    };
  },
  /** To the member who placed an order on the spot and is waiting for it at the bar. */
  onTheSpotReady: (): PushText => ({ title: 'Ja està llesta', body: 'La comanda que esperes és a punt.' }),
  stockLow: (name: string, remaining: number | undefined): PushText => ({
    title: `Queden poques: ${name}`,
    body: remaining === undefined ? 'N’hi ha poques.' : `En queden ${String(remaining)}.`,
  }),
  stockSoldOut: (name: string): PushText => ({ title: `Esgotat: ${name}`, body: 'S’ha acabat l’estoc.' }),
  /** The test push a member asks for from their profile («Prova els avisos»). */
  test: (): PushText => ({ title: 'Avís de prova', body: 'Si el veus, els avisos t’arriben bé.' }),
};

function yourOrder(number: number | undefined): string {
  return number === undefined ? 'La teva comanda' : `La teva comanda ${String(number)}`;
}

export const customerTexts = {
  ready: (number: number | undefined, pickup: boolean): PushText => ({
    title: `${yourOrder(number)} està llesta`,
    body: pickup ? 'Passa a recollir-la.' : 'Te la portem ara mateix.',
  }),
  /** Part of it is ready while the rest is still prepared (ADR 0010), named by its line names (ADR 0011). */
  partReady: (number: number | undefined, pickup: boolean, names: readonly string[] = []): PushText => {
    const title = `Part de ${yourOrder(number).toLocaleLowerCase('ca')} està llesta`;
    const named = readyNames(names);
    if (named === undefined) {
      return {
        title,
        body: pickup ? 'Passa a recollir-la. La resta, de seguida.' : 'Te la portem ara. La resta, de seguida.',
      };
    }
    return { title, body: `${named}. ${pickup ? 'Passa a recollir-ho.' : 'T’ho portem ara.'}` };
  },
  /**
   * Their pickup is brought to them (ADR 0014): «Te la portem a la taula B3», or, when it had waited ready, «No t'hem
   * vist: te la portem a la taula B3».
   */
  brought: (
    number: number | undefined,
    destination: Extract<Destination, { kind: 'table' | 'place' }>,
    waited: boolean,
  ): PushText => {
    const where = destination.kind === 'table' ? `a la taula ${destination.label}` : `aquí: ${destination.place}`;
    return waited
      ? { title: 'No t’hem vist', body: `Te la portem ${where}.` }
      : { title: yourOrder(number), body: `Te la portem ${where}.` };
  },
  taken: (number: number | undefined): PushText => ({ title: 'De camí', body: `${yourOrder(number)} ja és de camí.` }),
  cancelled: (number: number | undefined, kind: CancellationKind, reason: string | undefined): PushText => ({
    title: `${yourOrder(number)} s’ha cancel·lat`,
    body:
      reason ??
      (kind === 'rejected'
        ? 'No l’hem pogut preparar.'
        : kind === 'allLinesRemoved'
          ? 'No t’hem pogut servir res.'
          : 'Ja no la prepararem.'),
  }),
};
