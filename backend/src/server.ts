import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { Client, Connection, WorkflowFailedError } from '@temporalio/client';
import { CancelledFailure } from '@temporalio/common';
import { mockSupplierRouter } from './suppliers/mockSuppliers';
import { compareHotelRatesWorkflow } from './temporal/workflows';
import { TASK_QUEUE } from './temporal/constants';
import { HotelSearchRequest } from './shared/types';

export const app = express();
app.use(cors());
app.use(express.json());

// Mock supplier endpoints: /supplierA/hotels and /supplierB/hotels
app.use(mockSupplierRouter);

let temporalClientPromise: Promise<Client> | null = null;

function getTemporalClient(): Promise<Client> {
  if (!temporalClientPromise) {
    temporalClientPromise = Connection.connect({
      address: process.env.TEMPORAL_ADDRESS || 'localhost:7233',
    })
      .then((connection) => new Client({ connection }))
      .catch((err) => {
        temporalClientPromise = null;
        throw err;
      });
  }
  return temporalClientPromise;
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/search-hotels', async (req, res) => {
  const { city, checkIn, checkOut, supplierTimeoutMs, simulation } =
    req.body as Partial<HotelSearchRequest>;

  if (!city?.trim() || !checkIn || !checkOut) {
    res.status(400).json({ error: 'city, checkIn, and checkOut are required.' });
    return;
  }

  const checkInDate = new Date(checkIn);
  const checkOutDate = new Date(checkOut);
  if (Number.isNaN(checkInDate.getTime()) || Number.isNaN(checkOutDate.getTime())) {
    res.status(400).json({ error: 'checkIn and checkOut must be valid dates.' });
    return;
  }
  if (checkOutDate <= checkInDate) {
    res.status(400).json({ error: 'checkOut must be after checkIn.' });
    return;
  }

  let client: Client;
  try {
    client = await getTemporalClient();
  } catch (err) {
    console.error('Temporal connection error:', err);
    res.status(503).json({
      error: 'Unable to connect to Temporal server. Ensure "temporal server start-dev" is running.',
    });
    return;
  }

  const workflowId = `hotel-search-${crypto.randomUUID()}`;
  const workflowArgs: HotelSearchRequest = {
    city: city.trim(),
    checkIn,
    checkOut,
    ...(supplierTimeoutMs !== undefined ? { supplierTimeoutMs } : {}),
    ...(simulation ? { simulation } : {}),
  };

  // Detect premature client disconnect reliably on Node 18+ via `res` (not `req`)
  let clientAborted = false;
  let cancelWorkflow: (() => void) | null = null;

  res.once('close', () => {
    if (!res.writableEnded) {
      clientAborted = true;
      cancelWorkflow?.();
    }
  });

  try {
    const handle = await client.workflow.start(compareHotelRatesWorkflow, {
      taskQueue: TASK_QUEUE,
      workflowId,
      args: [workflowArgs],
    });

    cancelWorkflow = () => {
      handle.cancel().catch(() => {});
    };

    if (clientAborted) {
      cancelWorkflow();
      return;
    }

    const result = await handle.result();
    if (!res.writableEnded) {
      res.status(200).json(result);
    }
  } catch (err) {
    if (clientAborted || res.writableEnded) {
      return;
    }

    if (err instanceof WorkflowFailedError) {
      if (err.cause instanceof CancelledFailure) {
        res.status(499).json({ error: 'Search was cancelled.' });
        return;
      }
      res.status(502).json({
        error: err.cause?.message || 'Unable to retrieve hotel rates from suppliers.',
      });
      return;
    }

    console.error('Unexpected search error:', err);
    res.status(500).json({ error: 'Internal server error while searching hotels.' });
  }
});

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3001);
  app.listen(PORT, () => {
    console.log(`Backend server running on http://localhost:${PORT}`);
  });
}
