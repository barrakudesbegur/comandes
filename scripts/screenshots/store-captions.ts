// The store screenshots' captions, in the order they tell the story: edit the words here. Each is a screen of the
// member app (scenes.ts), shown under its caption on a Pastel ground (compose.ts). Short, natural Catalan, and only
// what the app does. One dark screen per set.
import type { Tone } from './compose.ts';
import type { SceneName } from './scenes.ts';

export interface StoreScreen {
  readonly scene: SceneName;
  readonly caption: string;
  readonly tone: Tone;
  readonly scheme: 'light' | 'dark';
}

/** Phones: iPhone and Android. */
export const PHONE_SCREENS: readonly StoreScreen[] = [
  { scene: 'nova', caption: 'Pren comandes en un toc', tone: 'catMix', scheme: 'light' },
  { scene: 'charge', caption: 'Cobra i dona el canvi', tone: 'catDrink', scheme: 'light' },
  { scene: 'barPhone', caption: 'La barra, al dia', tone: 'catBeer', scheme: 'light' },
  { scene: 'deliver', caption: 'Porta-ho a la taula', tone: 'catFood', scheme: 'light' },
  { scene: 'orders', caption: 'Totes les comandes, a mà', tone: 'catCard', scheme: 'light' },
  { scene: 'order', caption: 'Segueix cada comanda', tone: 'catDrink', scheme: 'light' },
  { scene: 'handover', caption: 'Lliura i cobra alhora', tone: 'catMix', scheme: 'dark' },
];

/** Tablets: iPad and Android, in landscape. */
export const TABLET_SCREENS: readonly StoreScreen[] = [
  { scene: 'bar', caption: 'La barra, al dia', tone: 'catBeer', scheme: 'light' },
  { scene: 'barSale', caption: 'Ven al taulell', tone: 'catDrink', scheme: 'light' },
  { scene: 'map', caption: 'Dibuixa el recinte', tone: 'catMix', scheme: 'light' },
  { scene: 'assign', caption: 'Reparteix les taules', tone: 'catFood', scheme: 'light' },
  { scene: 'bar', caption: 'També a les fosques', tone: 'catMix', scheme: 'dark' },
];

/** The Play feature graphic's line under the name. */
export const FEATURE_TAGLINE = 'Comandes i cobraments de Barrakudes';
