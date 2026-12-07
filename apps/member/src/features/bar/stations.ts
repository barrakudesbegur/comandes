/**
 * The stations the bar view offers: only those that prepare (`Station.prepares`). One like «Cartrons» has no queue (its
 * products are handed out as they are), so it's never asked about in «On prepares?», never counted to skip that
 * question, and never listed to enrol a tablet. A device already working at one (a stored choice, a shared device's
 * station) keeps working: only the offer leaves it out. Pure, so it's unit tested (test/bar-stations.test.ts).
 */
export function preparingStations<T extends { readonly prepares: boolean }>(stations: readonly T[]): readonly T[] {
  return stations.filter((station) => station.prepares);
}

/** The one station that prepares, when there's exactly one: the bar view goes straight to it. */
export function onlyPreparingStation<T extends { readonly prepares: boolean }>(
  stations: readonly T[] | undefined,
): T | undefined {
  if (stations === undefined) return undefined;
  const preparing = preparingStations(stations);
  return preparing.length === 1 ? preparing[0] : undefined;
}
