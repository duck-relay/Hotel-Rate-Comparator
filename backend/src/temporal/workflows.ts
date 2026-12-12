import {
  ActivityCancellationType,
  ApplicationFailure,
  CancellationScope,
  isCancellation,
  proxyActivities,
  sleep,
} from '@temporalio/workflow';
import type * as activities from './activities';
import { selectBestHotelRate } from '../shared/comparator';
import {
  HotelItem,
  HotelSearchRequest,
  HotelSearchResult,
  SupplierFetchOutcome,
  SupplierName,
} from '../shared/types';

const { fetchSupplierAHotels, fetchSupplierBHotels } = proxyActivities<typeof activities>({
  startToCloseTimeout: '15 seconds',
  heartbeatTimeout: '3 seconds',
  cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  retry: {
    maximumAttempts: 3, // Allows 2 transient failures before succeeding on attempt 3
    initialInterval: '200ms',
    backoffCoefficient: 2,
    maximumInterval: '1s',
  },
});

const DEFAULT_SUPPLIER_TIMEOUT_MS = 5000;

async function fetchSupplierWithTimeout(
  supplier: SupplierName,
  fn: (req: HotelSearchRequest) => Promise<HotelItem[]>,
  request: HotelSearchRequest,
  timeoutMs: number
): Promise<SupplierFetchOutcome> {
  const activityScope = new CancellationScope();
  const timerScope = new CancellationScope();
  let timedOut = false;

  const timerPromise = timerScope
    .run(async () => {
      await sleep(timeoutMs);
      timedOut = true;
      activityScope.cancel();
    })
    .catch((err) => {
      if (!isCancellation(err)) {
        throw err;
      }
    });

  try {
    const hotels = await activityScope.run(() => fn(request));
    timerScope.cancel();
    await timerPromise;
    return { supplier, status: 'ok', hotels };
  } catch (err) {
    timerScope.cancel();

    // If the parent workflow itself was cancelled, propagate cancellation immediately
    if (CancellationScope.current().consideredCancelled) {
      throw err;
    }

    if (timedOut && isCancellation(err)) {
      return {
        supplier,
        status: 'timeout',
        error: `${supplier} exceeded ${timeoutMs}ms timeout and was cancelled`,
      };
    }

    if (isCancellation(err)) {
      throw err;
    }

    const message = err instanceof Error ? err.message : String(err);
    return { supplier, status: 'error', error: `${supplier} failed: ${message}` };
  }
}

export async function compareHotelRatesWorkflow(
  request: HotelSearchRequest
): Promise<HotelSearchResult> {
  const timeoutMs = request.supplierTimeoutMs ?? DEFAULT_SUPPLIER_TIMEOUT_MS;

  const outcomes = await Promise.all([
    fetchSupplierWithTimeout('Supplier A', fetchSupplierAHotels, request, timeoutMs),
    fetchSupplierWithTimeout('Supplier B', fetchSupplierBHotels, request, timeoutMs),
  ]);

  try {
    return selectBestHotelRate(outcomes);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'All suppliers failed';
    throw ApplicationFailure.nonRetryable(message, 'ALL_SUPPLIERS_FAILED');
  }
}
