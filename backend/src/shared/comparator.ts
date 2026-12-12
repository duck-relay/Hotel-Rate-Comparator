import { HotelOffer, HotelSearchResult, SupplierFetchOutcome, SupplierName } from './types';

const SUPPLIER_PRIORITY: Record<SupplierName, number> = {
  'Supplier A': 0,
  'Supplier B': 1,
};

export function selectBestHotelRate(outcomes: SupplierFetchOutcome[]): HotelSearchResult {
  const successful = outcomes.filter((o) => o.status === 'ok');
  const warnings = outcomes
    .filter((o) => o.status !== 'ok')
    .map((o) => (o.status !== 'ok' ? o.error : ''));

  if (successful.length === 0) {
    throw new Error(`All suppliers failed: ${warnings.join('; ')}`);
  }

  const offers: HotelOffer[] = successful.flatMap((outcome) =>
    outcome.status === 'ok'
      ? outcome.hotels.map((hotel) => ({ ...hotel, supplier: outcome.supplier }))
      : []
  );

  if (offers.length === 0) {
    return {
      status: 'NO_RESULTS',
      message: 'No hotels found',
      bestRate: null,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  // Deterministic ordering: lowest price -> Supplier A before Supplier B -> hotelId
  offers.sort((a, b) => {
    if (a.price !== b.price) return a.price - b.price;
    const priorityDiff = SUPPLIER_PRIORITY[a.supplier] - SUPPLIER_PRIORITY[b.supplier];
    if (priorityDiff !== 0) return priorityDiff;
    return a.hotelId.localeCompare(b.hotelId);
  });

  return {
    status: 'FOUND',
    bestRate: offers[0],
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
