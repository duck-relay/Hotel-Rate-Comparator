# Hotel Rate Comparator (Temporal Workflows + TypeScript)

A full stack application that searches two external hotel supplier APIs in parallel using **Temporal Workflows**, handles delays, retries, timeouts, and cancellations reliably, and returns the cheapest hotel rate to a **React (TypeScript)** frontend.

---

## Architecture Overview

```text
React Frontend (Vite, :5173)
        │  POST /api/search-hotels (with AbortController support)
        ▼
Express Backend (:3001) ────► Mock Suppliers (/supplierA/hotels, /supplierB/hotels)
        │  Temporal Client (starts & cancels workflow on disconnect)
        ▼
Temporal Server (:7233)
        │  Task Queue: "hotel-rate-search"
        ▼
Temporal Worker
        └── compareHotelRatesWorkflow
              ├── CancellationScope (5s timeout) ─► fetchSupplierAHotels (retry x3, heartbeats)
              └── CancellationScope (5s timeout) ─► fetchSupplierBHotels (retry x3, heartbeats)
```

### Key Features
- **Parallel Supplier Execution**: Queries Supplier A and Supplier B concurrently inside `compareHotelRatesWorkflow`.
- **5 Second Per Supplier Timeout**: Each supplier runs inside its own Temporal `CancellationScope` paired with a 5 second workflow timer. If one supplier exceeds 5 seconds, only that slow activity is cancelled while the workflow proceeds with the faster supplier's result.
- **Retry Policy for Flaky Suppliers**: Activities retry up to 3 total attempts (`maximumAttempts: 3`) with exponential backoff, allowing up to 2 transient failures before succeeding.
- **Deterministic Tie Breaking**: When both suppliers return the same lowest price, **Supplier A** is deterministically selected (followed by `hotelId` lexicographical order).
- **Graceful Mid Request Cancellation**: Clicking **Cancel** in the UI aborts the browser HTTP request via `AbortController`. Express detects `req.on('close')` and calls `handle.cancel()` on the active Temporal workflow, propagating cancellation to in flight activities via `Context.current().cancellationSignal`.

---

## Prerequisites

- **Node.js** v18+ (uses native `fetch`)
- **npm** v9+
- **Temporal CLI** (for local Temporal dev server):
  - macOS: `brew install temporal`
  - Linux / Windows / other: see [Temporal CLI installation](https://docs.temporal.io/cli)

---

## Setup Instructions

1. **Install dependencies** for both backend and frontend:
   ```bash
   npm run install:all
   ```

2. **Start the local Temporal server** (in Terminal 1):
   ```bash
   temporal server start-dev
   ```
   Temporal Web UI will be available at `http://localhost:8233`.

3. **Start the Temporal Worker** (in Terminal 2):
   ```bash
   npm run dev:worker
   ```

4. **Start the Express Backend & Mock Supplier APIs** (in Terminal 3):
   ```bash
   npm run dev:backend
   ```
   Backend runs on `http://localhost:3001` and exposes:
   - `POST /api/search-hotels`
   - `GET /supplierA/hotels`
   - `GET /supplierB/hotels`

5. **Start the React Frontend** (in Terminal 4):
   ```bash
   npm run dev:frontend
   ```
   Frontend runs on `http://localhost:5173`.

---

## Running Tests

Run the full Jest test suite (pure unit tests + all 10 Temporal workflow scenario tests):

```bash
npm test
```

> **Note:** Workflow tests use `@temporalio/testing`'s `TestWorkflowEnvironment.createLocal()`, which launches an isolated ephemeral Temporal server automatically no external Docker or running Temporal CLI instance is required to execute tests.

### Covered Test Scenarios

**Basic Scenarios**
1. Supplier A cheaper → returns Supplier A's result
2. Supplier B cheaper → returns Supplier B's result
3. Both return same rate → deterministically picks Supplier A
4. Supplier A fails, Supplier B succeeds → returns Supplier B's result
5. Both fail → returns error
6. One returns empty → uses available result
7. Both return empty → returns `"No hotels found"`

**Advanced Scenarios**
8. One supplier takes >5s → cancels slow activity, proceeds with fast result
9. Supplier A fails 2x before success → succeeds within retry policy
10. User cancels request mid-way → workflow and in-flight activities stop gracefully

---

## Simulating Mock Supplier Behaviors

Both `/supplierA/hotels` and `/supplierB/hotels` accept optional query parameters (`mode=normal|delay|timeout|empty|error|flaky` and `delayMs=<ms>`). You can trigger these directly from the collapsible **Supplier Simulation Options** panel in the React UI or via `curl`:

```bash
curl -X POST http://localhost:3001/api/search-hotels \
  -H "Content-Type: application/json" \
  -d '{
    "city": "New York",
    "checkIn": "2026-12-20",
    "checkOut": "2026-12-23",
    "simulation": {
      "supplierA": { "mode": "timeout" },
      "supplierB": { "mode": "normal", "delayMs": 300 }
    }
  }'
```

---

## Assumptions & Known Limitations

- **Cheapest Rate Definition**: Both suppliers return a list of hotel offers (`hotelId`, `name`, `price`). The comparator selects the single lowest priced offer across all available offers rather than merging by `hotelId` into a multi hotel list.
- **Deterministic Tie Breaking**: Equal lowest prices resolve in favor of `Supplier A` over `Supplier B`, then ascending `hotelId`.
- **5 Second Timeout Scope**: The 5 second workflow timer applies per supplier including any retry attempts for that supplier. If a supplier fails twice and its backoff + 3rd attempt stays within 5 seconds, it succeeds; if it exceeds 5 seconds, it is cancelled.
- **In Memory Flaky State**: The mock supplier `flaky` mode tracks attempt counts in memory per Express process; restarting the Express server resets failure counters.
- **Node.js Version**: Activities use Node's built in `fetch` API (Node 18+).
