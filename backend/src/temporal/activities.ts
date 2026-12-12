import { Context } from '@temporalio/activity';
import { CancelledFailure } from '@temporalio/common';
import { HotelItem, HotelSearchRequest, SupplierSimulationConfig } from '../shared/types';

const SUPPLIER_BASE_URL = process.env.SUPPLIER_BASE_URL || 'http://localhost:3001';

async function fetchFromSupplier(
  endpoint: '/supplierA/hotels' | '/supplierB/hotels',
  input: HotelSearchRequest,
  sim?: SupplierSimulationConfig
): Promise<HotelItem[]> {
  const ctx = Context.current();
  const params = new URLSearchParams({
    city: input.city,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
  });

  if (sim?.mode) {
    params.set('mode', sim.mode);
  }
  if (sim?.delayMs !== undefined) {
    params.set('delayMs', String(sim.delayMs));
  }

  // Periodic heartbeats allow Temporal to deliver cancellation signals immediately
  const heartbeatInterval = setInterval(() => {
    ctx.heartbeat();
  }, 500);

  try {
    const response = await fetch(`${SUPPLIER_BASE_URL}${endpoint}?${params.toString()}`, {
      signal: ctx.cancellationSignal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status} from ${endpoint}${body ? `: ${body}` : ''}`);
    }

    const data = (await response.json()) as HotelItem[];
    return Array.isArray(data) ? data : [];
  } catch (err) {
    if (ctx.cancellationSignal.aborted) {
      if (ctx.cancellationSignal.reason instanceof CancelledFailure) {
        throw ctx.cancellationSignal.reason;
      }
      throw new CancelledFailure(`Activity cancelled for ${endpoint}`);
    }
    throw err;
  } finally {
    clearInterval(heartbeatInterval);
  }
}

export async function fetchSupplierAHotels(input: HotelSearchRequest): Promise<HotelItem[]> {
  return fetchFromSupplier('/supplierA/hotels', input, input.simulation?.supplierA);
}

export async function fetchSupplierBHotels(input: HotelSearchRequest): Promise<HotelItem[]> {
  return fetchFromSupplier('/supplierB/hotels', input, input.simulation?.supplierB);
}
