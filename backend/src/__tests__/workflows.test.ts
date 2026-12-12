import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { Context } from '@temporalio/activity';
import { WorkflowFailedError } from '@temporalio/client';
import { CancelledFailure } from '@temporalio/common';
import { compareHotelRatesWorkflow } from '../temporal/workflows';
import { HotelItem, HotelSearchRequest } from '../shared/types';

jest.setTimeout(30_000);

const SAMPLE_REQ: HotelSearchRequest = {
  city: 'London',
  checkIn: '2026-12-20',
  checkOut: '2026-12-22',
};

describe('compareHotelRatesWorkflow — All Basic & Advanced Scenarios', () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createLocal();
  });

  afterAll(async () => {
    await testEnv?.teardown();
  });

  async function runWithMockActivities(
    mockActivities: {
      fetchSupplierAHotels: (req: HotelSearchRequest) => Promise<HotelItem[]>;
      fetchSupplierBHotels: (req: HotelSearchRequest) => Promise<HotelItem[]>;
    },
    request: HotelSearchRequest = SAMPLE_REQ
  ) {
    const taskQueue = `test-queue-${Math.random().toString(36).slice(2)}`;
    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue,
      workflowsPath: require.resolve('../temporal/workflows'),
      activities: mockActivities,
    });

    return worker.runUntil(
      testEnv.client.workflow.execute(compareHotelRatesWorkflow, {
        taskQueue,
        workflowId: `wf-${Math.random().toString(36).slice(2)}`,
        args: [request],
      })
    );
  }

  // --- BASIC SCENARIOS ---

  it('1. Supplier A cheaper -> returns Supplier A result', async () => {
    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => [{ hotelId: 'h1', name: 'Alpha', price: 110 }],
      fetchSupplierBHotels: async () => [{ hotelId: 'h2', name: 'Beta', price: 140 }],
    });

    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { name: 'Alpha', price: 110, supplier: 'Supplier A' },
    });
  });

  it('2. Supplier B cheaper -> returns Supplier B result', async () => {
    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => [{ hotelId: 'h1', name: 'Alpha', price: 200 }],
      fetchSupplierBHotels: async () => [{ hotelId: 'h2', name: 'Beta', price: 135 }],
    });

    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { name: 'Beta', price: 135, supplier: 'Supplier B' },
    });
  });

  it('3. Both return same rate -> picks Supplier A deterministically', async () => {
    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => [{ hotelId: 'h1', name: 'Plaza', price: 150 }],
      fetchSupplierBHotels: async () => [{ hotelId: 'h1', name: 'Plaza', price: 150 }],
    });

    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { price: 150, supplier: 'Supplier A' },
    });
  });

  it('4. Supplier A fails, Supplier B succeeds -> returns Supplier B result', async () => {
    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => {
        throw new Error('Supplier A 500');
      },
      fetchSupplierBHotels: async () => [{ hotelId: 'h2', name: 'Backup Inn', price: 160 }],
    });

    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { name: 'Backup Inn', price: 160, supplier: 'Supplier B' },
    });
  });

  it('5. Both suppliers fail -> workflow returns error', async () => {
    await expect(
      runWithMockActivities({
        fetchSupplierAHotels: async () => {
          throw new Error('Supplier A down');
        },
        fetchSupplierBHotels: async () => {
          throw new Error('Supplier B down');
        },
      })
    ).rejects.toThrow(WorkflowFailedError);
  });

  it('6. One returns empty -> uses available result', async () => {
    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => [],
      fetchSupplierBHotels: async () => [{ hotelId: 'h2', name: 'Solo Hotel', price: 175 }],
    });

    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { name: 'Solo Hotel', price: 175, supplier: 'Supplier B' },
    });
  });

  it('7. Both return empty -> returns "No hotels found"', async () => {
    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => [],
      fetchSupplierBHotels: async () => [],
    });

    expect(res).toEqual({
      status: 'NO_RESULTS',
      message: 'No hotels found',
      bestRate: null,
    });
  });

  // --- ADVANCED SCENARIOS ---

  it('8. One supplier takes >5s -> cancels slow activity and proceeds with fast result', async () => {
    let slowActivityCancelled = false;

    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => {
        const ctx = Context.current();
        const hb = setInterval(() => ctx.heartbeat(), 250);
        try {
          await new Promise<void>((_, reject) => {
            ctx.cancellationSignal.addEventListener('abort', () => {
              slowActivityCancelled = true;
              const reason =
                ctx.cancellationSignal.reason instanceof CancelledFailure
                  ? ctx.cancellationSignal.reason
                  : new CancelledFailure('Aborted due to 5s cancellation');
              reject(reason);
            });
          });
          return [];
        } finally {
          clearInterval(hb);
        }
      },
      fetchSupplierBHotels: async () => [{ hotelId: 'h2', name: 'Fast Hotel', price: 149 }],
    });

    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { name: 'Fast Hotel', price: 149, supplier: 'Supplier B' },
    });
    expect(slowActivityCancelled).toBe(true);
  });

  it('9. Supplier A fails 2x before success -> succeeds within retry policy', async () => {
    let attempts = 0;

    const res = await runWithMockActivities({
      fetchSupplierAHotels: async () => {
        attempts += 1;
        if (attempts <= 2) {
          throw new Error(`Transient error #${attempts}`);
        }
        return [{ hotelId: 'h1', name: 'Resilient Resort', price: 99 }];
      },
      fetchSupplierBHotels: async () => [{ hotelId: 'h2', name: 'Pricey Place', price: 250 }],
    });

    expect(attempts).toBe(3);
    expect(res).toMatchObject({
      status: 'FOUND',
      bestRate: { name: 'Resilient Resort', price: 99, supplier: 'Supplier A' },
    });
  });

  it('10. User cancels request mid-way -> workflow stops gracefully', async () => {
    const taskQueue = `cancel-queue-${Math.random().toString(36).slice(2)}`;
    let startedCount = 0;
    let cancelledCount = 0;

    const waitForever = async (): Promise<HotelItem[]> => {
      startedCount += 1;
      const ctx = Context.current();
      const hb = setInterval(() => ctx.heartbeat(), 200);
      try {
        await new Promise<void>((_, reject) => {
          ctx.cancellationSignal.addEventListener('abort', () => {
            cancelledCount += 1;
            const reason =
              ctx.cancellationSignal.reason instanceof CancelledFailure
                ? ctx.cancellationSignal.reason
                : new CancelledFailure('Activity cancelled');
            reject(reason);
          });
        });
        return [];
      } finally {
        clearInterval(hb);
      }
    };

    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue,
      workflowsPath: require.resolve('../temporal/workflows'),
      activities: {
        fetchSupplierAHotels: waitForever,
        fetchSupplierBHotels: waitForever,
      },
    });

    await worker.runUntil(async () => {
      const handle = await testEnv.client.workflow.start(compareHotelRatesWorkflow, {
        taskQueue,
        workflowId: `cancel-wf-${Math.random().toString(36).slice(2)}`,
        args: [SAMPLE_REQ],
      });

      // Wait until both activities have started
      await new Promise((r) => setTimeout(r, 400));
      expect(startedCount).toBe(2);

      // Simulate user cancelling request mid-way
      await handle.cancel();

      let caughtError: unknown;
      try {
        await handle.result();
      } catch (err) {
        caughtError = err;
      }

      expect(caughtError).toBeInstanceOf(WorkflowFailedError);
      expect((caughtError as WorkflowFailedError).cause).toBeInstanceOf(CancelledFailure);
      expect(cancelledCount).toBe(2);
    });
  });
});
