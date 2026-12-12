import { selectBestHotelRate } from '../shared/comparator';

describe('selectBestHotelRate (unit tests)', () => {
  it('returns Supplier A when Supplier A is cheaper', () => {
    const res = selectBestHotelRate([
      {
        supplier: 'Supplier A',
        status: 'ok',
        hotels: [{ hotelId: 'h-1', name: 'Hotel Alpha', price: 120 }],
      },
      {
        supplier: 'Supplier B',
        status: 'ok',
        hotels: [{ hotelId: 'h-2', name: 'Hotel Beta', price: 150 }],
      },
    ]);

    expect(res).toEqual({
      status: 'FOUND',
      bestRate: { hotelId: 'h-1', name: 'Hotel Alpha', price: 120, supplier: 'Supplier A' },
    });
  });

  it('returns Supplier B when Supplier B is cheaper', () => {
    const res = selectBestHotelRate([
      {
        supplier: 'Supplier A',
        status: 'ok',
        hotels: [{ hotelId: 'h-1', name: 'Hotel Alpha', price: 190 }],
      },
      {
        supplier: 'Supplier B',
        status: 'ok',
        hotels: [{ hotelId: 'h-2', name: 'Hotel Beta', price: 140 }],
      },
    ]);

    expect(res).toEqual({
      status: 'FOUND',
      bestRate: { hotelId: 'h-2', name: 'Hotel Beta', price: 140, supplier: 'Supplier B' },
    });
  });

  it('breaks equal-price ties deterministically in favor of Supplier A', () => {
    const res = selectBestHotelRate([
      {
        supplier: 'Supplier B',
        status: 'ok',
        hotels: [{ hotelId: 'h-1', name: 'Same Rate Inn', price: 150 }],
      },
      {
        supplier: 'Supplier A',
        status: 'ok',
        hotels: [{ hotelId: 'h-1', name: 'Same Rate Inn', price: 150 }],
      },
    ]);

    expect(res.status).toBe('FOUND');
    if (res.status === 'FOUND') {
      expect(res.bestRate.supplier).toBe('Supplier A');
      expect(res.bestRate.price).toBe(150);
    }
  });

  it('uses available result when one supplier returns empty', () => {
    const res = selectBestHotelRate([
      { supplier: 'Supplier A', status: 'ok', hotels: [] },
      {
        supplier: 'Supplier B',
        status: 'ok',
        hotels: [{ hotelId: 'h-9', name: 'Solo Stay', price: 130 }],
      },
    ]);

    expect(res).toEqual({
      status: 'FOUND',
      bestRate: { hotelId: 'h-9', name: 'Solo Stay', price: 130, supplier: 'Supplier B' },
    });
  });

  it('returns "No hotels found" when both return empty lists', () => {
    const res = selectBestHotelRate([
      { supplier: 'Supplier A', status: 'ok', hotels: [] },
      { supplier: 'Supplier B', status: 'ok', hotels: [] },
    ]);

    expect(res).toEqual({
      status: 'NO_RESULTS',
      message: 'No hotels found',
      bestRate: null,
    });
  });

  it('throws when both suppliers fail or time out', () => {
    expect(() =>
      selectBestHotelRate([
        { supplier: 'Supplier A', status: 'error', error: 'HTTP 500' },
        { supplier: 'Supplier B', status: 'timeout', error: 'Exceeded 5000ms' },
      ])
    ).toThrow(/All suppliers failed/);
  });
});
