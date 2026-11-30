import { ApiProblem, NetworkError } from './api/index.ts';
import { eur, left } from './format.ts';

/** «Nestea: només en queda 1», or «Ja no queda Nestea» when none is. */
function stockText(name: string, remaining: number): string {
  return remaining > 0 ? `${name}: només en ${left(remaining)}` : `Ja no queda ${name}`;
}

/**
 * A short Catalan line for anything that went wrong, for a toast. `names` gives the name of a menu entry, variant or
 * option by its id, so a sold-out Nestea says which one.
 */
export function errorMessage(error: unknown, names: (id: string) => string | undefined = () => undefined): string {
  if (error instanceof NetworkError) return 'Sense connexió. Torna-ho a provar.';
  if (!(error instanceof ApiProblem)) return 'Alguna cosa ha fallat. Torna-ho a provar.';
  const name = names(error.string('menuEntryId') ?? '');
  switch (error.code) {
    case 'orderingPaused':
      return 'La barra està plena, torna-ho a provar en uns minuts';
    case 'eventNotOpen':
      return "Ara no s'accepten comandes.";
    case 'soldOut': {
      const remaining = error.number('remaining') ?? 0;
      // A variant whose stock item ran out (the Nestea can), not the whole entry.
      const variant = names(error.string('variantId') ?? '');
      if (variant !== undefined) return stockText(variant, remaining);
      const what = name ?? 'Un producte';
      return remaining > 0 ? `${what}: només en ${left(remaining)}` : `${what} s'ha esgotat`;
    }
    case 'optionSoldOut': {
      const option = names(error.string('optionId') ?? '');
      if (option !== undefined) return stockText(option, error.number('remaining') ?? 0);
      return `${name ?? 'Un producte'}: una opció s'ha esgotat`;
    }
    case 'unavailable':
      return `${name ?? 'Un producte'} ara no es ven`;
    case 'priceChanged': {
      const total = error.number('totalCents');
      return total === undefined ? 'El preu ha canviat.' : `El preu ha canviat: ara són ${eur(total)}`;
    }
    case 'unpaidLimitReached':
      return 'Ja tens una comanda per pagar. Aquesta, paga-la ara.';
    case 'customerBlocked':
      return "Des d'aquest mòbil no es pot demanar.";
    case 'rateLimited':
      return 'Massa intents seguits. Espera un moment.';
    case 'invalidTransition':
      return 'Ara ja no es pot fer.';
    case 'cancelNeedsBar':
      return "Ja n'has pagat una part a la barra: per cancel·lar-la, demana-ho allà.";
    case 'versionConflict':
      return 'Ha canviat mentrestant. Torna-ho a provar.';
    case 'paymentProviderUnavailable':
      return 'Ara no es pot pagar amb targeta. Prova-ho en un moment.';
    case 'amountTooLow':
      return "L'import és massa petit per pagar amb targeta.";
    case 'unknownTable':
      return 'Aquesta taula ja no hi és. Tria on ets.';
    case 'notFound':
      return 'No ho trobem.';
    default:
      return 'Alguna cosa ha fallat. Torna-ho a provar.';
  }
}
