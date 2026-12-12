import { Router, Request, Response } from 'express';
import { HotelItem } from '../shared/types';

export const mockSupplierRouter = Router();

const flakyCounters: Record<string, number> = {};

const SAMPLE_HOTELS_A: HotelItem[] = [
  { hotelId: 'h-101', name: 'Grand Horizon Hotel', price: 185 },
  { hotelId: 'h-102', name: 'Cityline Suites', price: 145 },
];

const SAMPLE_HOTELS_B: HotelItem[] = [
  { hotelId: 'h-101', name: 'Grand Horizon Hotel', price: 179 },
  { hotelId: 'h-103', name: 'Riverside Inn', price: 155 },
];

async function handleMockSupplier(
  req: Request,
  res: Response,
  supplierKey: 'A' | 'B',
  catalog: HotelItem[]
): Promise<void> {
  const city = String(req.query.city || 'default').trim();
  const normalizedCity = city.toLowerCase();
  const mode = String(req.query.mode || 'normal').toLowerCase();

  const rawDelay = req.query.delayMs !== undefined ? Number(req.query.delayMs) : undefined;
  const defaultDelay = supplierKey === 'A' ? 250 : 450;
  let effectiveDelay = Number.isFinite(rawDelay) ? Math.max(0, rawDelay as number) : defaultDelay;

  if (mode === 'timeout') {
    effectiveDelay = 10_000;
  } else if (mode === 'delay' && rawDelay === undefined) {
    effectiveDelay = 2_000;
  }

  let aborted = false;
  let timer: NodeJS.Timeout | null = null;

  await new Promise<void>((resolve) => {
    const onClose = () => {
      if (!res.writableEnded) {
        aborted = true;
        if (timer) clearTimeout(timer);
        resolve();
      }
    };
    res.once('close', onClose);

    if (effectiveDelay === 0) {
      res.off('close', onClose);
      resolve();
      return;
    }

    timer = setTimeout(() => {
      res.off('close', onClose);
      resolve();
    }, effectiveDelay);
  });

  if (aborted || res.writableEnded) {
    return;
  }

  if (mode === 'error' || normalizedCity === 'error') {
    res.status(503).json({ error: `Supplier ${supplierKey} upstream unavailable` });
    return;
  }

  if (mode === 'flaky') {
    const counterKey = `${supplierKey}:${normalizedCity}`;
    flakyCounters[counterKey] = (flakyCounters[counterKey] || 0) + 1;
    if (flakyCounters[counterKey] <= 2) {
      res
        .status(500)
        .json({ error: `Supplier ${supplierKey} transient failure #${flakyCounters[counterKey]}` });
      return;
    }
    flakyCounters[counterKey] = 0;
  }

  if (mode === 'empty' || normalizedCity === 'nowhere') {
    res.json([]);
    return;
  }

  const personalizedCatalog = catalog.map((hotel) => ({
    ...hotel,
    name: city && normalizedCity !== 'default' ? `${hotel.name} - ${city}` : hotel.name,
  }));

  res.json(personalizedCatalog);
}

mockSupplierRouter.get('/supplierA/hotels', (req, res) => {
  void handleMockSupplier(req, res, 'A', SAMPLE_HOTELS_A);
});

mockSupplierRouter.get('/supplierB/hotels', (req, res) => {
  void handleMockSupplier(req, res, 'B', SAMPLE_HOTELS_B);
});
